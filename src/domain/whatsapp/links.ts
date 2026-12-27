import { QUOTE_TERMS_LINE, QUOTE_TERMS_STATUS } from './quote-terms'

// R1: enquiry only. These links are the only way a visitor can buy or sell.
const CHAT = 'https://wa.me/919000301208'

export type LinkWatch = { handle: string; brandName: string; reference: string | null; title: string }

// Contract C7: the watch the enquiry blocks take. brandHandle is for what B-2.1 and B-2.2 record with a click
// (brand, watch); a WatchCard and a WatchDetailData already carry it. Country, currency and page are not part of
// it: the enquiry blocks read them on the client (team/contracts/widgets.md).
export type EnquiryWatch = LinkWatch & { brandHandle: string }

// Half an emoji (a lone surrogate, for example from a title cut to a length) becomes U+FFFD, because
// encodeURIComponent throws on it. String.prototype.toWellFormed does the same but is not in the ES2022 types.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

// encodeURIComponent writes spaces as %20, the form WhatsApp documents.
const chat = (message: string): string =>
  `${CHAT}?text=${encodeURIComponent(message.replace(LONE_SURROGATE, '�'))}`

const nameOf = (watch: LinkWatch): string => `${watch.brandName} ${watch.reference?.trim() || watch.title}`

// B-6.1: the watch card of the shared inbox (src/server/leads/whatsapp-api.ts) names the watch with these same words.
export const watchName = nameOf

export function enquiryUrl(watch: LinkWatch): string {
  return chat(`Hi Zeus Kicks, I'm interested in ${nameOf(watch)} (ZI-${watch.handle})`)
}

export function sellUrl(watch?: LinkWatch): string {
  return watch
    ? chat(`Hi Zeus Kicks, I'd like to sell or trade my ${nameOf(watch)} (ZI-SELL-${watch.handle})`)
    : chat("Hi Zeus Kicks, I'd like to sell or trade my watch (ZI-SELL)")
}

// 'Get a quote' shares the enquiry code ZI-{handle} unless the owner decides otherwise (AP-17).
// B-6.3: the international terms line follows on its own line only once the accountant approves it (AP-40);
// while it is a draft the text is exactly what it was before.
export function quoteUrl(watch: LinkWatch): string {
  const request = `Hi Zeus Kicks, I'd like a written quote for ${nameOf(watch)} (ZI-${watch.handle})`
  return chat(QUOTE_TERMS_STATUS === 'approved' ? `${request}\n${QUOTE_TERMS_LINE}` : request)
}

// R9: the 'Ask us to remove it' link under every photo (PhotoCredit). Its own code ZI-PHOTO-{handle} keeps
// a removal request from ever being counted as an enquiry.
export function takedownUrl(watchHandle: string, sourceUrl: string): string {
  return chat(`Hi Zeus Kicks, please remove this photo (ZI-PHOTO-${watchHandle}), source: ${sourceUrl}`)
}
