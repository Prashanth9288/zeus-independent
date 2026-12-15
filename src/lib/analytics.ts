// Contract C14 (team/contracts/widgets.md): the five analytics event names. They never change.
// B-2.1: track() sends them as GA4 events with brand, watch, country and currency. The measurement ID comes from
// the environment (NEXT_PUBLIC_GA4_MEASUREMENT_ID, AP-21); without a valid one nothing is sent (local work, tests,
// previews). The page that loads gtag.js (Person A's layout) reads the same ID.
// Call track() only from client components or event handlers, never during a server render.
export const ZI_EVENTS = ['zi_view_brand', 'zi_open_watch', 'zi_enquiry', 'zi_sell', 'zi_currency_change'] as const

export type ZiEvent = (typeof ZI_EVENTS)[number]

export type TrackProps = { brand?: string; watch?: string; country?: string; currency?: string }

const GA4_ID = /^G-[A-Z0-9]{4,20}$/

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] }

export function track(event: ZiEvent, props?: TrackProps): void {
  if (typeof window === 'undefined') return
  const id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID
  if (!id || !GA4_ID.test(id)) return
  const params: Record<string, string> = {}
  for (const key of ['brand', 'watch', 'country', 'currency'] as const) {
    const value = props?.[key]
    if (value) params[key] = value
  }
  params.send_to = id
  const w = window as GtagWindow
  try {
    if (typeof w.gtag === 'function') {
      w.gtag('event', event, params)
      return
    }
    // gtag.js not loaded yet: queue the call the way its loader snippet does (an `arguments` object).
    const queue = (w.dataLayer ??= [])
    ;(function gtag(..._args: unknown[]) {
      // eslint-disable-next-line prefer-rest-params
      queue.push(arguments)
    })('event', event, params)
  } catch {
    // Analytics must never stop a visitor from reaching WhatsApp.
  }
}
