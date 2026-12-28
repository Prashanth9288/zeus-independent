import { createHash, timingSafeEqual } from 'node:crypto'

import { BASE_CURRENCY, type Rate } from '@/domain/currency'

// B-3.3: what GET /api/cron/fx answers. The host's scheduler (a Vercel cron entry, ops/schedules.md) calls it with
// the standing credential the owner entered for this one job: Vercel sends CRON_SECRET as "Authorization: Bearer
// <secret>". Anyone else gets 403 and nothing runs (guide section 8.2). The reply never carries a rate, a setting or
// an error text; the host's log gets the error code only.

/** A shorter credential is treated as not set, so a weak one never works. */
export const MIN_SECRET_LENGTH = 16
const NO_SOURCE = /^No exchange-rate source is approved yet/

export type CronFxDeps = { secret: string | undefined; run: () => Promise<Rate[]> }

const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest()

/** Said once for each running copy: anyone can call this address, so a line for every call would fill the host's log. */
let toldNotSet = false

function allowed(authorization: string | null, secret: string | undefined): boolean {
  const expected = (secret ?? '').trim()
  if (expected.length < MIN_SECRET_LENGTH) {
    if (!toldNotSet) console.error(`[cron fx] CRON_SECRET is not set (or is shorter than ${MIN_SECRET_LENGTH} characters): every call is refused`)
    toldNotSet = true
    return false
  }
  // Compared as digests, so the time taken says nothing about how much of the header was right.
  return timingSafeEqual(digest(authorization ?? ''), digest(`Bearer ${expected}`))
}

export async function handleCronFx(request: Request, deps: CronFxDeps): Promise<Response> {
  if (!allowed(request.headers.get('authorization'), deps.secret)) return reply(403, { status: 'refused' })
  let rates: Rate[]
  try {
    rates = await deps.run()
  } catch (error) {
    if (error instanceof Error && NO_SOURCE.test(error.message)) {
      console.error('[cron fx] no exchange-rate source is approved yet (AP-21): nothing was fetched')
      return reply(503, { status: 'no-source' })
    }
    // Only the code: a database error's text can carry its address.
    const code = (error as { code?: unknown } | null)?.code
    console.error(`[cron fx] the exchange-rate job failed (${typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown'})`)
    return reply(500, { status: 'failed' })
  }
  const stale = rates.filter((rate) => rate.stale).length
  // The US dollar is always in the answer (it is never looked up), so on its own it means the source gave nothing and no
  // rate was ever stored: not a good day.
  if (!rates.some((rate) => rate.currency !== BASE_CURRENCY)) {
    console.error('[cron fx] no exchange rate came back and none is stored: the source could not be read')
    return reply(502, { status: 'no-rates', currencies: rates.length, stale })
  }
  return reply(stale > 0 ? 502 : 200, { status: stale > 0 ? 'stale' : 'ok', currencies: rates.length, stale })
}
