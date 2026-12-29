import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

import { requireScreen } from '@/access/require-screen'
import { loadRightsReport, type RightsReport } from '@/server/legal/rights-report'

// B-3.5 (P3-03, rule R9): the photo-rights report at /admin/photo-rights, registered in src/admin-screens-b.ts. Staff
// who may read the catalogue ('catalogue:read': owner, editor, sales) see it; the importer and a signed-out visitor do
// not. The tables are read as the signed-in person (loadRightsReport). The screen only reads: a photo's state is
// changed on the photo itself, and setting a source to cleared needs the owner's written permission (AP-25). An
// address is shown as text, never as a link: a source may be dead or hostile, and opening it is the person's decision.

const cell = { padding: '0.25rem 0.75rem 0.25rem 0', textAlign: 'left', verticalAlign: 'top' } as const
const wrap = { ...cell, wordBreak: 'break-all' } as const

function Section({ id, title, empty, head, children }: { id: string; title: string; empty: boolean; head: string[]; children: ReactNode }) {
  return (
    <section aria-labelledby={id} style={{ marginTop: 'calc(var(--base) * 2)' }}>
      <h2 id={id}>{title}</h2>
      {empty ? (
        <p>Nothing here.</p>
      ) : (
        <table style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" style={cell}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      )}
    </section>
  )
}

export function PhotoRightsView({ report }: { report: RightsReport }) {
  return (
    <>
      <Section
        id="rights-to-clear"
        title="Sources still at public_credited"
        empty={report.stillPublicCredited.length === 0}
        head={['Source', 'Brands', 'Photos', 'Credits']}
      >
        {report.stillPublicCredited.map((s) => (
          <tr key={s.source}>
            <td style={wrap}>{s.source}</td>
            <td style={cell}>{s.brands.join(', ')}</td>
            <td style={cell}>{s.images}</td>
            <td style={cell}>{s.credits.join(', ')}</td>
          </tr>
        ))}
      </Section>
      <Section id="rights-counts" title="Photos in each state" empty={false} head={['State', 'Photos']}>
        {report.states.map((s) => (
          <tr key={s.state}>
            <td style={cell}>{s.state}</td>
            <td style={cell}>{s.count}</td>
          </tr>
        ))}
        <tr>
          <td style={cell}>All photos</td>
          <td style={cell}>{report.total}</td>
        </tr>
      </Section>
      {report.states.map((s) => (
        <Section
          key={s.state}
          id={`rights-${s.state}`}
          title={`${s.state} (${s.count})`}
          empty={s.count === 0}
          head={['Brand', 'Source', 'Watch', 'Position', 'Photo address', 'Credit', 'Source link']}
        >
          {s.brands.flatMap((b) =>
            b.sources.flatMap((src) =>
              src.images.map((i) => (
                <tr key={i.id}>
                  <td style={cell}>{b.name}</td>
                  <td style={wrap}>{src.source}</td>
                  <td style={cell}>{i.watch}</td>
                  <td style={cell}>{i.position}</td>
                  <td style={wrap}>{i.url}</td>
                  <td style={cell}>{i.credit ?? ''}</td>
                  <td style={wrap}>{i.sourceUrl ?? ''}</td>
                </tr>
              )),
            ),
          )}
        </Section>
      ))}
    </>
  )
}

export async function PhotoRights({ initPageResult }: AdminViewServerProps) {
  const user = initPageResult.req.user
  const access = requireScreen(user, 'catalogue:read')
  return (
    <main style={{ padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth: '96rem' }}>
      <h1>Photo rights</h1>
      {access === 'allowed' && user ? (
        <>
          <p>
            Every photo, by its permission state, brand and source (the site its source link points to). Before public
            launch, each source in the first list needs written image-use permission from that source; only then are
            its photos set to cleared. Otherwise its photos are replaced with owned or licensed ones. Photos at
            not_cleared or removed_on_request are never shown on the site.
          </p>
          <PhotoRightsView report={await loadRightsReport(initPageResult.req.payload, user)} />
        </>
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

export default PhotoRights
