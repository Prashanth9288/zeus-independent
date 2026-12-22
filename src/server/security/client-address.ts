// B-2.4: the address a request came from, for rate limits. The host (Vercel) sets x-real-ip itself and appends the
// address it saw as the LAST x-forwarded-for hop; everything to the left of it was sent by the visitor and can be
// made up, so it is never used.
export function clientAddress(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim()).filter(Boolean)
  return hops.at(-1) ?? 'unknown'
}
