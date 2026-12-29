// A-2.2: the same page as a Liquid answer. Shopify wraps an App Proxy answer in the store's theme (header and footer)
// only when it says Content-Type: application/liquid. It answers 404 unless ZI_PROXY_TRIAL=1.
import { readPublicBase } from '@/lib/seo/site'

import { TRIAL_DESCRIPTION, TRIAL_HTML, trialOn } from '../content'

export const dynamic = 'force-dynamic'

/** The app's stylesheets, read off the ordinary trial page and written with the app's public address. */
async function stylesheets(request: Request): Promise<string> {
  try {
    const page = await (await fetch(new URL('/trial', request.url))).text()
    const hrefs = [...page.matchAll(/<link rel="stylesheet" href="(\/_next\/static\/[^"]+)"/g)].map((found) => found[1])
    return hrefs.map((href) => `<link rel="stylesheet" href="${readPublicBase()}${href}">`).join('\n')
  } catch {
    return ''
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!trialOn()) return new Response('Not found', { status: 404 })
  const body = [
    await stylesheets(request),
    `<meta name="description" content="${TRIAL_DESCRIPTION}">`,
    '<meta name="robots" content="noindex, nofollow">',
    TRIAL_HTML,
    '<p>Filled in by the store: {{ shop.name }}. Page title: {{ page_title }}.</p>',
  ].join('\n')
  return new Response(body, {
    headers: {
      'Content-Type': 'application/liquid; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store',
    },
  })
}
