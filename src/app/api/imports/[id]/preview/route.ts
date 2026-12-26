import { handleImportPreview } from '@/server/imports'

import { type IdParams, importRouteDeps } from '../route-deps'

// B-5.6 (PRD ADM-2): GET /api/imports/<id>/preview, the owner or an editor only (others get 403). What it does is in
// src/server/imports/handle-imports.ts. Only GET is exported, so every other method gets 405 from Next.js.
export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: IdParams): Promise<Response> {
  return handleImportPreview(request, (await params).id, await importRouteDeps())
}
