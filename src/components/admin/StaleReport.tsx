import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

import { requireScreen } from '@/access/require-screen'
import { loadStaleReport, type StaleReport as Report } from '@/server/monitoring/stale-report'

// B-5.4 (PRD ADM-8): the stale-data report at /admin/stale-data, registered in src/admin-screens-b.ts. Staff who may
// read the catalogue ('catalogue:read': owner, editor, sales) see it; the importer and a signed-out visitor do not.
// The tables are read as the signed-in person (loadStaleReport). An address is shown as text, never as a link: a
// source may be dead or hostile, and opening it is a decision for the person, not a click.

const cell = { padding: '0.25rem 0.75rem 0.25rem 0', textAlign: 'left', verticalAlign: 'top' } as const

function Section({ title, empty, head, children }: { title: string; empty: boolean; head: string[]; children: ReactNode }) {
  const id = `stale-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`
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

const checkedAt = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`

export function StaleReportView({ report }: { report: Report }) {
  return (
    <>
      <Section title="Notes past their refresh date" empty={report.notes.length === 0} head={['Watch', 'Note', 'Due']}>
        {report.notes.map((n) => (
          <tr key={`${n.watch}-${n.kind}`}>
            <td style={cell}>{n.title}</td>
            <td style={cell}>{n.kind}</td>
            <td style={cell}>{n.due}</td>
          </tr>
        ))}
      </Section>
      <Section title="Broken or blocked links" empty={report.links.length === 0} head={['Kind', 'Address', 'State', 'Why', 'Checked']}>
        {report.links.map((l) => (
          <tr key={l.url}>
            <td style={cell}>{l.kind}</td>
            <td style={{ ...cell, wordBreak: 'break-all' }}>{l.url}</td>
            <td style={cell}>{l.state}</td>
            <td style={cell}>{l.reason || (l.status === null ? 'no answer' : `HTTP ${l.status}`)}</td>
            <td style={cell}>{checkedAt(l.lastChecked)}</td>
          </tr>
        ))}
      </Section>
      <Section title="Brands with no anchor data" empty={report.brandsWithoutAnchor.length === 0} head={['Brand', 'Watches']}>
        {report.brandsWithoutAnchor.map((b) => (
          <tr key={b.id}>
            <td style={cell}>{b.name}</td>
            <td style={cell}>{b.watches}</td>
          </tr>
        ))}
      </Section>
    </>
  )
}

export async function StaleReport({ initPageResult }: AdminViewServerProps) {
  const user = initPageResult.req.user
  const access = requireScreen(user, 'catalogue:read')
  return (
    <main style={{ padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth: '72rem' }}>
      <h1>Stale data</h1>
      {access === 'allowed' && user ? (
        <>
          <p>
            Notes due for a refresh, links the daily link check found broken or blocked, and brands with no dated retail
            price. A blocked link was refused by its site (robots.txt, a refusal or a human check) and is not asked again
            the same day.
          </p>
          <StaleReportView report={await loadStaleReport(initPageResult.req.payload, user, new Date().toISOString().slice(0, 10))} />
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

export default StaleReport
