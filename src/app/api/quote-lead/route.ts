import config from '@payload-config'
import { getPayload } from 'payload'

import { CONSENT_WORDING_VERSION, quoteFormSwitchedOn } from '@/features/quote-form'
import { recordQuoteLead } from '@/server/leads/quote-lead'

// B-6.12 (LEAD-4): POST /api/quote-lead, an open route (section 8.2) that answers 404 until the owner switches the quote
// form on (ZI_QUOTE_FORM=on, AP-40). All the checks are in recordQuoteLead.
export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  return recordQuoteLead(request, {
    payload: () => getPayload({ config }),
    enabled: quoteFormSwitchedOn(),
    wording: CONSENT_WORDING_VERSION,
  })
}
