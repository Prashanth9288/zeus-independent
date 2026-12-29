import { handleImportApprove } from '@/server/imports'

import { type IdParams, importRouteDeps } from '../route-deps'

// B-5.6 (PRD ADM-2, AP-35): POST /api/imports/<id>/approve with {"fingerprint": "..."}, the owner or an editor only
// (others get 403). It approves only a run that waits for approval, and only the difference the person was shown.
// What it does is in src/server/imports/handle-imports.ts. Only POST is exported, so every other method gets 405.
export async function POST(request: Request, { params }: IdParams): Promise<Response> {
  return handleImportApprove(request, (await params).id, await importRouteDeps())
}
