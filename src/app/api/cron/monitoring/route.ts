import config from '@payload-config'
import { getPayload } from 'payload'

import { runDailyMonitoring } from '@/server/monitoring/daily'

import { handleCronMonitoring } from './cron-monitoring'

// B-3.4: GET /api/cron/monitoring, the daily checks' address for the host's scheduler (their row in ops/schedules.md,
// held until AP-28). Only the scheduler's credential (CRON_SECRET) is accepted; what it answers is in
// ./cron-monitoring.ts. The database is opened only after the credential was accepted. Only GET is exported (the
// scheduler calls GET).
export const dynamic = 'force-dynamic'

export function GET(request: Request): Promise<Response> {
  return handleCronMonitoring(request, {
    secret: process.env.CRON_SECRET,
    run: async () => runDailyMonitoring(process.env, { payload: await getPayload({ config }) }),
  })
}
