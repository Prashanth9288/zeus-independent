import { planToday, readResults, recordResults, type MarketStore } from './results'

// B-5.2: what the two market routes do with a request, kept apart from the route files so it can be tested without a
// database or a running server. The daily job (AP-34) calls them with the system account's API key:
//   POST /api/market/queue    -> today's queue for the collector
//   POST /api/market/results  -> the collector's result lines; the notes are written and every lookup logged
// Order matters (guide section 8.2): the caller is judged first, from the headers, before the body is read. Anyone
// but the system account, signed in or not, gets 403.

export type MarketRouteDeps = {
  /** Payload's own sign-in check for these headers (the API key included). Null: nobody. */
  authenticate: (headers: Headers) => Promise<{ role?: string | null } | null>
  /** Today's calendar day, YYYY-MM-DD (UTC). */
  today: () => string
  store: MarketStore
}

/** A day's results are a few hundred kilobytes at most; anything larger is refused unread. */
export const MAX_RESULTS_BYTES = 1024 * 1024

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

const SYSTEM_ONLY = 'Only the system account may call the market job.'

async function isSystem(request: Request, deps: MarketRouteDeps): Promise<boolean> {
  const user = await deps.authenticate(request.headers)
  return user?.role === 'system'
}

const isJson = (contentType: string | null): boolean =>
  (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json'

export async function handleMarketQueue(request: Request, deps: MarketRouteDeps): Promise<Response> {
  if (!(await isSystem(request, deps))) return answer(403, { ok: false, error: SYSTEM_ONLY })
  const date = deps.today()
  try {
    const queue = await planToday(deps.store, date)
    return answer(200, { ok: true, date, blocked: queue.blocked, exhausted: queue.exhausted, items: queue.items })
  } catch (error) {
    console.error('[market] the queue could not be built', error)
    return answer(500, { ok: false, error: 'The market queue could not be built.' })
  }
}

export async function handleMarketResults(request: Request, deps: MarketRouteDeps): Promise<Response> {
  if (!(await isSystem(request, deps))) return answer(403, { ok: false, error: SYSTEM_ONLY })
  if (!isJson(request.headers.get('content-type'))) return answer(415, { ok: false, error: 'Send the results as JSON.' })
  const stated = Number(request.headers.get('content-length') ?? '0')
  if (stated > MAX_RESULTS_BYTES) return answer(413, { ok: false, error: 'The results are too large.' })

  const text = await request.text()
  if (new TextEncoder().encode(text).length > MAX_RESULTS_BYTES) return answer(413, { ok: false, error: 'The results are too large.' })
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return answer(400, { ok: false, error: 'The body is not valid JSON.' })
  }
  const read = readResults(body)
  if (!read.ok) return answer(400, { ok: false, error: read.error })

  const date = deps.today()
  try {
    const summary = await recordResults(deps.store, date, read.value)
    return answer(200, { ok: true, ...summary })
  } catch (error) {
    console.error('[market] the results could not be saved', error)
    return answer(500, { ok: false, error: 'The market results could not be saved.' })
  }
}
