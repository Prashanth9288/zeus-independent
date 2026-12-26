import { saveAlertsSwitchedOn } from '@/features/save-alerts'
import { handleConfirm } from '@/server/alerts'
import { liveStore } from '@/server/alerts/live'

// B-6.6 (PUB-15): the confirmation link in the first email. Opening it shows a button; the button confirms.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handleConfirm(request, { store: liveStore, enabled: saveAlertsSwitchedOn() })
}

export async function POST(request: Request) {
  return handleConfirm(request, { store: liveStore, enabled: saveAlertsSwitchedOn() })
}
