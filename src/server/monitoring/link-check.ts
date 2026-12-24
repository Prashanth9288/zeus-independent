import { lookup } from 'node:dns/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { Readable } from 'node:stream'

import { imageLinkProblem } from '@/domain/rules/image-link'
import { isWebLink } from '@/domain/rules/web-link'

import { probePhoto, PROBE_TIMEOUT_MS } from './photo-addresses'

// B-5.4 (PRD ADM-8): the link check that feeds the stale-data report. It asks every photo and source address the
// catalogue holds and stores what it found in LinkChecks (one row per address: its state, the HTTP status and the
// time it was checked). Nothing calls it on a schedule yet: that is its row in ops/schedules.md, which B-3.3 writes.
//
// How it asks:
//  - One address at a time, a site's addresses at least `gapMs` apart (robots.txt counts), so no site sees more than
//    one request every few seconds from us. The addresses checked longest ago go first (never-checked before them),
//    so when the time budget ends a run, the next run starts with what this one did not reach.
//  - A photo is asked only on cdn.shopify.com (in this shop's folder when ZI_SHOP_FILES_PREFIX is set), through
//    B-3.4's probePhoto (A-1.5's photo-link rule). Photos are not spaced out: the CDN is built for many requests.
//  - A source must be a full web link (D6) on the standard web port whose host resolves only to public addresses,
//    and the request itself connects only to an address it checked (pinnedSend), so the server never asks its own
//    network, even if the name's answer changes between the two lookups.
//  - Before the first address of a site it reads that site's robots.txt (RFC 9309), at most 512 KiB of it: a missing
//    file (404 and the like) means no rules; a file that cannot be read (3xx, 5xx, no answer) means we may not ask;
//    a refusal or a human check on robots.txt blocks the whole site. A path robots.txt refuses is never asked.
//  - HEAD with no redirect followed and ten seconds at most; GET only when the site refuses HEAD (body unread).
//  - A refusal (401, 403, 429) or a human check is recorded as blocked, never as broken, and the run asks nothing
//    more of that site. An address recorded as blocked today is not asked again until tomorrow. Nothing is retried.
//
// What it does not see: a redirect is not followed, so an address that redirects (a dead lot sent to a search page,
// say) counts as answering; and a robots.txt that redirects (http to https, bare to www) counts as unreadable.

export type LinkKind = 'photo' | 'source'
export type LinkState = 'ok' | 'broken' | 'blocked'
export type LinkTarget = { url: string; kind: LinkKind }
export type LinkRecord = {
  url: string
  kind: LinkKind
  state: LinkState
  /** The HTTP status the address answered with; null when it was not asked or did not answer. */
  status: number | null
  /** Why, in a few words, when it is not 'ok'. */
  reason: string
  /** When it was checked (an ISO time). */
  lastChecked: string
}
export type LinkCheckResult = { checked: number; skipped: number; notChecked: number; failed: number }

/** The name we give in every request and look for in robots.txt. */
export const LINK_CHECK_AGENT = 'ZeusIndependentLinkCheck'
const USER_AGENT = `${LINK_CHECK_AGENT}/1.0`
export const DEFAULT_GAP_MS = 5_000
export const DEFAULT_BUDGET_MS = 10 * 60_000
/** At most this much of a robots.txt is read (RFC 9309 asks for at least 500 KiB). */
const ROBOTS_MAX_BYTES = 512 * 1024

// --- robots.txt ---------------------------------------------------------------------------------------------------

type Rule = { allow: boolean; path: string }

/** The rules of a robots.txt for our agent: the group that names it, or else the * group. */
function rulesFor(text: string, agent: string): Rule[] {
  const groups = new Map<string, Rule[]>()
  let agents: string[] = []
  let inRules = false
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (key === 'user-agent') {
      // A user-agent line after rules starts a new group.
      if (inRules) {
        agents = []
        inRules = false
      }
      const name = value.toLowerCase()
      agents.push(name)
      if (!groups.has(name)) groups.set(name, [])
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true
      for (const name of agents) groups.get(name)!.push({ allow: key === 'allow', path: value })
    }
  }
  return groups.get(agent.toLowerCase()) ?? groups.get('*') ?? []
}

/**
 * Whether a robots.txt path pattern (with * and a closing $) matches the start of `target`. Linear: each piece
 * between stars is found with indexOf after the previous one, so no pattern can make the check slow (a regular
 * expression with many .* backtracks for minutes: security review, 24 Dec 2026).
 */
function patternMatches(pattern: string, target: string): boolean {
  const exact = pattern.endsWith('$')
  const pieces = (exact ? pattern.slice(0, -1) : pattern).split('*')
  const first = pieces[0]!
  if (!target.startsWith(first)) return false
  let at = first.length
  for (let i = 1; i < pieces.length; i++) {
    const piece = pieces[i]!
    if (exact && i === pieces.length - 1) return target.length - piece.length >= at && target.endsWith(piece)
    const found = target.indexOf(piece, at)
    if (found < 0) return false
    at = found + piece.length
  }
  return exact ? at === target.length : true
}

/** Whether rules let our agent ask this path: the longest matching path wins, and Allow wins a tie (RFC 9309 2.2.2). */
function allowedBy(rules: Rule[], target: string): boolean {
  let best: Rule | undefined
  for (const rule of rules) {
    if (rule.path === '' || !patternMatches(rule.path, target)) continue
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule
  }
  return best ? best.allow : true
}

const targetOf = (url: string): string | undefined => {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return undefined
  }
}

/** Whether robots.txt lets our agent ask this address. An empty Disallow allows everything. */
export function robotsAllows(robots: string, url: string, agent: string = LINK_CHECK_AGENT): boolean {
  const target = targetOf(url)
  return target !== undefined && allowedBy(rulesFor(robots, agent), target)
}

// --- which hosts may be asked -------------------------------------------------------------------------------------

function ipv4Public(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number) as [number, number]
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false // shared address space (carrier NAT)
  if (a === 169 && b === 254) return false // link-local, including cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  return true
}

/** The eight 16-bit groups of an IPv6 address (an embedded dotted IPv4 becomes the last two). */
function ipv6Groups(ip: string): number[] {
  let text = ip.toLowerCase()
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (dotted) {
    const [a, b, c, d] = dotted[1]!.split('.').map(Number) as [number, number, number, number]
    text = `${text.slice(0, -dotted[1]!.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = text.split('::') as [string, string | undefined]
  const part = (s: string) => (s === '' ? [] : s.split(':').map((g) => parseInt(g, 16)))
  const left = part(head)
  const right = tail === undefined ? [] : part(tail)
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right]
}

/**
 * True when an IP address is on the public internet. IPv4: not private, loopback, link-local, shared, reserved or
 * unspecified. IPv6: only global unicast (2000::/3), and not Teredo, 6to4 or documentation, which carry or stand for
 * other networks; an IPv4-mapped address is judged as its IPv4 address.
 */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return ipv4Public(ip)
  if (kind !== 6) return false
  const g = ipv6Groups(ip)
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return ipv4Public(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`)
  if (g[0]! < 0x2000 || g[0]! > 0x3fff) return false
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return false // Teredo, documentation
  if (g[0] === 0x2002) return false // 6to4
  return true
}

const resolveAll = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address)

/**
 * A fetch for sources that connects only to an address `allowed` accepts: the name is looked up at connect time and
 * the connection goes to the address that was checked, so a name that answers differently a second time (DNS
 * rebinding) cannot point it at this server's own network. It asks for the body without compression and follows no
 * redirect. `allowed` is isPublicAddress; tests pass another to reach a local server.
 */
export function makePinnedSend(allowed: (ip: string) => boolean = isPublicAddress) {
  const pinnedLookup: LookupFunction = (hostname, options, callback) => {
    resolveAll(hostname).then(
      (addresses) => {
        const refused = addresses.find((a) => !allowed(a))
        if (addresses.length === 0 || refused !== undefined) {
          callback(Object.assign(new Error(`${hostname} is not a public address`), { code: 'ENOTPUBLIC' }), '', 4)
          return
        }
        const chosen = addresses.map((address) => ({ address, family: isIP(address) }))
        if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: typeof chosen) => void)(null, chosen)
        else callback(null, chosen[0]!.address, chosen[0]!.family)
      },
      (error: Error) => callback(Object.assign(error, { code: 'ENOTFOUND' }), '', 4),
    )
  }
  return (url: string, init: { method: 'HEAD' | 'GET'; headers?: Record<string, string>; signal?: AbortSignal }): Promise<Response> =>
    new Promise((resolve, reject) => {
      const target = new URL(url)
      const send = target.protocol === 'https:' ? httpsRequest : httpRequest
      const req = send(
        target,
        { method: init.method, headers: { ...init.headers, 'accept-encoding': 'identity' }, lookup: pinnedLookup, signal: init.signal },
        (res: IncomingMessage) => {
          const status = res.statusCode ?? 0
          const headers = new Headers()
          for (const [name, value] of Object.entries(res.headers))
            for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, v)
          const noBody = init.method === 'HEAD' || [101, 204, 205, 304].includes(status) || status < 200 || status > 599
          if (noBody) res.destroy()
          resolve(
            new Response(noBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
              status: status >= 200 && status <= 599 ? status : 599,
              headers,
            }),
          )
        },
      )
      req.on('error', reject)
      req.end()
    })
}
export const pinnedSend = makePinnedSend()

/** At most `max` bytes of a body, as text; the rest is never read (the stream is cancelled). */
async function readCapped(response: Response, max: number): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < max) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value.subarray(0, max - size))
      size += Math.min(value.byteLength, max - size)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

// --- the run ------------------------------------------------------------------------------------------------------

type SendInit = { method: 'HEAD' | 'GET'; headers?: Record<string, string>; signal?: AbortSignal; redirect?: 'manual'; credentials?: 'omit' }
type Sender = (url: string, init: SendInit) => Promise<Response>

export type LinkCheckDeps = {
  links: LinkTarget[]
  /** The stored row for an address, if any. */
  previous(url: string): LinkRecord | undefined
  /** Stores one address's result (an upsert by url). */
  save(record: LinkRecord): Promise<void>
  /** Sends every request; defaults to fetch for photos and pinnedSend for sources. Tests pass a stand-in. */
  send?: typeof fetch
  resolveHost?(host: string): Promise<string[]>
  sleep?(ms: number): Promise<void>
  now?(): Date
  /** This shop's folder on cdn.shopify.com (ZI_SHOP_FILES_PREFIX), when it is set. */
  shopPrefix?: string
  /** The least time between two requests to the same site. */
  gapMs?: number
  /** No new address is started after this many milliseconds; the rest are counted as not checked. */
  budgetMs?: number
}

type Outcome = Pick<LinkRecord, 'state' | 'status' | 'reason'>

const day = (iso: string): string => iso.slice(0, 10)
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const isHumanCheck = (response: Response) => response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge'
const isRefusal = (status: number) => status === 401 || status === 403 || status === 429

/** What an answer means for an address. */
function outcomeOf(response: Response): Outcome {
  const status = response.status
  if (isHumanCheck(response)) return { state: 'blocked', status, reason: 'human check' }
  if (isRefusal(status)) return { state: 'blocked', status, reason: `refused (HTTP ${status})` }
  if (status >= 200 && status < 300) return { state: 'ok', status, reason: '' }
  if (status >= 300 && status < 400) return { state: 'ok', status, reason: 'redirects (not followed)' }
  return { state: 'broken', status, reason: `HTTP ${status}` }
}

const STANDARD_PORT = { 'http:': '80', 'https:': '443' } as Record<string, string>

/**
 * Asks every address once, as described at the top of this file, and saves each result. Returns how many were
 * checked, skipped (blocked today already), left for the next run by the time budget, and could not be saved.
 */
export async function runLinkCheck(deps: LinkCheckDeps): Promise<LinkCheckResult> {
  const sendSource: Sender = (deps.send as Sender | undefined) ?? pinnedSend
  const sendPhoto = deps.send ?? fetch
  const resolveHost = deps.resolveHost ?? resolveAll
  const sleep = deps.sleep ?? wait
  const now = deps.now ?? (() => new Date())
  const gapMs = deps.gapMs ?? DEFAULT_GAP_MS
  const deadline = now().getTime() + (deps.budgetMs ?? DEFAULT_BUDGET_MS)
  const lastAsked = new Map<string, number>()
  /** Per site: its rules for our agent, or the outcome that stops every address of the site. */
  const robotsOf = new Map<string, Rule[] | Outcome>()
  /** Sites that refused an address in this run: nothing more is asked of them. */
  const refusedSites = new Set<string>()

  /** Waits until this site may be asked again, then sends. */
  const politely = async (host: string, url: string, method: 'HEAD' | 'GET'): Promise<Response> => {
    const last = lastAsked.get(host)
    if (last !== undefined) {
      const left = last + gapMs - now().getTime()
      if (left > 0) await sleep(left)
    }
    lastAsked.set(host, now().getTime())
    return sendSource(url, {
      method,
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'manual',
      credentials: 'omit',
    })
  }

  const robotsFor = async (origin: string, host: string): Promise<Rule[] | Outcome> => {
    const known = robotsOf.get(origin)
    if (known !== undefined) return known
    let result: Rule[] | Outcome
    try {
      const response = await politely(host, `${origin}/robots.txt`, 'GET')
      const status = response.status
      if (isHumanCheck(response) || isRefusal(status)) {
        await response.body?.cancel().catch(() => {})
        result = { state: 'blocked', status: null, reason: isHumanCheck(response) ? 'robots.txt: human check' : `robots.txt refused (HTTP ${status})` }
      } else if (status >= 200 && status < 300) result = rulesFor(await readCapped(response, ROBOTS_MAX_BYTES), LINK_CHECK_AGENT)
      else {
        await response.body?.cancel().catch(() => {})
        result = status >= 400 && status < 500 ? [] : { state: 'blocked', status: null, reason: `robots.txt could not be read (HTTP ${status})` }
      }
    } catch (error) {
      result = { state: 'blocked', status: null, reason: `robots.txt could not be read (${error instanceof Error ? error.name : 'no answer'})` }
    }
    robotsOf.set(origin, result)
    return result
  }

  const checkPhoto = async (url: string): Promise<Outcome> => {
    if (imageLinkProblem(url, 200, 'image/jpeg', deps.shopPrefix) !== undefined)
      return { state: 'broken', status: null, reason: 'not a Shopify Files photo address' }
    const probe = await probePhoto(url, sendPhoto)
    if (probe.ok) return { state: 'ok', status: probe.status, reason: '' }
    if (probe.status !== null && isRefusal(probe.status)) return { state: 'blocked', status: probe.status, reason: `refused (HTTP ${probe.status})` }
    if (probe.status !== null && probe.status >= 200 && probe.status < 300)
      return { state: 'broken', status: probe.status, reason: `not an image (HTTP ${probe.status})` }
    return { state: 'broken', status: probe.status, reason: probe.status === null ? 'no answer' : `HTTP ${probe.status}` }
  }

  const checkSource = async (url: string): Promise<Outcome> => {
    if (!isWebLink(url)) return { state: 'broken', status: null, reason: 'not a full web address' }
    const { origin, hostname, port, protocol } = new URL(url)
    if (port !== '' && port !== STANDARD_PORT[protocol]) return { state: 'broken', status: null, reason: 'not on the standard web port' }
    if (refusedSites.has(hostname)) return { state: 'blocked', status: null, reason: 'the site refused an earlier address in this run' }
    let addresses: string[]
    try {
      addresses = await resolveHost(hostname)
    } catch {
      return { state: 'broken', status: null, reason: 'the host name does not resolve' }
    }
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) return { state: 'broken', status: null, reason: 'the host is a private address' }

    const robots = await robotsFor(origin, hostname)
    if (!Array.isArray(robots)) return robots
    if (!allowedBy(robots, targetOf(url)!)) return { state: 'blocked', status: null, reason: 'robots.txt does not allow it' }

    let response = await politely(hostname, url, 'HEAD')
    if (response.status === 405 || response.status === 501) {
      await response.body?.cancel().catch(() => {})
      response = await politely(hostname, url, 'GET')
    }
    await response.body?.cancel().catch(() => {})
    const outcome = outcomeOf(response)
    if (outcome.state === 'blocked') refusedSites.add(hostname)
    return outcome
  }

  // Longest ago first, never checked before everything; the order of the list breaks ties.
  const unique = [...new Map(deps.links.map((link) => [link.url, link])).values()]
  const when = (link: LinkTarget) => deps.previous(link.url)?.lastChecked ?? ''
  const ordered = unique.map((link, i) => ({ link, i })).sort((a, b) => when(a.link).localeCompare(when(b.link)) || a.i - b.i)

  const result: LinkCheckResult = { checked: 0, skipped: 0, notChecked: 0, failed: 0 }
  for (const { link } of ordered) {
    const before = deps.previous(link.url)
    if (before?.state === 'blocked' && day(before.lastChecked) === day(now().toISOString())) {
      result.skipped += 1
      continue
    }
    if (now().getTime() >= deadline) {
      result.notChecked += 1
      continue
    }
    let outcome: Outcome
    try {
      outcome = link.kind === 'photo' ? await checkPhoto(link.url) : await checkSource(link.url)
    } catch (error) {
      outcome = { state: 'broken', status: null, reason: `no answer (${error instanceof Error ? error.name : 'error'})` }
    }
    try {
      await deps.save({ url: link.url, kind: link.kind, ...outcome, lastChecked: now().toISOString() })
      result.checked += 1
    } catch {
      result.failed += 1
    }
  }
  return result
}

// --- the job ------------------------------------------------------------------------------------------------------

type JobPayload = Pick<import('payload').Payload, 'find' | 'create' | 'update' | 'delete'>

/**
 * Every address the check asks: each photo that has not been taken down (removed_on_request is left out) and every
 * source link of the evidence tables (market notes, facts, price points, value history) and of a watch's retail price.
 */
export async function collectLinks(payload: JobPayload): Promise<LinkTarget[]> {
  const all = { pagination: false, depth: 0, overrideAccess: true } as const
  const [images, notes, facts, prices, history, watches] = await Promise.all([
    payload.find({ collection: 'images', ...all, where: { permission: { not_equals: 'removed_on_request' } }, select: { url: true } }),
    payload.find({ collection: 'market-notes', ...all, select: { sources: true } }),
    payload.find({ collection: 'facts', ...all, select: { sourceUrl: true } }),
    payload.find({ collection: 'price-points', ...all, select: { sourceUrl: true } }),
    payload.find({ collection: 'value-history', ...all, select: { source: true } }),
    payload.find({ collection: 'watches', ...all, where: { retailSourceUrl: { exists: true } }, select: { retailSourceUrl: true } }),
  ])
  const photos = images.docs.map((d) => d.url)
  const sources = [
    ...notes.docs.flatMap((d) => d.sources ?? []),
    ...facts.docs.map((d) => d.sourceUrl),
    ...prices.docs.map((d) => d.sourceUrl),
    ...history.docs.map((d) => d.source),
    ...watches.docs.map((d) => d.retailSourceUrl),
  ]
  const links: LinkTarget[] = []
  const seen = new Set<string>()
  for (const [kind, urls] of [['photo', photos], ['source', sources]] as const)
    for (const url of urls)
      if (typeof url === 'string' && url.trim() !== '' && !seen.has(url)) {
        seen.add(url)
        links.push({ url, kind })
      }
  return links
}

/**
 * One run: collects the addresses, asks them (runLinkCheck), upserts one LinkChecks row per address, and removes the
 * rows of addresses the catalogue no longer holds (a replaced or taken-down photo, a removed source), so the report
 * never shows a link nobody can fix. LinkChecks refuses every write through the API, so this server-side job writes
 * with overrideAccess. Run it one at a time (the url is unique, so an overlapping run's save fails and is counted).
 */
export async function linkCheckJob(
  payload: JobPayload,
  options: Omit<LinkCheckDeps, 'links' | 'previous' | 'save'> = {},
): Promise<LinkCheckResult & { removed: number }> {
  const stored = await payload.find({ collection: 'link-checks', pagination: false, depth: 0, overrideAccess: true })
  const byUrl = new Map(stored.docs.map((d) => [d.url, d]))
  const links = await collectLinks(payload)
  const result = await runLinkCheck({
    ...options,
    links,
    previous: (url) => {
      const row = byUrl.get(url)
      return row ? { url: row.url, kind: row.kind, state: row.state, status: row.status ?? null, reason: row.reason ?? '', lastChecked: row.lastChecked } : undefined
    },
    save: async (record) => {
      const row = byUrl.get(record.url)
      if (row) await payload.update({ collection: 'link-checks', id: row.id, data: record, overrideAccess: true })
      else await payload.create({ collection: 'link-checks', data: record, overrideAccess: true })
    },
  })
  const current = new Set(links.map((l) => l.url))
  const gone = stored.docs.filter((d) => !current.has(d.url)).map((d) => d.id)
  if (gone.length > 0) await payload.delete({ collection: 'link-checks', where: { id: { in: gone } }, overrideAccess: true })
  return { ...result, removed: gone.length }
}
