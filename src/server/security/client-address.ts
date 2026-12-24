// B-2.4: the address a request came from, for rate limits. The host (Vercel) sets x-real-ip itself and appends the
// address it saw as the LAST x-forwarded-for hop; everything to the left of it was sent by the visitor and can be
// made up, so it is never used.
export function clientAddress(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim()).filter(Boolean)
  return hops.at(-1) ?? 'unknown'
}

/**
 * The key a rate limit counts an address under. One IPv6 visitor usually holds a whole /64 (2^64 addresses), so IPv6
 * is counted per /64; IPv4 (also written inside IPv6 as ::ffff:a.b.c.d) and anything else are counted as they are.
 */
export function limitKey(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)
  if (mapped) return mapped[1]
  if (!address.includes(':')) return address
  const [head, tail = ''] = address.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = address.includes('::') && tail ? tail.split(':') : []
  const groups = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return address
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}
