import config from '@payload-config'
import { getPayload } from 'payload'

import { leadLookupResponse } from '@/server/leads/lookup'

// B-2.12 (PRD LEAD-2): GET /api/lead-lookup?code=ZI-... for owner and sales only. The checks and the lookup live in
// src/server/leads/lookup.ts (leadLookupResponse); this file only hands it Payload and the request.
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return leadLookupResponse(payload, request)
}
