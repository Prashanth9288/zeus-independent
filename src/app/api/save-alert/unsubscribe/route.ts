import { handleUnsubscribe } from '@/server/alerts'
import { liveStore } from '@/server/alerts/live'

// B-6.6 (PUB-15): the unsubscribe link in every email. Opening it shows a button; the button deletes the contact at
// once. It works even while save-and-alert is switched off.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handleUnsubscribe(request, { store: liveStore })
}

export async function POST(request: Request) {
  return handleUnsubscribe(request, { store: liveStore })
}
