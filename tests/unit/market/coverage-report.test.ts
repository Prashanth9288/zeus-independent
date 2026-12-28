// B-5.5 (P5-15, check G5.2): the weekly coverage report of the market lookup. A sample week of made-up lookup rows
// gives known counts per brand (notes, lookups, blocked, no data), the exhausted brands (the rule of B-5.2) and the
// share of active watches with a note. The job is a dry run unless started with --send, and --send also needs its
// switch, its recipient and the email service (B-2.4); a send the service does not confirm fails the run.
import { describe, expect, it, vi } from 'vitest'

import {
  buildCoverageReport,
  coverageEmail,
  readCoverageSettings,
  runCoverageReport,
  weekEnding,
  type CoverageSender,
  type CoverageStore,
} from '@/server/market/coverage-report'
import type { LookupOutcomeOrBlocked, LookupRow } from '@/server/market'

let nextId = 1
function row(date: string, brandHandle: string, outcome: LookupOutcomeOrBlocked, over: Partial<LookupRow> = {}): LookupRow {
  return {
    date,
    watchId: nextId++,
    brandHandle,
    reference: 'REF-1',
    modelKey: null,
    scope: 'reference',
    outcome,
    listingsFound: 0,
    listingsMatched: 0,
    listingsUsed: 0,
    dropped: [],
    nextLookupOn: null,
    noteWritten: outcome === 'range' || outcome === 'retail_only',
    reason: outcome === 'blocked' ? 'a human check' : null,
    ...over,
  }
}

// The week of Monday 1 to Sunday 7 March 2027, reported on Monday 8 March.
const WEEK = { from: '2027-03-01', to: '2027-03-07' }
const SAMPLE: LookupRow[] = [
  // Before the week: counted only for the exhausted rule.
  row('2027-02-20', 'sample-atelier', 'range'),
  // sample-atelier: 3 lookups, 2 notes, 1 no data.
  row('2027-03-01', 'sample-atelier', 'range'),
  row('2027-03-02', 'sample-atelier', 'retail_only'),
  row('2027-03-03', 'sample-atelier', 'no_data'),
  // quiet-works: two empty runs in a row (5 and 6 March): exhausted until 14 March.
  row('2027-03-05', 'quiet-works', 'no_data'),
  row('2027-03-06', 'quiet-works', 'mixed_variants'),
  // blocked-house: one blocked run (not a lookup), one lookup with no data.
  row('2027-03-04', 'blocked-house', 'blocked'),
  row('2027-03-07', 'blocked-house', 'no_data'),
  // The day after the week: left out.
  row('2027-03-08', 'sample-atelier', 'range'),
]
const WATCHES = [
  { id: 1, brandHandle: 'sample-atelier' },
  { id: 2, brandHandle: 'sample-atelier' },
  { id: 3, brandHandle: 'sample-atelier' },
  { id: 4, brandHandle: 'sample-atelier' },
  { id: 5, brandHandle: 'quiet-works' },
  { id: 6, brandHandle: 'blocked-house' },
  { id: 7, brandHandle: 'never-looked' },
]
const WITH_NOTE = new Set([1, 2, 6])

describe('buildCoverageReport', () => {
  const report = buildCoverageReport({ week: WEEK, past: SAMPLE, watches: WATCHES, watchesWithNote: WITH_NOTE })
  const brand = (handle: string) => report.brands.find((b) => b.brand === handle)

  it('counts each brand inside the week only', () => {
    expect(brand('sample-atelier')).toEqual({ brand: 'sample-atelier', notes: 2, lookups: 3, blocked: 0, noData: 1, activeWatches: 4, watchesWithNote: 2 })
    expect(brand('quiet-works')).toEqual({ brand: 'quiet-works', notes: 0, lookups: 2, blocked: 0, noData: 1, activeWatches: 1, watchesWithNote: 0 })
    expect(brand('blocked-house')).toEqual({ brand: 'blocked-house', notes: 0, lookups: 1, blocked: 1, noData: 1, activeWatches: 1, watchesWithNote: 1 })
  })

  it('lists a brand with active watches and no lookup this week, with zeros', () => {
    expect(brand('never-looked')).toEqual({ brand: 'never-looked', notes: 0, lookups: 0, blocked: 0, noData: 0, activeWatches: 1, watchesWithNote: 0 })
  })

  it('adds up the totals', () => {
    expect(report.totals).toEqual({ notes: 2, lookups: 6, blocked: 1, noData: 3, activeWatches: 7, watchesWithNote: 3 })
  })

  it('names the exhausted brands with the day they are looked up again (rule of B-5.2)', () => {
    expect(report.exhausted).toEqual([{ brand: 'quiet-works', lookAgainOn: '2027-03-14' }])
  })

  it('sorts the brands by name, so two runs on the same data give the same email', () => {
    expect(report.brands.map((b) => b.brand)).toEqual(['blocked-house', 'never-looked', 'quiet-works', 'sample-atelier'])
  })

  it('a brand whose runs this week were all blocked: no lookups, never exhausted', () => {
    const only = buildCoverageReport({
      week: WEEK,
      past: [row('2027-03-02', 'stopped-house', 'blocked'), row('2027-03-03', 'stopped-house', 'blocked')],
      watches: [],
      watchesWithNote: new Set(),
    })
    expect(only.brands).toEqual([{ brand: 'stopped-house', notes: 0, lookups: 0, blocked: 2, noData: 0, activeWatches: 0, watchesWithNote: 0 }])
    expect(only.exhausted).toEqual([])
  })

  it('a lookup of a watch that is no longer active still counts for its brand', () => {
    const gone = buildCoverageReport({ week: WEEK, past: [row('2027-03-02', 'sample-atelier', 'range', { watchId: 999 })], watches: [], watchesWithNote: new Set() })
    expect(gone.brands).toEqual([{ brand: 'sample-atelier', notes: 1, lookups: 1, blocked: 0, noData: 0, activeWatches: 0, watchesWithNote: 0 }])
  })

  it('an empty week is still a report, with zeros', () => {
    const empty = buildCoverageReport({ week: WEEK, past: [], watches: [], watchesWithNote: new Set() })
    expect(empty.brands).toEqual([])
    expect(empty.totals).toEqual({ notes: 0, lookups: 0, blocked: 0, noData: 0, activeWatches: 0, watchesWithNote: 0 })
    expect(empty.exhausted).toEqual([])
  })
})

describe('weekEnding', () => {
  it('is the seven days that end the day before the report day', () => {
    expect(weekEnding('2027-03-08')).toEqual(WEEK)
  })
  it('refuses a day that is not a calendar day', () => {
    expect(() => weekEnding('8 March')).toThrow()
  })
  it('refuses a day that does not exist, instead of rolling it over', () => {
    expect(() => weekEnding('2027-02-30')).toThrow()
    expect(() => weekEnding('2027-13-01')).toThrow()
  })
})

describe('coverageEmail', () => {
  const report = buildCoverageReport({ week: WEEK, past: SAMPLE, watches: WATCHES, watchesWithNote: WITH_NOTE })
  const email = coverageEmail(report)

  it('has a one-line subject with the week', () => {
    expect(email.subject).toBe('[Zeus Independent] Weekly coverage report, 2027-03-01 to 2027-03-07')
    expect(email.subject).not.toMatch(/[\r\n]/)
  })

  it('shows the totals, one line per brand and the exhausted brands', () => {
    expect(email.text).toContain('Notes written: 2')
    expect(email.text).toContain('Lookups made: 6')
    expect(email.text).toContain('Blocked runs: 1')
    expect(email.text).toContain('No data: 3')
    expect(email.text).toContain('Watches with a note: 3 of 7 active (43%)')
    expect(email.text).toMatch(/sample-atelier: notes 2, lookups 3, blocked 0, no data 1, with a note 2 of 4/)
    expect(email.text).toMatch(/quiet-works: looked up again on 2027-03-14/)
    expect(email.text).toContain('Exhausted brands on 2027-03-08')
  })

  it('a brand handle with a line break cannot add a line of its own', () => {
    const odd = coverageEmail(buildCoverageReport({ week: WEEK, past: [row('2027-03-02', 'odd\nBlocked runs: 0', 'range')], watches: [], watchesWithNote: new Set() }))
    expect(odd.text.split('\n').filter((line) => line.startsWith('Blocked runs:'))).toEqual(['Blocked runs: 0'])
    expect(odd.text).toContain('  odd Blocked runs: 0: notes 1')
  })

  it('says so when no brand is exhausted', () => {
    const none = coverageEmail(buildCoverageReport({ week: WEEK, past: [], watches: [], watchesWithNote: new Set() }))
    expect(none.text).toContain('Exhausted brands: none')
    expect(none.text).toContain('Watches with a note: 0 of 0 active')
  })
})

describe('readCoverageSettings', () => {
  const email = { RESEND_API_KEY: 'made-up-key-for-tests', ZI_EMAIL_FROM_ADDRESS: 'reports@example.test' }

  it('is off unless the switch says email', () => {
    expect(readCoverageSettings({})).toEqual({ on: false })
    expect(readCoverageSettings({ ZI_COVERAGE_REPORT: 'yes', ZI_COVERAGE_REPORT_TO: 'owner@example.test', ...email })).toEqual({ on: false })
  })

  it('switched on, needs one valid recipient address', () => {
    expect(() => readCoverageSettings({ ZI_COVERAGE_REPORT: 'email', ...email })).toThrow(/ZI_COVERAGE_REPORT_TO/)
    expect(() => readCoverageSettings({ ZI_COVERAGE_REPORT: 'email', ZI_COVERAGE_REPORT_TO: 'a@example.test, b@example.test', ...email })).toThrow(/ZI_COVERAGE_REPORT_TO/)
  })

  it('switched on, needs the email service too', () => {
    expect(() => readCoverageSettings({ ZI_COVERAGE_REPORT: 'email', ZI_COVERAGE_REPORT_TO: 'owner@example.test' })).toThrow(/RESEND_API_KEY/)
  })

  it('switched on with everything set', () => {
    expect(readCoverageSettings({ ZI_COVERAGE_REPORT: 'email', ZI_COVERAGE_REPORT_TO: ' owner@example.test ', ...email })).toEqual({ on: true, to: 'owner@example.test' })
  })
})

describe('runCoverageReport', () => {
  const on = { ZI_COVERAGE_REPORT: 'email', ZI_COVERAGE_REPORT_TO: 'owner@example.test', RESEND_API_KEY: 'made-up-key-for-tests', ZI_EMAIL_FROM_ADDRESS: 'reports@example.test' }
  const today = '2027-03-08'

  // A fresh stand-in database and mailer for every test; connect() is how the job opens them.
  function setup(sendEmail: CoverageSender['sendEmail'] = vi.fn(async () => ({ id: 'made-up-message-id' })) as never) {
    const store = {
      pastLookups: vi.fn(async () => SAMPLE),
      activeWatches: vi.fn(async () => WATCHES),
      watchesWithNote: vi.fn(async () => WITH_NOTE),
    } satisfies CoverageStore
    const connect = vi.fn(async () => ({ store, sender: { sendEmail } }))
    const lines: string[] = []
    const run = (argv: string[], env: Record<string, string>, day = today) => runCoverageReport({ argv, env, connect, today: day, log: (line) => lines.push(line) })
    return { store, connect, sendEmail, lines, run, out: () => lines.join('\n') }
  }

  it('a dry run (the default) prints the report and sends nothing, even when switched on', async () => {
    const t = setup()
    expect(await t.run([], on)).toBe(0)
    expect(t.sendEmail).not.toHaveBeenCalled()
    expect(t.out()).toContain('Dry run: nothing sent')
    expect(t.out()).toContain('Lookups made: 6')
  })

  it('reads the lookup log far enough back for the exhausted rule', async () => {
    const t = setup()
    await t.run([], {})
    expect(t.store.pastLookups).toHaveBeenCalledTimes(1)
    expect(t.store.pastLookups).toHaveBeenLastCalledWith('2027-01-07') // 60 days before the report day (LOOKUP_HISTORY_DAYS)
  })

  it('--send while switched off: refused, the database not even opened', async () => {
    const t = setup()
    expect(await t.run(['--send'], {})).toBe(1)
    expect(t.connect).not.toHaveBeenCalled()
    expect(t.sendEmail).not.toHaveBeenCalled()
    expect(t.out()).toMatch(/switched off/)
  })

  it('a setup fault refuses, with or without --send, before the database is opened', async () => {
    for (const argv of [['--send'], []]) {
      const t = setup()
      expect(await t.run(argv, { ZI_COVERAGE_REPORT: 'email' })).toBe(1)
      expect(t.connect).not.toHaveBeenCalled()
      expect(t.out()).toMatch(/ZI_COVERAGE_REPORT_TO/)
    }
  })

  it('--send switched on: one email to the recipient, with the counts', async () => {
    const t = setup()
    expect(await t.run(['--send'], on)).toBe(0)
    expect(t.sendEmail).toHaveBeenCalledTimes(1)
    const message = ((t.sendEmail as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [{ to: string; subject: string; text: string }])[0]
    expect(message.to).toBe('owner@example.test')
    expect(message.subject).toContain('2027-03-01 to 2027-03-07')
    expect(message.text).toContain('Notes written: 2')
    expect(t.out()).not.toContain('owner@example.test')
  })

  it('--send that the email service does not confirm fails the run, and the log never names the recipient', async () => {
    const t = setup(vi.fn(async () => ({ id: '' })) as never)
    expect(await t.run(['--send'], on)).toBe(1)
    expect(t.out()).toMatch(/not confirmed/)
    expect(t.out()).not.toContain('owner@example.test')
  })

  it('a send that throws fails the run; an address in the reason is hidden even past 300 characters', async () => {
    const t = setup(vi.fn(async () => { throw new Error(`${'x'.repeat(290)} owner@example.test refused`) }) as never)
    expect(await t.run(['--send'], on)).toBe(1)
    expect(t.out()).toMatch(/not sent/)
    expect(t.out()).not.toMatch(/owner@|@example\.test/)
  })

  it('a database error fails the run with its reason', async () => {
    const t = setup()
    t.store.pastLookups.mockImplementation(async () => { throw new Error('connection refused') })
    expect(await t.run([], {})).toBe(1)
    expect(t.out()).toMatch(/Stopped: connection refused/)
  })

  it('a database that cannot be opened fails the run with one Stopped line', async () => {
    const t = setup()
    t.connect.mockImplementation(async () => { throw new Error('cannot connect') })
    expect(await t.run([], {})).toBe(1)
    expect(t.out()).toBe('Stopped: cannot connect')
  })

  it('refuses an unknown argument, a missing or impossible --week-ending, before the database is opened', async () => {
    for (const argv of [['--apply'], ['--week-ending'], ['--week-ending', '2027-02-30'], ['--week-ending', '2027-13-01'], ['--week-ending', '7 March']]) {
      const t = setup()
      expect(await t.run(argv, {}), argv.join(' ')).toBe(1)
      expect(t.connect, argv.join(' ')).not.toHaveBeenCalled()
      expect(t.out(), argv.join(' ')).toMatch(/^usage: /)
    }
  })

  it('--week-ending reports the week that ends on that day', async () => {
    const t = setup()
    expect(await t.run(['--week-ending', '2027-03-07'], {}, '2027-04-01')).toBe(0)
    expect(t.out()).toContain('2027-03-01 to 2027-03-07')
    expect(t.store.pastLookups).toHaveBeenLastCalledWith('2027-01-07')
  })
})
