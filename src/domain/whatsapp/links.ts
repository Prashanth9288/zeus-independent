// R1: enquiry only. These links are the only way a visitor can buy or sell.
const CHAT = 'https://wa.me/919000301208'

export type LinkWatch = { handle: string; brandName: string; reference: string | null; title: string }

// encodeURIComponent writes spaces as %20, the form WhatsApp documents.
const chat = (message: string): string => `${CHAT}?text=${encodeURIComponent(message)}`

const nameOf = (watch: LinkWatch): string => `${watch.brandName} ${watch.reference?.trim() || watch.title}`

export function enquiryUrl(watch: LinkWatch): string {
  return chat(`Hi Zeus Kicks, I'm interested in ${nameOf(watch)} (ZI-${watch.handle})`)
}

export function sellUrl(watch?: LinkWatch): string {
  return watch
    ? chat(`Hi Zeus Kicks, I'd like to sell or trade my ${nameOf(watch)} (ZI-SELL-${watch.handle})`)
    : chat("Hi Zeus Kicks, I'd like to sell or trade my watch (ZI-SELL)")
}
