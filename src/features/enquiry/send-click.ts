// B-2.2 (LEAD-1): tell our own server about a click, once, without waiting and without ever breaking the link.
// Only the click fields go; the server adds the country and the time. sendBeacon survives the page going away.
// On zeuskicks.com the pages are served through the Shopify App Proxy under /apps/zi, so the click goes through the
// proxy too (Shopify forwards /apps/zi/... to the app); on the app's own address it goes straight to /api.
const PROXY_PREFIX = '/apps/zi'
const UTM = /^[\w.\-]{1,100}$/

export function clickEndpoint(pathname: string): string {
  const proxied = pathname === PROXY_PREFIX || pathname.startsWith(`${PROXY_PREFIX}/`)
  return `${proxied ? PROXY_PREFIX : ''}/api/enquiry-click`
}

export function sendClick(fields: {
  type: 'enquiry' | 'sell'
  watch?: string
  brand?: string
  currency?: string
}): void {
  try {
    const raw = new URLSearchParams(window.location.search).get('utm_source')?.trim()
    const utmSource = raw && UTM.test(raw) ? raw : undefined
    const body = JSON.stringify({ ...fields, page: window.location.pathname, utmSource })
    const endpoint = clickEndpoint(window.location.pathname)
    if (typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(endpoint, body) // sent as text/plain, which the endpoint accepts
    } else {
      void fetch(endpoint, {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body,
      }).catch(() => {})
    }
  } catch {
    // A click that cannot be recorded must still open WhatsApp.
  }
}
