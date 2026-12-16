import config from '@payload-config'
import { getPayload } from 'payload'

import type { ActivationPayload } from '@/server/activation/activate-brand'
import { handleActivation } from '@/server/activation/handle-activation'

// A-1.13 (PRD 7.4): POST /api/activation with { brandId, mode: 'preview' | 'confirm', includeNotLive? }. The Activate
// brand button on the brand screen (A-1.14) calls it, first to preview and then to confirm. Owner only.
// Thin on purpose: who may do what is decided in src/server/activation/handle-activation.ts, and the sign-in check is
// Payload's own (it reads the login cookie and applies the CSRF rules set in payload.config.ts). Only POST is exported,
// so every other method gets 405 from Next.js. The request and the reply are in team/contracts/pages-and-photos.md.
export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handleActivation(request, {
    // 'brands' and 'watches' are not in Payload's generated collection list until Person B's tables arrive (B-1.3):
    // one cast, here.
    payload: payload as unknown as ActivationPayload,
    authenticate: async (headers) => (await payload.auth({ headers })).user,
  })
}
