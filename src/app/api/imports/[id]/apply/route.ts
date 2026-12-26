import { handleImportApply } from '@/server/imports'

import { type IdParams, importRouteDeps } from '../route-deps'

// B-5.6 (PRD ADM-2, AP-35): POST /api/imports/<id>/apply, the owner or an editor only (others get 403). It refuses a
// run that nobody approved (409). Writing from the admin is switched off (501): Person A's importer writes an approved
// run with --apply-run. What it does is in src/server/imports/handle-imports.ts. Only POST is exported.
export async function POST(request: Request, { params }: IdParams): Promise<Response> {
  return handleImportApply(request, (await params).id, await importRouteDeps())
}
