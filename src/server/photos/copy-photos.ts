// A-5.4 (PIPE-3): copy a brand's listed photos into Shopify Files, with the A-2.6 uploader and its writer guard.
//
//   pnpm tsx src/server/photos/copy-photos.ts --brand <handle> [--list <file>] [--limit <n>] [--apply] [--live]
//
// It reads data/photos/<brand>.jsonl (written by the Python photo_copy.py) and copies only the photos whose permission is
// public_credited or cleared: a file in Shopify is public, so a photo nobody has cleared is not put there. The picture's
// original address is kept as its source. It is a dry run unless --apply is given, writes to the dev store unless --live,
// and --live works only for a brand on the allow-list (AP-41). Each copy is written to <brand>.copied.jsonl, which is how
// a later run knows not to copy it again. It does not write the database: photo_copy.py --record does that. A picture that
// two watches share is copied once and written there for each of them.
//
// Before a copy is asked for it is noted in <brand>.started.jsonl. Shopify can make the file while its answer is lost; such a
// photo has a start and no copy, and it is left for a person to look up, because copying again could publish it twice.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { ShopifyFilesError, type FetchLike } from '../shopify/files-api'
import { LIVE_BRAND_ALLOW_LIST } from './live-allow-list'
import { readShopFilesPrefix } from './shop-prefix'
import { PhotoRefused, planUpload, uploadPhoto, type PhotoRequest } from './uploader'
import { resolveWriteTarget, type WriteEnv } from './write-guard'

export const USAGE = [
  "Copy a brand's listed photos into Shopify Files (dev store by default; a dry run unless --apply).",
  '',
  'Usage: pnpm tsx src/server/photos/copy-photos.ts --brand <handle> [--list <file>] [--limit <n>] [--apply] [--live]',
].join('\n')

const PERMITTED = ['public_credited', 'cleared']
const DEFAULT_LIMIT = 50
// Three failures one after another mean something is wrong for every photo (the token, the store): stop asking. A picture
// that Shopify cannot take is not such a failure: it is listed, and the next one gets its turn.
const MAX_FAILURES_IN_A_ROW = 3

export type CopyPhotosDeps = {
  env: WriteEnv
  fetch: FetchLike
  sleep?: (ms: number) => Promise<void>
  /** The file's text, or null when there is no such file. */
  readText: (path: string) => Promise<string | null>
  appendLine: (path: string, line: string) => Promise<void>
  log: (line: string) => void
  fail: (line: string) => void
  allowList?: readonly string[]
  shopPrefix?: string
}

type PhotoLine = { handle: string; url: string; alt: string; credit: string; pageUrl?: string; permission: string; position: number }

const OPTIONS = {
  brand: { type: 'string' },
  list: { type: 'string' },
  limit: { type: 'string' },
  apply: { type: 'boolean' },
  live: { type: 'boolean' },
  help: { type: 'boolean' },
} as const

function photoLine(text: string): PhotoLine | null {
  try {
    const line = JSON.parse(text) as Partial<PhotoLine>
    const texts = [line.handle, line.url, line.alt, line.credit, line.permission]
    if (!texts.every((value) => typeof value === 'string') || !Number.isInteger(line.position)) return null
    return line as PhotoLine
  } catch {
    return null
  }
}

const key = (shop: unknown, sourceUrl: unknown): string => `${String(shop)} ${String(sourceUrl)}`

type Noted = { shop?: unknown; sourceUrl?: unknown; nothingMade?: unknown; handle?: unknown; url?: unknown; fileId?: unknown }
const noted = (text: string | null): Noted[] =>
  (text ?? '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Noted)

/** Exit codes: 0 done (or a dry run), 1 refused or something failed, 2 the command was not written correctly. */
export async function runCopyPhotos(argv: string[], deps: CopyPhotosDeps): Promise<number> {
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: false; strict: true }>>['values']
  try {
    values = parseArgs({ args: argv, options: OPTIONS, allowPositionals: false, strict: true }).values
  } catch (error) {
    deps.fail(`${error instanceof Error ? error.message : 'The command was not written correctly.'}\n\n${USAGE}`)
    return 2
  }
  if (values.help) {
    deps.log(USAGE)
    return 0
  }
  const { brand } = values
  const limit = values.limit === undefined ? DEFAULT_LIMIT : Number(values.limit)
  if (brand === undefined || !Number.isInteger(limit) || limit < 1) {
    deps.fail(`Give --brand, and a whole number above 0 for --limit.\n\n${USAGE}`)
    return 2
  }

  const apply = values.apply === true
  try {
    // The guard first: it also refuses a brand that is not a plain handle, so the file name below is safe.
    const target = resolveWriteTarget(
      { brand, live: values.live === true, apply },
      deps.env,
      deps.allowList ?? LIVE_BRAND_ALLOW_LIST,
    )
    const listPath = values.list ?? `data/photos/${brand}.jsonl`
    const copiedPath = `${listPath.replace(/\.jsonl$/, '')}.copied.jsonl`
    const startedPath = `${listPath.replace(/\.jsonl$/, '')}.started.jsonl`

    const list = await deps.readText(listPath)
    if (list === null) {
      deps.fail(`There is no list file ${listPath}. Write it with photo_copy.py first.`)
      return 1
    }
    const lines: PhotoLine[] = []
    for (const [index, text] of list.split('\n').entries()) {
      if (text.trim() === '') continue
      const line = photoLine(text)
      if (line === null) {
        deps.fail(`Line ${index + 1} of ${listPath} is not a photo line. Nothing was copied.`)
        return 1
      }
      lines.push(line)
    }

    // The copies there are, by store and original address, and the watches each is written down for.
    const copies = new Map<string, { url: unknown; fileId: unknown; handles: Set<unknown> }>()
    for (const { shop, sourceUrl, handle, url, fileId } of noted(await deps.readText(copiedPath))) {
      const there = copies.get(key(shop, sourceUrl))
      if (there) there.handles.add(handle)
      else copies.set(key(shop, sourceUrl), { url, fileId, handles: new Set([handle]) })
    }
    const started = new Set<string>()
    for (const line of noted(await deps.readText(startedPath))) {
      if (line.nothingMade === true) started.delete(key(line.shop, line.sourceUrl))
      else started.add(key(line.shop, line.sourceUrl))
    }

    deps.log(`${apply ? 'COPY' : 'DRY RUN'} to the ${target.mode === 'live' ? 'LIVE' : 'dev'} store ${target.shop}`)
    const shopPrefix = apply ? (deps.shopPrefix ?? readShopFilesPrefix(deps.env)) : ''
    let done = 0
    let shared = 0
    let already = 0
    let notPermitted = 0
    let failed = 0
    let failedInARow = 0
    let unsure = 0
    // An empty line, to see before the first copy that this file can be written; every reader skips empty lines.
    if (apply) await deps.appendLine(copiedPath, '')

    for (const line of lines) {
      if (!PERMITTED.includes(line.permission)) {
        notPermitted += 1
        continue
      }
      const picture = key(target.shop, line.url)
      const copy = copies.get(picture)
      if (copy?.handles.has(line.handle)) {
        already += 1
        continue
      }
      if (copy === undefined && started.has(picture)) {
        unsure += 1
        deps.fail(
          `  ${line.url}: may already be in Shopify Files (an earlier run got no clear answer), so it was not copied again. ` +
            `Look for it in Files, delete it there if you find it, take its line out of ${startedPath}, then run this again.`,
        )
        continue
      }
      if (failedInARow >= MAX_FAILURES_IN_A_ROW || (copy === undefined && done >= limit)) break
      const request: PhotoRequest = {
        brand,
        source: { kind: 'address', url: line.url },
        alt: line.alt,
        credit: line.credit,
        sourceUrl: line.url,
      }
      try {
        const { alt, credit, sourceUrl } = planUpload(request, target)
        let file: { url: unknown; fileId: unknown } = copy ?? { url: null, fileId: null }
        if (!apply) {
          deps.log(`  would ${copy ? 'use the same copy of' : 'copy'} ${line.url} (${line.handle})`)
        } else {
          if (copy === undefined) {
            const start = { shop: target.shop, sourceUrl: line.url, handle: line.handle }
            await deps.appendLine(startedPath, JSON.stringify(start))
            started.add(picture)
            file = await uploadPhoto(request, target, { fetch: deps.fetch, sleep: deps.sleep, shopPrefix }).catch(
              async (error: unknown) => {
                if (error instanceof ShopifyFilesError && error.nothingMade) {
                  await deps.appendLine(startedPath, JSON.stringify({ ...start, nothingMade: true }))
                  started.delete(picture)
                }
                throw error
              },
            )
          }
          const record = {
            handle: line.handle,
            url: file.url,
            alt,
            credit,
            sourceUrl,
            pageUrl: line.pageUrl ?? null,
            permission: line.permission,
            position: line.position,
            fileId: file.fileId,
            shop: target.shop,
          }
          await deps.appendLine(copiedPath, JSON.stringify(record))
        }
        if (copy) {
          copy.handles.add(line.handle)
          shared += 1
        } else {
          copies.set(picture, { url: file.url, fileId: file.fileId, handles: new Set([line.handle]) })
          done += 1
          failedInARow = 0
        }
      } catch (error) {
        // One plain line, never a stack trace. The uploader and the client keep the token out of every message.
        failed += 1
        if (error instanceof ShopifyFilesError && error.onlyThisPicture) failedInARow = 0
        else if (!(error instanceof PhotoRefused)) failedInARow += 1
        deps.fail(`  ${line.url}: ${error instanceof Error ? error.message : 'something went wrong'}`)
      }
    }

    deps.log(
      `${apply ? 'copied' : 'would copy'} ${done}, already copied ${already}, not permitted ${notPermitted}, failed ${failed}, ` +
        `to look up by hand ${unsure}, same picture for another watch ${shared}`,
    )
    if (failedInARow >= MAX_FAILURES_IN_A_ROW) deps.fail('Stopped after three failures in a row.')
    return failed > 0 || unsure > 0 ? 1 : 0
  } catch (error) {
    deps.fail(error instanceof Error ? error.message : 'Something went wrong.')
    return 1
  }
}

// Run as a command, not when imported: .env is read only here, by the person who runs the command.
async function main(): Promise<void> {
  const { config } = await import('dotenv')
  config()
  const { appendFile, mkdir, readFile } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  process.exitCode = await runCopyPhotos(process.argv.slice(2), {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    readText: async (path) => {
      try {
        return await readFile(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    appendLine: async (path, line) => {
      await mkdir(dirname(path), { recursive: true })
      await appendFile(path, `${line}\n`, 'utf8')
    },
    log: (line) => console.log(line),
    fail: (line) => console.error(line),
  })
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) void main()
