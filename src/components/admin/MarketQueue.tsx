import Link from 'next/link'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

import { can } from '@/access/roles'
import { requireScreen } from '@/access/require-screen'
import { loadQueueView, type QueueView } from '@/server/market/queue-view'

// B-5.3 (PRD ADM-5): the market-note queue at /admin/market-queue, registered in src/admin-screens-b.ts. Staff who may
// read the catalogue ('catalogue:read': owner, editor, sales) see it; the importer and a signed-out visitor do not.
// A note is corrected in its own edit form (/admin/collections/market-notes/<id>), where the note's checks run
// (src/hooks/check-evidence.ts); the link is offered only to a person who may change the catalogue (owner, editor).

const cell = { padding: '0.25rem 0.75rem 0.25rem 0', textAlign: 'left', verticalAlign: 'top' } as const

function Section({ title, empty, head, children }: { title: string; empty: boolean; head: string[]; children: ReactNode }) {
  const id = `market-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`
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

const DUE: Record<QueueView['due'][number]['due'], string> = { new: 'never looked up', market: 'market refresh (or no-data wait over)', retail: 'retail refresh' }
const OUTCOME: Record<string, string> = {
  blocked: 'stopped at a human check',
  mixed_variants: 'listings for different variants',
  single_listing_no_retail: 'one listing and no retail price',
  retail_without_source: 'retail price without its source link',
  retail_without_date: 'retail price without its date',
  no_reference: 'no reference to look up',
}
const usd = (n: number | null): string => (n === null ? '–' : `$${n.toLocaleString('en-US')}`)

export function MarketQueueView({ view, canCorrect }: { view: QueueView; canCorrect: boolean }) {
  return (
    <>
      {view.blockedToday ? (
        <p role="status">
          Today’s run stopped at {view.blockedToday.title}: {view.blockedToday.reason ?? 'no reason given'}. Nothing more is looked up
          today.
        </p>
      ) : null}
      <Section title="Due" empty={view.due.length === 0} head={['Watch', 'Brand', 'Why', 'Today’s run']}>
        {view.due.map((d) => (
          <tr key={d.watchId}>
            <td style={cell}>{d.title}</td>
            <td style={cell}>{d.brand}</td>
            <td style={cell}>{DUE[d.due]}</td>
            <td style={cell}>{d.inTodaysRun ? 'yes' : 'later'}</td>
          </tr>
        ))}
      </Section>
      <Section title="Failed" empty={view.failed.length === 0} head={['Watch', 'Brand', 'Day', 'What happened', 'Reason']}>
        {view.failed.map((f) => (
          <tr key={f.watchId}>
            <td style={cell}>{f.title}</td>
            <td style={cell}>{f.brand}</td>
            <td style={cell}>{f.date}</td>
            <td style={cell}>{OUTCOME[f.outcome] ?? f.outcome}</td>
            <td style={cell}>{f.reason ?? ''}</td>
          </tr>
        ))}
      </Section>
      <Section title="No data" empty={view.noData.length === 0} head={['Watch', 'Brand', 'Looked up again from']}>
        {view.noData.map((n) => (
          <tr key={n.watchId}>
            <td style={cell}>{n.title}</td>
            <td style={cell}>{n.brand}</td>
            <td style={cell}>{n.until}</td>
          </tr>
        ))}
      </Section>
      <Section title="Exhausted brands" empty={view.exhausted.length === 0} head={['Brand', 'Looked up again from']}>
        {view.exhausted.map((e) => (
          <tr key={e.brand}>
            <td style={cell}>{e.name}</td>
            <td style={cell}>{e.lookAgainOn}</td>
          </tr>
        ))}
      </Section>
      <Section title="Coverage by brand" empty={view.coverage.length === 0} head={['Brand', 'Live watches with a note']}>
        {view.coverage.map((c) => (
          <tr key={c.brand}>
            <td style={cell}>{c.name}</td>
            <td style={cell}>{`${c.withNote} of ${c.watches}`}</td>
          </tr>
        ))}
      </Section>
      <Section title="Recent notes" empty={view.recentNotes.length === 0} head={canCorrect ? ['Watch', 'Range', 'Day', 'Basis', ''] : ['Watch', 'Range', 'Day', 'Basis']}>
        {view.recentNotes.map((n) => (
          <tr key={n.id}>
            <td style={cell}>{n.title}</td>
            <td style={cell}>{n.lowUsd === n.highUsd ? usd(n.lowUsd) : `${usd(n.lowUsd)} to ${usd(n.highUsd)}`}</td>
            <td style={cell}>{n.date}</td>
            <td style={cell}>{n.basis.replace(/_/g, ' ')}</td>
            {canCorrect ? (
              <td style={cell}>
                <Link href={`/admin/collections/market-notes/${n.id}`} aria-label={`Correct the note for ${n.title}`}>
                  Correct
                </Link>
              </td>
            ) : null}
          </tr>
        ))}
      </Section>
      <Section title="Cannot be looked up" empty={view.cannotLookUp.length === 0} head={['Watch', 'Brand', 'Missing']}>
        {view.cannotLookUp.map((c) => (
          <tr key={c.watchId}>
            <td style={cell}>{c.title}</td>
            <td style={cell}>{c.brand}</td>
            <td style={cell}>{c.missing}</td>
          </tr>
        ))}
      </Section>
    </>
  )
}

export async function MarketQueue({ initPageResult }: AdminViewServerProps) {
  const user = initPageResult.req.user
  const access = requireScreen(user, 'catalogue:read')
  return (
    <main style={{ padding: 'calc(var(--base) * 2) var(--gutter-h, calc(var(--base) * 2))', maxWidth: '72rem' }}>
      <h1>Market-note queue</h1>
      {access === 'allowed' && user ? (
        <>
          <p>
            What the daily market job will look up (most enquired-about first; “yes” marks what is left of today’s 40), what
            failed, what found no data, which brands are resting after two empty runs, how many live watches have a note,
            and the live watches it can never look up. Notes of the last 30 days can be opened and corrected.
          </p>
          <MarketQueueView
            view={await loadQueueView(initPageResult.req.payload, user, new Date().toISOString().slice(0, 10))}
            canCorrect={can(user.role, 'catalogue:write')}
          />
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

export default MarketQueue
