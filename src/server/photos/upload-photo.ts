// A-2.6: the command a person runs to put one picture into Shopify Files.
//
//   pnpm tsx src/server/photos/upload-photo.ts --brand <handle> (--file <path> | --address <https address>)
//       --alt "<alt text>" --credit "<credit>" --source "<https link to the source>" [--apply] [--live]
//
// It is a dry run unless --apply is given: it judges the picture and says what it would do, and makes no request. It
// writes to the DEV store only. --live is for a brand that has its own entry in src/server/photos/live-allow-list.ts (one
// entry per owner yes, AP-41) and needs the live write token, which stays empty until the owner enters it for that run.
// On success it prints the record for the photos table as one line of JSON; it does not write the database itself (the
// admin upload screen, A-2.7, and the photo copier, A-5.4, pass `saveImage` to the uploader).
//
// A person runs this in their own window. The settings come from the environment (and .env, loaded only when this file is
// run as a command, never when it is imported). The token is never printed.
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import type { FetchLike } from '../shopify/files-api'
import { LIVE_BRAND_ALLOW_LIST } from './live-allow-list'
import { readShopFilesPrefix } from './shop-prefix'
import { planUpload, uploadPhoto, type PhotoRequest } from './uploader'
import { resolveWriteTarget, type WriteEnv } from './write-guard'

export const USAGE = [
  'Put one picture into Shopify Files (dev store by default; a dry run unless --apply).',
  '',
  'Usage: pnpm tsx src/server/photos/upload-photo.ts --brand <handle> (--file <path> | --address <https address>)',
  '         --alt "<alt text>" --credit "<credit>" --source "<https link to the source>" [--apply] [--live]',
  '',
  '  --apply   really upload. Without it nothing is sent anywhere.',
  '  --live    the LIVE store, only for a brand on the allow-list and with the live write token set.',
].join('\n')

export type UploadCliDeps = {
  env: WriteEnv
  fetch: FetchLike
  sleep?: (ms: number) => Promise<void>
  readFile: (path: string) => Promise<Uint8Array>
  log: (line: string) => void
  fail: (line: string) => void
  /** The live allow-list; left out, the one in the repository. */
  allowList?: readonly string[]
  /** This shop's folder on cdn.shopify.com; left out, ZI_SHOP_FILES_PREFIX. */
  shopPrefix?: string
}

const OPTIONS = {
  brand: { type: 'string' },
  file: { type: 'string' },
  address: { type: 'string' },
  alt: { type: 'string' },
  credit: { type: 'string' },
  source: { type: 'string' },
  apply: { type: 'boolean' },
  live: { type: 'boolean' },
  help: { type: 'boolean' },
} as const

/** Exit codes: 0 done (or a dry run), 1 refused or failed, 2 the command was not written correctly. */
export async function runUploadPhoto(argv: string[], deps: UploadCliDeps): Promise<number> {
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

  const missing = [
    values.brand === undefined ? '--brand' : null,
    values.file === undefined && values.address === undefined ? '--file or --address' : null,
    values.alt === undefined ? '--alt' : null,
    values.credit === undefined ? '--credit' : null,
    values.source === undefined ? '--source' : null,
  ].filter((name): name is string => name !== null)
  if (missing.length > 0) {
    deps.fail(`Missing: ${missing.join(', ')}.\n\n${USAGE}`)
    return 2
  }
  if (values.file !== undefined && values.address !== undefined) {
    deps.fail(`Give only one of --file and --address.\n\n${USAGE}`)
    return 2
  }

  const live = values.live === true
  const apply = values.apply === true
  try {
    const target = resolveWriteTarget({ brand: values.brand as string, live, apply }, deps.env, deps.allowList ?? LIVE_BRAND_ALLOW_LIST)

    let source: PhotoRequest['source']
    if (values.file !== undefined) {
      let bytes: Uint8Array
      try {
        bytes = await deps.readFile(values.file)
      } catch {
        deps.fail('Could not read the file. Check the path.')
        return 1
      }
      source = { kind: 'file', filename: basename(values.file), bytes }
    } else {
      source = { kind: 'address', url: values.address as string }
    }
    const request: PhotoRequest = {
      brand: values.brand as string,
      source,
      alt: values.alt as string,
      credit: values.credit as string,
      sourceUrl: values.source as string,
    }

    const plan = planUpload(request, target)
    deps.log(`${apply ? 'UPLOAD' : 'DRY RUN'} to the ${target.mode === 'live' ? 'LIVE' : 'dev'} store ${target.shop}`)
    deps.log(`  brand:   ${plan.brand}`)
    deps.log(plan.action === 'upload-file' ? `  file:    ${plan.filename} (${plan.mimeType}, ${plan.bytes} bytes)` : `  address: ${plan.address}`)
    deps.log(`  alt:     ${plan.alt}`)
    deps.log(`  credit:  ${plan.credit}`)
    deps.log(`  source:  ${plan.sourceUrl}`)
    if (!apply) {
      deps.log('DRY RUN: nothing was uploaded. Add --apply to upload.')
      return 0
    }

    const shopPrefix = deps.shopPrefix ?? readShopFilesPrefix(deps.env)
    const saved = await uploadPhoto(request, target, { fetch: deps.fetch, sleep: deps.sleep, shopPrefix })
    deps.log('Uploaded. The record for the photos table:')
    deps.log(JSON.stringify({ url: saved.url, alt: saved.alt, credit: saved.credit, sourceUrl: saved.sourceUrl }))
    return 0
  } catch (error) {
    // One plain line, never a stack trace. The uploader and the client already keep the token out of every message.
    const message = error instanceof Error ? error.message : 'Something went wrong.'
    deps.fail(message)
    return 1
  }
}

// Run as a command (pnpm tsx src/server/photos/upload-photo.ts ...), not when imported: .env is read only here, by the
// person who runs the command.
async function main(): Promise<void> {
  const { config } = await import('dotenv')
  config()
  const { readFile } = await import('node:fs/promises')
  process.exitCode = await runUploadPhoto(process.argv.slice(2), {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    readFile: async (path) => new Uint8Array(await readFile(path)),
    log: (line) => console.log(line),
    fail: (line) => console.error(line),
  })
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) void main()
