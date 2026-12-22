import config from '@payload-config'
import { getPayload } from 'payload'

import { handlePhotoUpload } from '@/server/photos/upload-request'

// A-2.7 (PRD ADM-3): POST /api/photos/upload, a multipart form with brandId, alt, credit, sourceUrl and either `file` or
// `address`. The photo screen calls it. Thin on purpose: who may do what, and where the picture goes, is decided in
// src/server/photos/upload-request.ts; the sign-in check is Payload's own. Only POST is exported, so every other method
// gets 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handlePhotoUpload(request, {
    authenticate: async (headers) => (await payload.auth({ headers })).user,
    findBrandHandle: async (brandId, user) => {
      const brand = await payload.findByID({
        collection: 'brands',
        id: brandId,
        depth: 0,
        user,
        overrideAccess: false,
        disableErrors: true,
      })
      return typeof brand?.handle === 'string' ? brand.handle : null
    },
    env: process.env,
    fetch: (url, init) => fetch(url, init),
  })
}
