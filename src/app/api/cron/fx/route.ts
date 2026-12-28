import { runFxFetch } from '@/server/fx'

import { handleCronFx } from './cron-fx'

// B-3.3: GET /api/cron/fx, the daily exchange-rate job's address for the host's scheduler (its row in
// ops/schedules.md). Only the scheduler's credential (CRON_SECRET) is accepted; what it answers is in ./cron-fx.ts. It
// calls runFxFetch() from Person A's src/server/fx (contract C15). Only GET is exported (the scheduler calls GET).
export const dynamic = 'force-dynamic'

export function GET(request: Request): Promise<Response> {
  return handleCronFx(request, { secret: process.env.CRON_SECRET, run: () => runFxFetch() })
}
