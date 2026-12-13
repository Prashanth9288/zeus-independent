// Contract C14 (team/contracts/widgets.md): the five analytics event names. They never change.
// B-2.1 fills track() in so it sends GA4 events; until then it does nothing.
// Call track() only from client components or event handlers, never during a server render.
export const ZI_EVENTS = ['zi_view_brand', 'zi_open_watch', 'zi_enquiry', 'zi_sell', 'zi_currency_change'] as const

export type ZiEvent = (typeof ZI_EVENTS)[number]

export type TrackProps = { brand?: string; watch?: string; country?: string; currency?: string }

export function track(_event: ZiEvent, _props?: TrackProps): void {}
