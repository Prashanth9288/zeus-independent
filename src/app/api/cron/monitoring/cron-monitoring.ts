import { createHash, timingSafeEqual } from 'node:crypto'

import type { RunSummary } from '@/server/monitoring/run'

// B-3.4: what GET /api/cron/monitoring answers. It follows GET /api/cron/fx (./../fx/cron-fx.ts, B-3.3): the host's
// scheduler (a Vercel cron entry, ops/schedules.md; held, AP-28) calls it with the standing credential the owner
// entered for this job: Vercel sends CRON_SECRET as "Authorization: Bearer <secret>". Anyone else gets 403 and nothing
// runs, and no database is opened (guide section 8.2). The reply carries counts only: never an alert, a setting or an
// error text; the host's log gets the error code only.

/** A shorter credential is treated as not set, so a weak one never works. */
export const MIN_SECRET_LENGTH = 16

export type CronMonitoringDeps = { secret: string | undefined; run: () => Promise<RunSummary> }

const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest()

/** Said once for each running copy: anyone can call this address, so a line for every call would fill the host's log. */
let toldNotSet = false

function allowed(authorization: string | null, secret: string | undefined): boolean {
  const expected = (secret ?? '').trim()
  if (expected.length < MIN_SECRET_LENGTH) {
    if (!toldNotSet) console.error(`[cron monitoring] CRON_SECRET is not set (or is shorter than ${MIN_SECRET_LENGTH} characters): every call is refused`)
    toldNotSet = true
    return false
  }
  // Compared as digests, so the time taken says nothing about how much of the header was right.
  return timingSafeEqual(digest(authorization ?? ''), digest(`Bearer ${expected}`))
}

export async function handleCronMonitoring(request: Request, deps: CronMonitoringDeps): Promise<Response> {
  if (!allowed(request.headers.get('authorization'), deps.secret)) return reply(403, { status: 'refused' })
  let summary: RunSummary
  try {
    summary = await deps.run()
  } catch (error) {
    // Only the code: a database error's text can carry its address.
    const code = (error as { code?: unknown } | null)?.code
    console.error(`[cron monitoring] the daily checks could not run (${typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown'})`)
    return reply(500, { status: 'failed' })
  }
  // A check that could not run is already an alert of its own; the 502 is for the host's cron page, which shows codes.
  const { checks, alerts, failedChecks } = summary
  return reply(failedChecks > 0 ? 502 : 200, { status: failedChecks > 0 ? 'checks-failed' : 'ok', checks, alerts, failedChecks })
}
