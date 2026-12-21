import { type NextRequest, NextResponse } from 'next/server'

import { guardRequest } from '@/server/security/page-guard'

// B-2.4: the Next.js request guard (Next 16 renamed middleware to proxy; it runs on Node). The rules are in
// src/server/security/page-guard.ts; this file only turns a refusal into a short page.
const MESSAGES: Record<number, string> = {
  401: 'This preview needs the password.',
  403: 'This page is not available here.',
  429: 'Too many tries. Please wait a minute.',
  500: 'This page is not available right now.',
}

// The address the host saw: its own X-Real-IP, else the last X-Forwarded-For entry (the one the host appended; a visitor
// can write anything in front of it).
function clientAddress(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim()).filter(Boolean)
  return hops.at(-1) ?? 'unknown'
}

export function proxy(request: NextRequest): NextResponse {
  const url = request.nextUrl
  const result = guardRequest(
    {
      pathname: url.pathname,
      rawQuery: request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '',
      authorization: request.headers.get('authorization'),
      clientAddress: clientAddress(request.headers),
    },
    process.env,
    Date.now(),
  )
  if (result.pass) return NextResponse.next()
  if (result.status === 500) console.error(`[page guard] ${result.reason}`)
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow',
  })
  if (result.status === 401) headers.set('WWW-Authenticate', 'Basic realm="Zeus Independent preview", charset="UTF-8"')
  if (result.retryAfterS) headers.set('Retry-After', String(result.retryAfterS))
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Not available</title></head><body><p>${MESSAGES[result.status]}</p></body></html>`
  return new NextResponse(body, { status: result.status, headers })
}

// No matcher: every request reaches the guard, so no look-alike path can skip it. The guard lets the built files pass.
