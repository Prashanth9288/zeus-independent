import config from '@payload-config'
import { getPayload } from 'payload'

import { recordClick } from '@/server/leads/record-click'

// B-2.2 (LEAD-1): POST /api/enquiry-click, an open route (section 8.2). All the checks are in recordClick.
export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  return recordClick(request, { payload: await getPayload({ config }) })
}
