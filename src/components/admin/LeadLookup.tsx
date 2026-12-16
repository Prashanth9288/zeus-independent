import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'

import { requireScreen } from '@/access/require-screen'

import { LeadLookupForm } from './LeadLookupForm'

// B-2.12 (PRD LEAD-2): the code lookup screen at /admin/lead-lookup, registered in src/admin-screens-b.ts. Only
// owner and sales ('lead:lookup'); the endpoint /api/lead-lookup checks the caller again on every request.
export function LeadLookup({ initPageResult }: AdminViewServerProps) {
  const access = requireScreen(initPageResult.req.user, 'lead:lookup')
  return (
    <main style={{ padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth: '72rem' }}>
      <h1>Code lookup</h1>
      {access === 'allowed' ? (
        <LeadLookupForm />
      ) : (
        <>
          <p>You do not have access to this screen.</p>
          {access === 'signed-out' ? (
            <p>
              <Link href="/admin/login">Sign in</Link>
            </p>
          ) : null}
        </>
      )}
    </main>
  )
}

export default LeadLookup
