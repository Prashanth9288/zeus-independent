// Names that are never a source someone can check: this computer, a WhatsApp chat, or our own shop.
const REFUSED_DOMAINS = ['localhost', 'wa.me', 'whatsapp.com', 'zeuskicks.com']

const IPV4 = /^\d+\.\d+\.\d+\.\d+$/

const isOrUnder = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`)

/**
 * A full web address that someone can open and check. D6: no link, no value.
 * Refused: IP addresses, localhost, host names ending in a dot, WhatsApp links and our own zeuskicks.com.
 * A link that passes is only well formed; whether it proves anything is for a person to check.
 * tests/vectors/web-link.json holds examples the Python importers check too (contract C6).
 */
export function isWebLink(value: string | null | undefined): boolean {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  let host: string
  try {
    // The parser lower-cases the host and rewrites short or hex IP forms such as 127.1 into 127.0.0.1.
    host = new URL(value).hostname
  } catch {
    return false
  }
  if (!host.includes('.') || host.endsWith('.') || host.startsWith('[') || IPV4.test(host)) return false
  return !REFUSED_DOMAINS.some((domain) => isOrUnder(host, domain))
}
