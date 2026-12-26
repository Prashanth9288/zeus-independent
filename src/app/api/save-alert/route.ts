import { after } from 'next/server'

import { ALERT_CONSENT_WORDING_VERSION, saveAlertsSwitchedOn } from '@/features/save-alerts'
import { recordSaveAlert } from '@/server/alerts'
import { liveBase, liveMailer, liveSecret, liveStore } from '@/server/alerts/live'

// B-6.6 (PUB-15): POST /api/save-alert, the save-and-alert form's route. Closed (404) until the owner's yes (AP-40,
// ZI_SAVE_ALERTS=on). Everything it checks is in src/server/alerts/save-alert.ts.
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return recordSaveAlert(request, {
    store: liveStore,
    send: liveMailer,
    enabled: saveAlertsSwitchedOn(),
    wording: ALERT_CONSENT_WORDING_VERSION,
    base: liveBase(),
    secret: liveSecret(),
    // The confirmation email goes out after the answer, so the answer never depends on it.
    defer: after,
  })
}
