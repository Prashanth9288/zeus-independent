import type { AdminViewServerProps } from 'payload'

import { requireScreen } from '@/access/require-screen'

import { AdminFrame } from './AdminFrame'
import { LeadLookupForm } from './LeadLookupForm'

// B-2.12 (PRD LEAD-2): the code lookup screen at /admin/lead-lookup, registered in src/admin-screens-b.ts. Only
// owner and sales ('lead:lookup'); the endpoint /api/lead-lookup checks the caller again on every request.
export function LeadLookup(props: AdminViewServerProps) {
  const access = requireScreen(props.initPageResult.req.user, 'lead:lookup')
  return (
    <AdminFrame screen={props} access={access} title="Code lookup">
      <LeadLookupForm />
    </AdminFrame>
  )
}

export default LeadLookup
