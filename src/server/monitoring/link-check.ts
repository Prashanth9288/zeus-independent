import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import { imageLinkProblem } from '@/domain/rules/image-link'
import { isWebLink } from '@/domain/rules/web-link'

import { probePhoto, PROBE_TIMEOUT_MS } from './photo-addresses'

// B-5.4 (PRD ADM-8): the scheduled link check that feeds the stale-data report. Once a day it asks every photo and
// source address the catalogue holds and stores what it found in LinkChecks (one row per address: its state, the
// HTTP status and the time it was checked). Its schedule is its row in ops/schedules.md (B-3.3).
//
// How it asks:
//  - One address at a time, and a site's addresses at least `gapMs` apart (robots.txt counts), so no site sees more
//    than one request every few seconds from us. A time budget ends the run; what is left waits for tomorrow.
//  - A photo is asked only on cdn.shopify.com (in this shop's folder when ZI_SHOP_FILES_PREFIX is set), through
//    B-3.4's probePhoto (A-1.5's photo-link rule). Photos are not spaced out: the CDN is built for many requests.
//  - A source must be a full web link (D6) whose host resolves only to public addresses: the server never asks
//    its own network. Before the first address of a site it reads that site's robots.txt (RFC 9309): a missing file
//    (4xx) means no rules; a file that cannot be read (3xx, 5xx, no answer) means we may not ask. A refused address is
//    recorded as blocked and never asked.
//  - HEAD with no redirect followed and ten seconds at most; GET only when the site refuses HEAD (body unread).
//  - A refusal (401, 403, 429) or a human check is recorded as blocked, never as broken, and an address recorded as
//    blocked today is not asked again until tomorrow. Nothing is ever retried within a run.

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

/** The name we give in every request and look for in robots.txt. */
export const LINK_CHECK_AGENT = 'ZeusIndependentLinkCheck'
const USER_AGENT = `${LINK_CHECK_AGENT}/1.0`
export const DEFAULT_GAP_MS = 5_000
export const DEFAULT_BUDGET_MS = 10 * 60_000
/** A robots.txt larger than this is read only up to here (RFC 9309 asks for at least 500 KiB). */
const ROBOTS_MAX_CHARS = 512 * 1024

// --- robots.txt ---------------------------------------------------------------------------------------------------

type Rule = { allow: boolean; path: string }

/** The rule groups of a robots.txt, by lower-cased agent name. */
function parseRobots(text: string): Map<string, Rule[]> {
  const groups = new Map<string, Rule[]>()
  let agents: string[] = []
  let inRules = false
  for (const raw of text.slice(0, ROBOTS_MAX_CHARS).split(/\r\n|\r|\n/)) {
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
      const agent = value.toLowerCase()
      agents.push(agent)
      if (!groups.has(agent)) groups.set(agent, [])
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true
      for (const agent of agents) groups.get(agent)!.push({ allow: key === 'allow', path: value })
    }
  }
  return groups
}

/** A robots.txt path pattern (with * and a closing $) as a regular expression anchored at the start. */
function patternOf(path: string): RegExp {
  const exact = path.endsWith('$')
  const body = (exact ? path.slice(0, -1) : path)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${body}${exact ? '$' : ''}`)
}

/**
 * Whether robots.txt lets our agent ask this address: the group that names our agent, or else the * group; the
 * longest matching path wins, and Allow wins a tie (RFC 9309 section 2.2.2). An empty Disallow allows everything.
 */
export function robotsAllows(robots: string, url: string, agent: string = LINK_CHECK_AGENT): boolean {
  const groups = parseRobots(robots)
  const rules = groups.get(agent.toLowerCase()) ?? groups.get('*') ?? []
  let target: string
  try {
    const u = new URL(url)
    target = `${u.pathname}${u.search}`
  } catch {
    return false
  }
  let best: Rule | undefined
  for (const rule of rules) {
    if (rule.path === '' || !patternOf(rule.path).test(target)) continue
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule
  }
  return best ? best.allow : true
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

/** True when an IP address is on the public internet: not private, loopback, link-local, shared or unspecified. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return ipv4Public(ip)
  if (kind !== 6) return false
  const lower = ip.toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return ipv4Public(mapped[1]!)
  if (lower === '::' || lower === '::1') return false
  // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast), ::ffff:0:0/96 in hex form.
  if (/^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff') || lower.startsWith('::ffff:')) return false
  return true
}

const resolveAll = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address)

// --- the run ------------------------------------------------------------------------------------------------------

export type LinkCheckDeps = {
  links: LinkTarget[]
  /** The stored row for an address, if any. */
  previous(url: string): LinkRecord | undefined
  /** Stores one address's result (an upsert by url). */
  save(record: LinkRecord): Promise<void>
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

/** What an answer means for an address. */
function outcomeOf(response: Response): Outcome {
  const status = response.status
  if (response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge') return { state: 'blocked', status, reason: 'human check' }
  if (status === 401 || status === 403 || status === 429) return { state: 'blocked', status, reason: `refused (HTTP ${status})` }
  if (status >= 200 && status < 300) return { state: 'ok', status, reason: '' }
  // A redirect is not followed: the address still answers, so it is not dead.
  if (status >= 300 && status < 400) return { state: 'ok', status, reason: 'redirects (not followed)' }
  return { state: 'broken', status, reason: `HTTP ${status}` }
}

/**
 * Asks every address once, as described at the top of this file, and saves each result. Returns how many were
 * checked, how many were skipped (blocked today already) and how many the time budget left for tomorrow.
 */
export async function runLinkCheck(deps: LinkCheckDeps): Promise<{ checked: number; skipped: number; notChecked: number }> {
  const send = deps.send ?? fetch
  const resolveHost = deps.resolveHost ?? resolveAll
  const sleep = deps.sleep ?? wait
  const now = deps.now ?? (() => new Date())
  const gapMs = deps.gapMs ?? DEFAULT_GAP_MS
  const deadline = now().getTime() + (deps.budgetMs ?? DEFAULT_BUDGET_MS)
  const lastAsked = new Map<string, number>()
  const robotsOf = new Map<string, Outcome | string>()

  /** Waits until this site may be asked again, then sends. */
  const politely = async (host: string, url: string, method: 'HEAD' | 'GET'): Promise<Response> => {
    const last = lastAsked.get(host)
    if (last !== undefined) {
      const left = last + gapMs - now().getTime()
      if (left > 0) await sleep(left)
    }
    lastAsked.set(host, now().getTime())
    return send(url, {
      method,
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
  }

  /** The site's robots.txt text, or the outcome that stops every address of the site. Read once a run. */
  const robotsFor = async (origin: string, host: string): Promise<Outcome | string> => {
    const known = robotsOf.get(origin)
    if (known !== undefined) return known
    let result: Outcome | string
    try {
      const response = await politely(host, `${origin}/robots.txt`, 'GET')
      if (response.status >= 200 && response.status < 300) result = (await response.text()).slice(0, ROBOTS_MAX_CHARS)
      else {
        await response.body?.cancel().catch(() => {})
        result = response.status >= 400 && response.status < 500 ? '' : { state: 'blocked', status: null, reason: `robots.txt could not be read (HTTP ${response.status})` }
      }
    } catch (error) {
      result = { state: 'blocked', status: null, reason: `robots.txt could not be read (${error instanceof Error ? error.name : 'no answer'})` }
    }
    robotsOf.set(origin, result)
    return result
  }

  // Photos all live on Shopify's CDN, built for this, so they are not spaced out like a site's pages.
  const checkPhoto = async (url: string): Promise<Outcome> => {
    if (imageLinkProblem(url, 200, 'image/jpeg', deps.shopPrefix) !== undefined)
      return { state: 'broken', status: null, reason: 'not a Shopify Files photo address' }
    const probe = await probePhoto(url, send)
    if (probe.status === null) return { state: 'broken', status: null, reason: 'not a Shopify Files photo address' }
    return probe.ok ? { state: 'ok', status: probe.status, reason: '' } : { state: 'broken', status: probe.status, reason: `HTTP ${probe.status}` }
  }

  const checkSource = async (url: string): Promise<Outcome> => {
    if (!isWebLink(url)) return { state: 'broken', status: null, reason: 'not a full web address' }
    const { origin, hostname } = new URL(url)
    let addresses: string[]
    try {
      addresses = await resolveHost(hostname)
    } catch {
      return { state: 'broken', status: null, reason: 'the host name does not resolve' }
    }
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) return { state: 'broken', status: null, reason: 'the host is a private address' }

    const robots = await robotsFor(origin, hostname)
    if (typeof robots !== 'string') return robots
    if (!robotsAllows(robots, url)) return { state: 'blocked', status: null, reason: 'robots.txt does not allow it' }

    let response = await politely(hostname, url, 'HEAD')
    if (response.status === 405 || response.status === 501) {
      await response.body?.cancel().catch(() => {})
      response = await politely(hostname, url, 'GET')
    }
    await response.body?.cancel().catch(() => {})
    return outcomeOf(response)
  }

  let checked = 0
  let skipped = 0
  let notChecked = 0
  const seen = new Set<string>()
  for (const link of deps.links) {
    if (seen.has(link.url)) continue
    seen.add(link.url)
    const before = deps.previous(link.url)
    if (before?.state === 'blocked' && day(before.lastChecked) === day(now().toISOString())) {
      skipped += 1
      continue
    }
    if (now().getTime() >= deadline) {
      notChecked += 1
      continue
    }
    let outcome: Outcome
    try {
      outcome = link.kind === 'photo' ? await checkPhoto(link.url) : await checkSource(link.url)
    } catch (error) {
      outcome = { state: 'broken', status: null, reason: `no answer (${error instanceof Error ? error.name : 'error'})` }
    }
    await deps.save({ url: link.url, kind: link.kind, ...outcome, lastChecked: now().toISOString() })
    checked += 1
  }
  return { checked, skipped, notChecked }
}

// --- the daily job ------------------------------------------------------------------------------------------------

type JobPayload = Pick<import('payload').Payload, 'find' | 'create' | 'update'>

/**
 * Every address the check asks: each photo the pages may show (a taken-down photo is left out) and every source link
 * of the evidence tables (market notes, facts, price points, value history) and of a watch's retail price.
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
 * The scheduled run: collects the addresses, asks them (runLinkCheck) and upserts one LinkChecks row per address.
 * LinkChecks refuses every write through the API, so this server-side job writes with overrideAccess.
 */
export async function linkCheckJob(
  payload: JobPayload,
  options: Omit<LinkCheckDeps, 'links' | 'previous' | 'save'> = {},
): Promise<{ checked: number; skipped: number; notChecked: number }> {
  const stored = await payload.find({ collection: 'link-checks', pagination: false, depth: 0, overrideAccess: true })
  const byUrl = new Map(stored.docs.map((d) => [d.url, d]))
  return runLinkCheck({
    ...options,
    links: await collectLinks(payload),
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
}
