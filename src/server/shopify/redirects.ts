// A-3.3 (PRD PUB-4, plan P3-09): the one-off script for go-live. It lists every old address with its new target, and with
// --apply takes each old page off and adds a 301 redirect. --rollback puts back exactly what it recorded.
//
//   pnpm tsx src/server/shopify/redirects.ts --export data/export/<date> --extract <folder> [--out list.csv]
//     [--baseline approved.csv] [--apply] [--live] [--record <file>]
//   pnpm tsx src/server/shopify/redirects.ts --rollback <record file> [--apply] [--live]
//
// Without --apply it is a dry run: it makes no request and reads no token. It writes to the dev store unless the run says
// --live, which is used only after the owner's go-live approval (A-3.5).
//
// The old brand and watch pages are metaobject entries (/pages/zi-brand/{handle}, /pages/zi-watch/{handle}), so "taking a
// page off" sets the entry to draft; the old hub is an ordinary page and is unpublished. A Shopify redirect only fires on
// an address that is not found, so the page comes off first.
import { pathToFileURL } from 'node:url'

import { brandPath, watchPath } from '../../lib/seo/paths'
import { redactSecrets, SHOPIFY_API_VERSION } from './files-api'

/** The App Proxy prefix the new pages are served under (AP-29). */
export const PROXY_PREFIX = '/apps/zi'
const HUB_PAGE = 'zeus-independent'
const HANDLE = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u
const SHOP = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/
const MAX_FAILURES_IN_A_ROW = 3
const MAX_THROTTLED_TRIES = 5

// ---------------------------------------------------------------------------------------------------------------------
// The list

/** One line of Person B's extract of the loaded rows: the field names of the data model (C1). */
export type ExtractRow = {
  handle: string
  sourceHandle?: string | null
  status: string
  brand?: string
  shopifySource?: string
}
export type Extract = { brands: ExtractRow[]; watches: ExtractRow[] }
/** The metaobject entries of the export (A-3.1): the pages the store has. */
export type OldSite = { brands: string[]; watches: { handle: string; brand: string | null }[] }

export type RedirectRow = {
  path: string
  target: string
  kind: 'hub' | 'brand' | 'watch'
  handle: string
  /** Why the address does not go to its own new page: the proposed fallbacks, for the owner to agree. */
  fallback: '' | 'not-active' | 'not-loaded'
}

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort()
const hub = PROXY_PREFIX

export function buildRedirectList(old: OldSite, extract: Extract): RedirectRow[] {
  const brandByOld = new Map(extract.brands.flatMap((b) => (b.sourceHandle ? [[b.sourceHandle, b] as const] : [])))
  const brandByNew = new Map(extract.brands.map((b) => [b.handle, b]))
  const watchByOld = new Map(extract.watches.flatMap((w) => (w.sourceHandle ? [[w.sourceHandle, w] as const] : [])))
  const exportWatch = new Map(old.watches.map((w) => [w.handle, w]))
  const active = (row: ExtractRow | undefined): row is ExtractRow => row?.status === 'active'
  const brandPage = (row: ExtractRow): string => PROXY_PREFIX + brandPath(row.handle)

  const rows: RedirectRow[] = [{ path: `/pages/${HUB_PAGE}`, target: hub, kind: 'hub', handle: HUB_PAGE, fallback: '' }]

  for (const handle of sorted([...old.brands, ...brandByOld.keys()])) {
    const brand = brandByOld.get(handle)
    rows.push({
      path: `/pages/zi-brand/${handle}`,
      target: active(brand) ? brandPage(brand) : hub,
      kind: 'brand',
      handle,
      fallback: active(brand) ? '' : brand ? 'not-active' : 'not-loaded',
    })
  }

  // Only watches that had a page of their own: the store's entries, and loaded rows that came from one.
  const fromEntries = extract.watches.flatMap((w) => (w.sourceHandle && w.shopifySource === 'metaobject' ? [w.sourceHandle] : []))
  for (const handle of sorted([...exportWatch.keys(), ...fromEntries])) {
    const watch = watchByOld.get(handle)
    const brand = watch ? brandByNew.get(watch.brand ?? '') : brandByOld.get(exportWatch.get(handle)?.brand ?? '')
    const own = active(watch) && active(brand)
    rows.push({
      path: `/pages/zi-watch/${handle}`,
      target: own ? PROXY_PREFIX + watchPath(brand.handle, watch.handle) : active(brand) ? brandPage(brand) : hub,
      kind: 'watch',
      handle,
      fallback: own ? '' : watch ? 'not-active' : 'not-loaded',
    })
  }
  return rows
}

const CSV_HEADER = 'path,target,kind,fallback'
const toCsv = (rows: RedirectRow[]): string =>
  [CSV_HEADER, ...rows.map((r) => `${r.path},${r.target},${r.kind},${r.fallback}`)].join('\n') + '\n'

/** How the list differs from the approved one, one line per address. */
function differences(rows: RedirectRow[], approved: string): string[] {
  const before = new Map(
    approved
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => line.split(',') as [string, string]),
  )
  const found: string[] = []
  for (const { path, target } of rows) {
    const was = before.get(path)
    if (was === undefined) found.push(`new: ${path} -> ${target}`)
    else if (was !== target) found.push(`changed: ${path} -> ${target} (approved: ${was})`)
    before.delete(path)
  }
  for (const [path, target] of before) found.push(`gone: ${path} -> ${target}`)
  return found
}

// ---------------------------------------------------------------------------------------------------------------------
// Which store may be changed

export type RedirectRefusalCode = 'bad-shop' | 'dev-is-live' | 'live-shop-missing' | 'dev-shop-missing' | 'token-missing'

export class RedirectRefused extends Error {
  readonly code: RedirectRefusalCode
  constructor(code: RedirectRefusalCode, message: string) {
    super(message)
    this.name = 'RedirectRefused'
    this.code = code
  }
}

export type RedirectTarget = { mode: 'dev' | 'live'; shop: string; token: string | null }
type Env = Record<string, string | undefined>

export function resolveRedirectTarget(request: { live: boolean; apply: boolean }, env: Env): RedirectTarget {
  const given = (name: string): string => (env[name] ?? '').trim()
  const liveShop = given('SHOPIFY_SHOP')
  const devShop = given('SHOPIFY_DEV_SHOP')
  // Both names are needed: without the live one, a live store typed into the dev setting could not be recognised.
  if (!liveShop) throw new RedirectRefused('live-shop-missing', 'SHOPIFY_SHOP is not set: it names the live store, so that it can be told apart.')
  if (!request.live && !devShop) throw new RedirectRefused('dev-shop-missing', 'SHOPIFY_DEV_SHOP is not set.')
  const shop = request.live ? liveShop : devShop
  // Both are checked on every run: a live name written another way (https://, a capital letter) would never equal the dev
  // name, and the check below would pass although both are the same shop.
  for (const [name, value] of [['SHOPIFY_SHOP', liveShop], [request.live ? 'SHOPIFY_SHOP' : 'SHOPIFY_DEV_SHOP', shop]]) {
    if (!SHOP.test(value)) throw new RedirectRefused('bad-shop', `${name} must be exactly <name>.myshopify.com, in lower case.`)
  }
  if (!request.live && shop === liveShop) {
    throw new RedirectRefused('dev-is-live', 'SHOPIFY_DEV_SHOP names the live store. The live store is changed only with --live.')
  }
  const tokenName = request.live ? 'SHOPIFY_LIVE_WRITE_TOKEN' : 'SHOPIFY_DEV_WRITE_TOKEN'
  if (request.apply && !given(tokenName)) throw new RedirectRefused('token-missing', `${tokenName} is not set.`)
  return { mode: request.live ? 'live' : 'dev', shop, token: request.apply ? given(tokenName) : null }
}

// ---------------------------------------------------------------------------------------------------------------------
// The store

export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal },
) => Promise<{ status: number; text(): Promise<string> }>

type Json = Record<string, unknown>
type Admin = (query: string, variables: Json) => Promise<Json>

const record = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {})

function createAdmin(shop: string, token: string, fetch: FetchLike, sleep: (ms: number) => Promise<void>): Admin {
  const clean = (text: string): string => redactSecrets(text, [token]).slice(0, 300)
  return async (query, variables) => {
    for (let attempt = 1; ; attempt += 1) {
      let status: number
      let body: Json
      try {
        const response = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': token },
          body: JSON.stringify({ query, variables }),
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        })
        status = response.status
        body = status === 200 ? record(JSON.parse(await response.text())) : {}
      } catch (error) {
        throw new Error(clean(`Shopify could not be reached or understood: ${error instanceof Error ? error.message : ''}`))
      }
      const errors = Array.isArray(body.errors) ? body.errors.map(record) : []
      // A throttled request was not carried out, so asking again cannot do anything twice.
      if (status === 429 || errors.some((e) => record(e.extensions).code === 'THROTTLED')) {
        if (attempt >= MAX_THROTTLED_TRIES) throw new Error('Shopify kept asking us to slow down.')
        await sleep(2_000 * attempt)
        continue
      }
      if (status !== 200) throw new Error(`Shopify answered with status ${status}.`)
      if (errors.length) throw new Error(clean(`Shopify reported: ${errors.map((e) => String(e.message ?? '')).join('; ')}`))
      return record(body.data)
    }
  }
}

async function mutate(admin: Admin, name: string, query: string, variables: Json, token: string): Promise<Json> {
  const payload = record((await admin(query, variables))[name])
  const refused = Array.isArray(payload.userErrors) ? payload.userErrors.map((e) => String(record(e).message ?? '')) : []
  if (refused.length) throw new Error(redactSecrets(`Shopify refused: ${refused.join('; ')}`, [token]).slice(0, 300))
  return payload
}

async function all(admin: Admin, field: string, query: string, variables: Json): Promise<Json[]> {
  const nodes: Json[] = []
  let cursor: string | null = null
  for (let page = 0; page < 400; page += 1) {
    const connection: Json = record((await admin(query, { ...variables, cursor }))[field])
    if (!Array.isArray(connection.nodes)) throw new Error(`Shopify's answer held no ${field}.`)
    nodes.push(...connection.nodes.map(record))
    const info = record(connection.pageInfo)
    if (info.hasNextPage !== true) return nodes
    cursor = String(info.endCursor)
  }
  throw new Error(`The list of ${field} did not end.`)
}

const ENTRIES = `query ZiEntries($type: String!, $cursor: String) {
  metaobjects(type: $type, first: 100, after: $cursor) {
    nodes { id handle capabilities { publishable { status } } }
    pageInfo { hasNextPage endCursor }
  }
}`
const HUB_QUERY = `query ZiHubPage($query: String!, $cursor: String) {
  pages(first: 10, query: $query, after: $cursor) { nodes { id handle isPublished } pageInfo { hasNextPage endCursor } }
}`
const REDIRECTS = `query ZiRedirects($cursor: String) {
  urlRedirects(first: 250, after: $cursor) { nodes { id path target } pageInfo { hasNextPage endCursor } }
}`
const ENTRY_STATUS = `mutation ZiEntryStatus($id: ID!, $metaobject: MetaobjectUpdateInput!) {
  metaobjectUpdate(id: $id, metaobject: $metaobject) { metaobject { id } userErrors { field message } }
}`
const PAGE_STATUS = `mutation ZiPageStatus($id: ID!, $page: PageUpdateInput!) {
  pageUpdate(id: $id, page: $page) { page { id } userErrors { field message } }
}`
const REDIRECT_CREATE = `mutation ZiRedirectCreate($urlRedirect: UrlRedirectInput!) {
  urlRedirectCreate(urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message } }
}`
const REDIRECT_DELETE = `mutation ZiRedirectDelete($id: ID!) {
  urlRedirectDelete(id: $id) { deletedUrlRedirectId userErrors { field message } }
}`

type PageKind = 'entry' | 'page'
/** publishable is false for an entry whose type cannot be set to draft. */
type StorePage = { id: string; kind: PageKind; published: boolean; publishable: boolean }

async function readPages(admin: Admin): Promise<Map<string, StorePage>> {
  const pages = new Map<string, StorePage>()
  for (const [type, prefix] of [['zi_brand', '/pages/zi-brand/'], ['zi_watch', '/pages/zi-watch/']]) {
    for (const node of await all(admin, 'metaobjects', ENTRIES, { type })) {
      const status = record(record(node.capabilities).publishable).status
      pages.set(`${prefix}${node.handle}`, { id: String(node.id), kind: 'entry', published: status !== 'DRAFT', publishable: status !== undefined })
    }
  }
  for (const node of await all(admin, 'pages', HUB_QUERY, { query: `handle:${HUB_PAGE}` })) {
    if (node.handle === HUB_PAGE) {
      pages.set(`/pages/${HUB_PAGE}`, { id: String(node.id), kind: 'page', published: node.isPublished === true, publishable: true })
    }
  }
  return pages
}

async function setPublished(admin: Admin, kind: PageKind, id: string, published: boolean, token: string): Promise<void> {
  if (kind === 'page') {
    await mutate(admin, 'pageUpdate', PAGE_STATUS, { id, page: { isPublished: published } }, token)
  } else {
    const metaobject = { capabilities: { publishable: { status: published ? 'ACTIVE' : 'DRAFT' } } }
    await mutate(admin, 'metaobjectUpdate', ENTRY_STATUS, { id, metaobject }, token)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The record of what was done

// page-off and redirect-planned are written BEFORE the change: Shopify can carry a change out while its answer is lost, and a
// change nobody wrote down could never be put back. So they say what was tried; the rollback looks at what the store shows.
type Step =
  | { action: 'page-off' | 'page-back'; kind: PageKind; id: string; path: string }
  | { action: 'redirect-planned'; path: string; target: string }
  | { action: 'redirect-made'; id: string; path: string; target: string }
  | { action: 'redirect-removed'; id: string; path: string }
type Recorded = Step & { shop: string }

export type RedirectDeps = {
  env: Env
  fetch: FetchLike
  sleep: (ms: number) => Promise<void>
  /** The file's text, or null when there is none. */
  readText: (path: string) => Promise<string | null>
  writeText: (path: string, text: string) => Promise<void>
  appendLine: (path: string, line: string) => Promise<void>
  log: (line: string) => void
  fail: (line: string) => void
}

async function readLines<T>(deps: RedirectDeps, path: string, good: (row: Json) => T | null, missingIsEmpty = false): Promise<T[]> {
  const text = await deps.readText(path)
  if (text === null) {
    if (missingIsEmpty) return []
    throw new Error(`${path} is not there.`)
  }
  return text.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return []
    let row: T | null = null
    try {
      row = good(record(JSON.parse(line)))
    } catch {
      row = null
    }
    if (row === null) throw new Error(`${path} line ${index + 1} cannot be read.`)
    return [row]
  })
}

const handle = (value: unknown): value is string => typeof value === 'string' && HANDLE.test(value)

const extractRow = (row: Json): ExtractRow | null =>
  handle(row.handle) && typeof row.status === 'string' && (row.sourceHandle == null || handle(row.sourceHandle))
    ? (row as unknown as ExtractRow)
    : null

const exportEntry = (row: Json): (OldSite['watches'][number] & { id: string | null }) | null => {
  if (!handle(row.handle)) return null
  const fields = Array.isArray(row.fields) ? row.fields.map(record) : []
  const brand = fields.find((f) => f.key === 'brand')?.value
  return { id: typeof row.id === 'string' ? row.id : null, handle: row.handle, brand: typeof brand === 'string' ? brand : null }
}

const trimSlash = (folder: string): string => folder.replace(/[\\/]+$/, '')

async function readList(deps: RedirectDeps, exportDir: string, extractDir: string): Promise<RedirectRow[]> {
  const from = (file: string) => readLines(deps, `${trimSlash(exportDir)}/metaobjects/${file}`, exportEntry)
  const loaded = (file: string) => readLines(deps, `${trimSlash(extractDir)}/${file}`, extractRow)
  const [brands, watches] = [await from('zi_brand.jsonl'), await from('zi_watch.jsonl')]
  // A real export names a watch's brand by its record id; the list is made with handles (as normalise_export does).
  const handleOf = new Map(brands.flatMap((b) => (b.id ? [[b.id, b.handle] as const] : [])))
  return buildRedirectList(
    {
      brands: brands.map((b) => b.handle),
      watches: watches.map(({ handle, brand }) => ({ handle, brand: handleOf.get(brand ?? '') ?? brand })),
    },
    { brands: await loaded('brands.jsonl'), watches: await loaded('watches.jsonl') },
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The command

type Options = {
  export?: string
  extract?: string
  out?: string
  baseline?: string
  record?: string
  rollback?: string
  apply: boolean
  live: boolean
}

function readOptions(argv: string[]): Options {
  const options: Options = { apply: false, live: false }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--apply' || flag === '--live') {
      options[flag === '--apply' ? 'apply' : 'live'] = true
      continue
    }
    const name = flag.replace(/^--/, '') as 'export' | 'extract' | 'out' | 'baseline' | 'record' | 'rollback'
    if (!['--export', '--extract', '--out', '--baseline', '--record', '--rollback'].includes(flag) || !argv[i + 1]) {
      throw new Error(`Not understood: ${flag}`)
    }
    options[name] = argv[(i += 1)]
  }
  if (!options.rollback && !(options.export && options.extract)) throw new Error('Give --export and --extract, or --rollback.')
  return options
}

/** Runs tasks one after another and gives up after three failures in a row. */
function failureCounter(deps: RedirectDeps) {
  const state = { failed: 0, inARow: 0 }
  return {
    state,
    async attempt(path: string, task: () => Promise<void>): Promise<boolean> {
      try {
        await task()
        state.inARow = 0
      } catch (error) {
        state.failed += 1
        state.inARow += 1
        deps.fail(`${path}: ${error instanceof Error ? error.message : 'failed'}`)
      }
      if (state.inARow < MAX_FAILURES_IN_A_ROW) return true
      deps.fail('Stopped after three failures in a row.')
      return false
    },
  }
}

async function apply(deps: RedirectDeps, rows: RedirectRow[], target: RedirectTarget, recordFile: string): Promise<number> {
  const token = target.token as string
  const admin = createAdmin(target.shop, token, deps.fetch, deps.sleep)
  const note = (step: Step) => deps.appendLine(recordFile, JSON.stringify({ shop: target.shop, ...step }))

  const takenOff = new Set<string>()
  for (const step of await readRecord(deps, recordFile, true)) {
    if (step.shop !== target.shop) continue
    if (step.action === 'page-off') takenOff.add(step.id)
    if (step.action === 'page-back') takenOff.delete(step.id)
  }
  const pages = await readPages(admin)
  const redirects = new Map((await all(admin, 'urlRedirects', REDIRECTS, {})).map((r) => [String(r.path), String(r.target)]))

  const counts = { added: 0, already: 0, noPage: 0, conflicts: 0 }
  const failures = failureCounter(deps)
  for (const row of rows) {
    const theirs = redirects.get(row.path)
    if (theirs !== undefined && theirs !== row.target) {
      counts.conflicts += 1
      deps.fail(`${row.path}: a redirect to ${theirs} is already there, so nothing was changed for it.`)
      continue
    }
    const page = pages.get(row.path)
    if (!page || (!page.published && !takenOff.has(page.id))) {
      counts.noPage += 1
      continue
    }
    if (page.published && !page.publishable) {
      counts.conflicts += 1
      deps.fail(`${row.path}: this page cannot be set to draft, so a redirect would never fire.`)
      continue
    }
    if (!page.published && theirs !== undefined) {
      counts.already += 1
      continue
    }
    const goOn = await failures.attempt(row.path, async () => {
      if (page.published) {
        await note({ action: 'page-off', kind: page.kind, id: page.id, path: row.path })
        await setPublished(admin, page.kind, page.id, false, token)
      }
      if (theirs === undefined) {
        const urlRedirect = { path: row.path, target: row.target }
        await note({ action: 'redirect-planned', ...urlRedirect })
        const made = await mutate(admin, 'urlRedirectCreate', REDIRECT_CREATE, { urlRedirect }, token)
        await note({ action: 'redirect-made', id: String(record(made.urlRedirect).id), ...urlRedirect })
        counts.added += 1
      }
    })
    if (!goOn) break
  }
  deps.log(
    `${target.mode} store: added ${counts.added}, already done ${counts.already}, no live page ${counts.noPage}, ` +
      `left alone ${counts.conflicts}, failed ${failures.state.failed}. Record: ${recordFile}`,
  )
  return failures.state.failed > 0 || counts.conflicts > 0 ? 1 : 0
}

const readRecord = (deps: RedirectDeps, path: string, missingIsEmpty = false): Promise<Recorded[]> =>
  readLines(deps, path, (row) => (typeof row.shop === 'string' && typeof row.action === 'string' ? (row as unknown as Recorded) : null), missingIsEmpty)

async function rollback(deps: RedirectDeps, recordFile: string, target: RedirectTarget): Promise<number> {
  const steps = await readRecord(deps, recordFile)
  const mine = steps.filter((s) => s.shop === target.shop)
  if (mine.length === 0 && steps.length > 0) {
    deps.fail(`Nothing in ${recordFile} is for ${target.shop}: it records changes to ${sorted(steps.map((s) => s.shop)).join(', ')}.`)
    return 1
  }
  const redirects = new Map<string, string>()
  const pages = new Map<string, { kind: PageKind; path: string }>()
  /** Redirects that were asked for and never confirmed: path -> target. */
  const unsure = new Map<string, string>()
  for (const step of mine) {
    if (step.action === 'redirect-planned') unsure.set(step.path, step.target)
    else if (step.action === 'redirect-made') {
      redirects.set(step.id, step.path)
      unsure.delete(step.path)
    } else if (step.action === 'redirect-removed') {
      redirects.delete(step.id)
      unsure.delete(step.path)
    } else if (step.action === 'page-off') pages.set(step.id, { kind: step.kind, path: step.path })
    else pages.delete(step.id)
  }
  if (!target.token) {
    for (const path of redirects.values()) deps.log(`would remove the redirect from ${path}`)
    for (const path of unsure.keys()) deps.log(`would remove the redirect from ${path}, if the store has it`)
    for (const { path } of pages.values()) deps.log(`would publish ${path} again, if it is off`)
    deps.log(`dry run: ${redirects.size + unsure.size} redirects and ${pages.size} pages. Add --apply to do it.`)
    return 0
  }
  const token = target.token
  const admin = createAdmin(target.shop, token, deps.fetch, deps.sleep)
  if (unsure.size) {
    for (const { id, path, target: to } of await all(admin, 'urlRedirects', REDIRECTS, {})) {
      if (unsure.get(String(path)) === to) redirects.set(String(id), String(path))
    }
  }
  if (pages.size) {
    // A page that is on now was never taken off, or a person put it back: either way there is nothing to undo.
    for (const { id, published } of (await readPages(admin)).values()) if (published) pages.delete(id)
  }
  const note = (step: Step) => deps.appendLine(recordFile, JSON.stringify({ shop: target.shop, ...step }))
  const failures = failureCounter(deps)
  // The redirects go first, so that no visitor is sent away from a page that is back.
  const work: [string, () => Promise<void>][] = [
    ...[...redirects].map(([id, path]): [string, () => Promise<void>] => [
      path,
      async () => {
        await mutate(admin, 'urlRedirectDelete', REDIRECT_DELETE, { id }, token)
        await note({ action: 'redirect-removed', id, path })
      },
    ]),
    ...[...pages].map(([id, { kind, path }]): [string, () => Promise<void>] => [
      path,
      async () => {
        await setPublished(admin, kind, id, true, token)
        await note({ action: 'page-back', kind, id, path })
      },
    ]),
  ]
  for (const [path, task] of work) if (!(await failures.attempt(path, task))) break
  deps.log(`rolled back ${redirects.size} redirects and ${pages.size} pages, failed ${failures.state.failed}`)
  return failures.state.failed > 0 ? 1 : 0
}

export async function runRedirects(argv: string[], deps: RedirectDeps): Promise<number> {
  try {
    const options = readOptions(argv)
    if (options.rollback) return await rollback(deps, options.rollback, resolveRedirectTarget(options, deps.env))

    const rows = await readList(deps, options.export as string, options.extract as string)
    if (options.out) await deps.writeText(options.out, toCsv(rows))
    else if (!options.apply) for (const r of rows) deps.log(`${r.path} -> ${r.target}${r.fallback ? ` (${r.fallback})` : ''}`)
    const fallbacks = rows.filter((r) => r.fallback).length
    deps.log(`${rows.length} old addresses, ${fallbacks} of them sent to a fallback.`)

    if (options.baseline) {
      const approved = await deps.readText(options.baseline)
      if (approved === null) throw new Error(`${options.baseline} is not there.`)
      const found = differences(rows, approved)
      for (const line of found) deps.fail(line)
      if (found.length) {
        deps.fail(`The list differs from the approved one in ${found.length} places, so nothing was changed.`)
        return 1
      }
      deps.log('The list matches the approved one.')
    }
    if (!options.apply) return 0

    const target = resolveRedirectTarget(options, deps.env)
    return await apply(deps, rows, target, options.record ?? `data/redirects/${target.shop}.jsonl`)
  } catch (error) {
    deps.fail(error instanceof Error ? error.message : 'Something went wrong.')
    return 1
  }
}

// Run as a command, not when imported: .env is read only here, by the person who runs the command.
async function main(): Promise<void> {
  const { config } = await import('dotenv')
  config()
  const { appendFile, mkdir, readFile, writeFile } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  const inFolder = async (path: string) => void (await mkdir(dirname(path), { recursive: true }))
  process.exitCode = await runRedirects(process.argv.slice(2), {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    readText: async (path) => {
      try {
        return await readFile(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    writeText: async (path, text) => {
      await inFolder(path)
      await writeFile(path, text, 'utf8')
    },
    appendLine: async (path, line) => {
      await inFolder(path)
      await appendFile(path, `${line}\n`, 'utf8')
    },
    log: (line) => console.log(line),
    fail: (line) => console.error(line),
  })
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) void main()
