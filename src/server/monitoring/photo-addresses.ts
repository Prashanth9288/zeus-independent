import { imageLinkProblem } from '@/domain/rules/image-link'

import type { Alert, Check } from './checks'

// B-3.4: the check for a photo address that stops answering. It asks every stored photo address once and raises ONE
// alert per run that names the broken addresses and their watches. The list of addresses is an input: the daily run
// passes the photos the pages may show (B-3.3 wires it).
//
// It follows the photo-link rule of A-1.5 (src/domain/rules/image-link.ts, Person A's, imported only): only an
// address on cdn.shopify.com (inside the shop's folder when ZI_SHOP_FILES_PREFIX is set) is ever fetched, and only
// exactly 200 with an image type counts as answering. Any other address is broken without a request, so this check can
// never make the server fetch another site. Addresses are asked a few at a time within a time budget, so a slow CDN
// cannot hold the daily run past the host's time limit; what is left is counted as not checked.

export type PhotoAddress = { url: string; watch: string }
export type ProbeResult = { ok: boolean; status: number | null }

export const PROBE_TIMEOUT_MS = 10_000
export const DEFAULT_CONCURRENCY = 6
export const DEFAULT_BUDGET_MS = 120_000
const DEFAULT_LIST_MAX = 20

/** What is wrong with the address itself (before any request), or nothing. */
const addressProblem = (url: string, shopPrefix?: string): string | undefined =>
  imageLinkProblem(url, 200, 'image/jpeg', shopPrefix)

/** The address as the alert names it: no login part, query or hash. */
function shown(url: string): string {
  try {
    const u = new URL(url)
    return `${u.origin}${u.pathname}`
  } catch {
    return '(an address that cannot be read)'
  }
}

/**
 * Asks one address: HEAD, no redirect followed, ten seconds at most; GET when the host refuses HEAD (its body is
 * cancelled unread). An address outside cdn.shopify.com is never fetched. `send` is fetch; tests pass a stand-in.
 */
export async function probePhoto(url: string, send: typeof fetch = fetch): Promise<ProbeResult> {
  if (addressProblem(url) !== undefined) return { ok: false, status: null }
  const ask = (method: 'HEAD' | 'GET') =>
    send(url, { method, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
  let response = await ask('HEAD')
  if (response.status === 405 || response.status === 501) {
    await response.body?.cancel().catch(() => {})
    response = await ask('GET')
  }
  await response.body?.cancel().catch(() => {})
  const ok = imageLinkProblem(url, response.status, response.headers.get('content-type')) === undefined
  return { ok, status: response.status }
}

export function photoAddressCheck(deps: {
  /** Every photo the pages may show (all of them, not one page of a find). */
  listPhotos(): Promise<PhotoAddress[]>
  probe(url: string): Promise<ProbeResult>
  /** This shop's folder on cdn.shopify.com (ZI_SHOP_FILES_PREFIX, readShopFilesPrefix()), when it is set. */
  shopPrefix?: string
  /** Broken addresses named in the alert; the rest are counted. */
  listMax?: number
  /** How many addresses are asked at the same time. */
  concurrency?: number
  /** No new address is asked after this many milliseconds; the rest are counted as not checked. */
  budgetMs?: number
  now?: () => number
}): Check {
  return {
    name: 'photo-addresses',
    async run(): Promise<Alert[]> {
      const now = deps.now ?? Date.now
      const deadline = now() + (deps.budgetMs ?? DEFAULT_BUDGET_MS)
      const watchesOf = new Map<string, Set<string>>()
      for (const p of await deps.listPhotos()) watchesOf.set(p.url, (watchesOf.get(p.url) ?? new Set()).add(p.watch))

      const broken: string[] = []
      const toAsk: string[] = []
      for (const url of watchesOf.keys()) {
        if (addressProblem(url, deps.shopPrefix) !== undefined) broken.push(`${shown(url)} (${!url.toLowerCase().startsWith('https://') ? 'not https' : 'not this shop\'s Shopify Files'}; watch ${[...watchesOf.get(url)!].join(', ')})`)
        else toAsk.push(url)
      }

      let next = 0
      let notChecked = 0
      const failures = new Map<string, string>()
      const worker = async () => {
        while (next < toAsk.length) {
          const url = toAsk[next++]!
          if (now() >= deadline) {
            notChecked += 1
            continue
          }
          try {
            const result = await deps.probe(url)
            if (!result.ok) failures.set(url, result.status === null ? 'no answer' : `HTTP ${result.status}`)
          } catch (error) {
            failures.set(url, error instanceof Error ? error.name : 'no answer')
          }
        }
      }
      const workers = Math.max(1, Math.min(deps.concurrency ?? DEFAULT_CONCURRENCY, toAsk.length))
      await Promise.all(Array.from({ length: workers }, worker))
      // In the order of the list, whatever order the answers came in.
      for (const url of toAsk) {
        const reason = failures.get(url)
        if (reason) broken.push(`${shown(url)} (${reason}; watch ${[...watchesOf.get(url)!].join(', ')})`)
      }

      if (broken.length === 0 && notChecked === 0) return []
      const max = deps.listMax ?? DEFAULT_LIST_MAX
      const named = broken.slice(0, max)
      const more = broken.length - named.length
      const parts: string[] = []
      if (broken.length > 0) parts.push(`${broken.length} photo address${broken.length === 1 ? '' : 'es'} stopped answering`)
      if (notChecked > 0) parts.push(`${notChecked} photo address${notChecked === 1 ? ' was' : 'es were'} not checked (time budget reached)`)
      return [
        {
          check: 'photo-addresses',
          severity: 'warning',
          title: parts.join('; '),
          detail: [...named, ...(more > 0 ? [`... and ${more} more`] : [])].join('\n') || 'Every address asked answered.',
        },
      ]
    },
  }
}
