import config from '@payload-config'
import { getPayload } from 'payload'

import { handleTakeDown } from '@/server/photos/take-down-request'
import type { PhotosPayload } from '@/server/photos/take-down'

// A-1.8 (PRD ADM-3): POST /api/photos/take-down with { photoId }. The Take down button on the photo screen calls it.
// Thin on purpose: who may do what is decided in src/server/photos/take-down-request.ts, and the sign-in check is
// Payload's own (it reads the login cookie and applies the CSRF rules set in payload.config.ts). Only POST is exported,
// so every other method gets 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handleTakeDown(request, {
    // 'images' is not in Payload's generated collection list until Person B's tables arrive (B-1.3): one cast, here.
    payload: payload as unknown as PhotosPayload,
    authenticate: async (headers) => (await payload.auth({ headers })).user,
  })
}
