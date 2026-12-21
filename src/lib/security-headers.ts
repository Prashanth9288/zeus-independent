// Contract C7 (team/contracts/widgets.md). Stand-ins from B-1.4; B-2.4 (P2-31) fills them.
// next.config.ts returns securityHeaders() for every path. isIndexingOn() is the one switch that Person A's
// search-engine code and these headers both read; it stays false until the owner approves public launch (AP-31).
export type SecurityHeader = { key: string; value: string }

// Next.js reads next.config.ts headers() when it builds, so changing this switch takes effect with the next build, as
// robots.txt does (src/app/robots.ts). Keep it a constant; a value read at run time would not reach the header.
export function isIndexingOn(): boolean {
  return false
}

// The headers every response carries. Framing: only this site may frame its own pages (the admin included); the
// policy names nothing else, so it limits who frames us and never what we embed (the Instagram feed, B-2.7).
// The sign-in cookie's flags are not a header here: Payload sets them (src/plugins/auth-hardening.ts).
export function buildSecurityHeaders(indexing: boolean): SecurityHeader[] {
  return [
    ...(indexing ? [] : [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]),
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  ]
}

export function securityHeaders(): SecurityHeader[] {
  return buildSecurityHeaders(isIndexingOn())
}
