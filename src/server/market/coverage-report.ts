// B-5.5 (P5-15, check G5.2): the weekly coverage report of the daily market lookup (B-5.2), sent to the owner by email
// through the email service of B-2.4. For the seven days that end the day before the report day it gives, per brand:
// the notes written, the lookups made, the blocked runs, the lookups that found no data, and how many active watches
// have a note; then the totals and the brands that are exhausted (the rule of B-5.2: two empty runs in a row, then
// skipped for seven days).
//
//  - It is a dry run unless started with --send: it prints the report and sends nothing.
//  - --send also needs its own switch and recipient (ZI_COVERAGE_REPORT=email, ZI_COVERAGE_REPORT_TO, the owner's
//    answer under AP-20) and the email service (RESEND_API_KEY, ZI_EMAIL_FROM_ADDRESS). When the switch is on but one of
//    those is missing or wrong, even a dry run refuses, so a setup fault shows before the first real week. Every refusal
//    (and a wrong argument) comes before the database is opened.
//  - It only reads: the lookup log, the active watches and the market notes. It never writes.
//  - A send the email service does not confirm fails the run (exit 1), so the schedule shows it. The log never names
//    the recipient.
//  - Its schedule is its row in ops/schedules.md (B-3.3); it is not scheduled anywhere until then.
//
// Run: pnpm exec tsx src/server/market/coverage-report.ts [--send] [--week-ending YYYY-MM-DD]
import { pathToFileURL } from 'node:url'

import type { Payload } from 'payload'

import { readEmailSettings } from '@/lib/email'

import { addDays, brandStates, dayOf, LOOKUP_HISTORY_DAYS, type LookupRow } from './schedule'
import { payloadMarketStore } from './store'

type Env = Record<string, string | undefined>

export type CoverageWeek = { from: string; to: string }
export type BrandCoverage = {
  brand: string
  notes: number
  lookups: number
  blocked: number
  noData: number
  activeWatches: number
  watchesWithNote: number
}
export type CoverageTotals = Omit<BrandCoverage, 'brand'>
export type CoverageReport = {
  week: CoverageWeek
  brands: BrandCoverage[]
  totals: CoverageTotals
  exhausted: { brand: string; lookAgainOn: string }[]
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A day written YYYY-MM-DD that exists (2027-02-30 does not: the calendar would roll it over to 2 March). */
function isCalendarDay(value: string | undefined): value is string {
  if (value === undefined || !CALENDAR_DAY.test(value)) return false
  try {
    return addDays(value, 0) === value
  } catch {
    return false
  }
}

/** The seven days that end the day before `reportDay`. */
export function weekEnding(reportDay: string): CoverageWeek {
  if (!isCalendarDay(reportDay)) throw new RangeError(`not a calendar day: "${reportDay}"`)
  const to = addDays(reportDay, -1)
  return { from: addDays(to, -6), to }
}

const zero = (): CoverageTotals => ({ notes: 0, lookups: 0, blocked: 0, noData: 0, activeWatches: 0, watchesWithNote: 0 })

/** Pure: the report from the lookup log, the active watches and the watches that have a note. No database, no clock. */
export function buildCoverageReport(input: {
  week: CoverageWeek
  past: readonly LookupRow[]
  watches: readonly { id: number; brandHandle: string }[]
  watchesWithNote: ReadonlySet<number>
}): CoverageReport {
  const { week, past, watches, watchesWithNote } = input
  const byBrand = new Map<string, CoverageTotals>()
  const of = (brand: string) => {
    let entry = byBrand.get(brand)
    if (!entry) byBrand.set(brand, (entry = zero()))
    return entry
  }
  for (const w of watches) {
    const entry = of(w.brandHandle)
    entry.activeWatches += 1
    if (watchesWithNote.has(w.id)) entry.watchesWithNote += 1
  }
  for (const row of past) {
    if (row.date < week.from || row.date > week.to) continue
    const entry = of(row.brandHandle)
    if (row.outcome === 'blocked') {
      entry.blocked += 1
      continue
    }
    entry.lookups += 1
    if (row.noteWritten) entry.notes += 1
    if (row.outcome === 'no_data') entry.noData += 1
  }
  const brands = [...byBrand].map(([brand, counts]) => ({ brand, ...counts })).sort((a, b) => (a.brand < b.brand ? -1 : a.brand > b.brand ? 1 : 0))
  const totals = zero()
  for (const b of brands) for (const key of Object.keys(totals) as (keyof CoverageTotals)[]) totals[key] += b[key]

  // The exhausted rule as it stands at the end of the week: nothing after the week counts.
  const reportDay = addDays(week.to, 1)
  const exhausted = [...brandStates(past.filter((row) => row.date <= week.to))]
    .filter(([, state]) => state.lookAgainOn !== null && state.lookAgainOn > reportDay)
    .map(([brand, state]) => ({ brand, lookAgainOn: state.lookAgainOn as string }))
    .sort((a, b) => (a.brand < b.brand ? -1 : a.brand > b.brand ? 1 : 0))
  return { week, brands, totals, exhausted }
}

/** A brand handle on one line: a line break or tab in it cannot start a line of its own in the email. */
const oneLine = (text: string) => text.replace(/[\r\n\t\u2028\u2029]+/g, ' ')

const percent = (part: number, whole: number) => (whole === 0 ? '' : ` (${Math.round((part / whole) * 100)}%)`)

/** The email: a one-line subject and a plain-text body. Brand handles and counts only; no person's details. */
export function coverageEmail(report: CoverageReport): { subject: string; text: string } {
  const { week, totals } = report
  const lines = [
    `Weekly coverage report of the market lookup, ${week.from} to ${week.to}.`,
    '',
    `Notes written: ${totals.notes}`,
    `Lookups made: ${totals.lookups}`,
    `Blocked runs: ${totals.blocked}`,
    `No data: ${totals.noData}`,
    `Watches with a note: ${totals.watchesWithNote} of ${totals.activeWatches} active${percent(totals.watchesWithNote, totals.activeWatches)}`,
    '',
    'Per brand:',
    ...(report.brands.length === 0
      ? ['  none']
      : report.brands.map(
          (b) =>
            `  ${oneLine(b.brand)}: notes ${b.notes}, lookups ${b.lookups}, blocked ${b.blocked}, no data ${b.noData}, with a note ${b.watchesWithNote} of ${b.activeWatches}`,
        )),
    '',
    report.exhausted.length === 0
      ? 'Exhausted brands: none'
      : `Exhausted brands on ${addDays(week.to, 1)} (skipped by the daily lookup, rule of B-5.2):`,
    ...report.exhausted.map((e) => `  ${oneLine(e.brand)}: looked up again on ${e.lookAgainOn}`),
  ]
  return { subject: `[Zeus Independent] Weekly coverage report, ${week.from} to ${week.to}`, text: lines.join('\n') }
}

export type CoverageSettings = { on: false } | { on: true; to: string }

/** The job's switch and recipient. Off unless ZI_COVERAGE_REPORT is the word email. */
export function readCoverageSettings(env: Env): CoverageSettings {
  if (env.ZI_COVERAGE_REPORT !== 'email') return { on: false }
  const to = (env.ZI_COVERAGE_REPORT_TO ?? '').trim()
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to)) {
    throw new Error('ZI_COVERAGE_REPORT is email, so ZI_COVERAGE_REPORT_TO must be the one address the report goes to.')
  }
  // Without the email service, Payload's console stand-in would "send" the report to nowhere.
  if (readEmailSettings(env) === null) {
    throw new Error('ZI_COVERAGE_REPORT is email, so the email service must be set up too: RESEND_API_KEY and ZI_EMAIL_FROM_ADDRESS (B-2.4).')
  }
  return { on: true, to }
}

/** What the job reads. */
export type CoverageStore = {
  pastLookups(sinceDay: string): Promise<LookupRow[]>
  activeWatches(): Promise<{ id: number; brandHandle: string }[]>
  watchesWithNote(): Promise<Set<number>>
}
export type CoverageSender = Pick<Payload, 'sendEmail'>

// Addresses are hidden before the text is cut, so a cut can never leave part of one.
const reason = (error: unknown) =>
  (error instanceof Error ? error.message : 'unknown error').replace(/[^\s<>"']+@[^\s<>"']+/g, '<address>').slice(0, 300)

export async function runCoverageReport(input: {
  argv: string[]
  env: Env
  /** Opens the database and the mailer; called only once every check has passed. */
  connect: () => Promise<{ store: CoverageStore; sender: CoverageSender }>
  /** The report day, YYYY-MM-DD (UTC): the report covers the seven days before it. */
  today: string
  log: (line: string) => void
}): Promise<number> {
  const { argv, env, connect, log } = input
  let send = false
  let reportDay = input.today
  for (let n = 0; n < argv.length; n += 1) {
    const arg = argv[n]
    if (arg === '--send') send = true
    else if (arg === '--week-ending' && isCalendarDay(argv[n + 1])) reportDay = addDays(argv[++n]!, 1)
    else {
      log('usage: coverage-report.ts [--send] [--week-ending YYYY-MM-DD]')
      return 1
    }
  }

  let settings: CoverageSettings
  try {
    settings = readCoverageSettings(env)
  } catch (error) {
    log(`Refused: ${reason(error)}`)
    return 1
  }
  if (send && !settings.on) {
    log('Refused: the weekly coverage report is switched off (ZI_COVERAGE_REPORT is not email); nothing was read or sent.')
    return 1
  }

  let report: CoverageReport
  let sender: CoverageSender
  try {
    const opened = await connect()
    const store = opened.store
    sender = opened.sender
    const week = weekEnding(reportDay)
    const [past, watches, withNote] = await Promise.all([
      store.pastLookups(addDays(reportDay, -LOOKUP_HISTORY_DAYS)),
      store.activeWatches(),
      store.watchesWithNote(),
    ])
    report = buildCoverageReport({ week, past, watches, watchesWithNote: withNote })
  } catch (error) {
    log(`Stopped: ${reason(error)}`)
    return 1
  }
  const email = coverageEmail(report)
  if (!send || !settings.on) {
    log(`Dry run: nothing sent. The report would be:\n\n${email.subject}\n\n${email.text}`)
    return 0
  }
  try {
    const result = (await sender.sendEmail({ to: settings.to, subject: email.subject, text: email.text })) as { id?: unknown } | undefined | null
    if (!result || typeof result.id !== 'string' || result.id === '') {
      log('Stopped: the email service did not confirm the coverage report email (not confirmed); see the email log.')
      return 1
    }
  } catch (error) {
    log(`Stopped: the coverage report email was not sent: ${reason(error)}`)
    return 1
  }
  log(`Sent: the weekly coverage report for ${report.week.from} to ${report.week.to}.`)
  return 0
}

const idOf = (value: unknown): number | null =>
  typeof value === 'number' ? value : typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'number' ? (value as { id: number }).id : null

/** The job's reads, through Payload, for the server-side job: the market job's own reads (B-5.2) and the notes. */
export function payloadCoverageStore(payload: Parameters<typeof payloadMarketStore>[0]): CoverageStore {
  const market = payloadMarketStore(payload)
  return {
    pastLookups: (sinceDay) => market.pastLookups(sinceDay),
    activeWatches: async () => (await market.activeWatches()).map((w) => ({ id: w.id, brandHandle: w.brandHandle })),
    async watchesWithNote() {
      const notes = await payload.find({ collection: 'market-notes', pagination: false, depth: 0, overrideAccess: true, select: { watch: true } })
      const ids = new Set<number>()
      for (const note of notes.docs) {
        const id = idOf(note.watch)
        if (id !== null) ids.add(id)
      }
      return ids
    },
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  ;(async () => {
    await import('dotenv/config')
    const code = await runCoverageReport({
      argv: process.argv.slice(2),
      env: process.env,
      connect: async () => {
        const [{ getPayload }, { default: config }] = await Promise.all([import('payload'), import('../../payload.config')])
        const payload = await getPayload({ config })
        return { store: payloadCoverageStore(payload), sender: payload }
      },
      today: dayOf(new Date().toISOString())!,
      log: (line) => console.log(line),
    })
    process.exit(code)
  })().catch((error: unknown) => {
    console.log(`Stopped: ${reason(error)}`)
    process.exit(1)
  })
}
