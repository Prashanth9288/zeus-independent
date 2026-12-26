// B-6.6 (PUB-15): the daily check that tells a confirmed contact once when its watch's market note changes. A note
// "changes" when the newest note of the watch has a range other than the one the contact was last told about (or
// confirmed against): the market job adds a new note row at every lookup, often with the same range, and an editor
// may correct a note by hand (B-5.3); both are caught the same way, and the same change is never sent twice.
//
//  - Only confirmed contacts, only live watches; a watch with no note sends nothing.
//  - It is a dry run unless --apply is given, sends at most a fixed number per run (the next run goes on) and stops at
//    the first email that is not sent (that contact is tried again next run).
//  - It logs counts only: never an address.
//  - It is switched on with save-and-alert itself (ZI_SAVE_ALERTS=on, AP-40). Its schedule is its row in
//    ops/schedules.md (B-3.3), after the daily market job.
//
// Run: pnpm exec tsx src/server/alerts/sweep.ts [--apply]
import { pathToFileURL } from 'node:url'

import { readPublicBase } from '@/lib/seo/site'

import { alertEmail } from './emails'
import { alertLinks, alertToken } from './tokens'
import type { AlertStore, Mailer, NoteRange } from './types'

export const DEFAULT_SWEEP_MAX = 200
export const SWEEP_HARD_MAX = 1_000
/** How many confirmed contacts one run reads at most. */
export const SWEEP_READ_MAX = 10_000

/** A different range, or a first one, is a change; the same range, or no note at all, is not. */
export function rangeChanged(contact: { lastLowUsd: number | null; lastHighUsd: number | null }, range: NoteRange | null): boolean {
  if (range === null || (range.lowUsd === null && range.highUsd === null)) return false
  return range.lowUsd !== contact.lastLowUsd || range.highUsd !== contact.lastHighUsd
}

export type SweepReport = {
  mode: 'dry-run' | 'apply'
  contacts: number
  watches: number
  due: number
  sent: number
  failed: number
  skippedNotLive: number
  reachedMax: boolean
  stopped: boolean
}

export async function runAlertSweep({
  store,
  send,
  base,
  secret,
  apply,
  maxPerRun = DEFAULT_SWEEP_MAX,
  now = () => new Date(),
  log = console.log,
}: {
  store: Pick<AlertStore, 'confirmedContacts' | 'newestRanges' | 'watches' | 'markAlerted'>
  send: Mailer
  base: string
  secret: string
  apply: boolean
  maxPerRun?: number
  now?: () => Date
  log?: (line: string) => void
}): Promise<SweepReport> {
  if (secret === '') throw new Error('PAYLOAD_SECRET is needed to make the unsubscribe links.')
  if (!Number.isInteger(maxPerRun) || maxPerRun < 1 || maxPerRun > SWEEP_HARD_MAX)
    throw new Error(`The maximum per run must be a whole number from 1 to ${SWEEP_HARD_MAX}.`)

  const contacts = await store.confirmedContacts(SWEEP_READ_MAX)
  const watchIds = [...new Set(contacts.map((c) => c.watchId))]
  const [watches, ranges] = await Promise.all([store.watches(watchIds), store.newestRanges(watchIds)])
  const report: SweepReport = {
    mode: apply ? 'apply' : 'dry-run',
    contacts: contacts.length,
    watches: watchIds.length,
    due: 0,
    sent: 0,
    failed: 0,
    skippedNotLive: 0,
    reachedMax: false,
    stopped: false,
  }

  for (const contact of contacts) {
    if (contact.confirmedAt === null) continue
    const range = ranges.get(contact.watchId) ?? null
    if (range === null || !rangeChanged(contact, range)) continue
    const watch = watches.get(contact.watchId)
    if (!watch || !watch.live) {
      report.skippedNotLive++
      continue
    }
    report.due++
    if (!apply) continue
    if (report.sent >= maxPerRun) {
      report.reachedMax = true
      continue
    }
    const message = alertEmail({
      to: contact.email,
      watchName: watch.name,
      watchUrl: `${base}${watch.path}`,
      unsubscribeUrl: alertLinks(base, alertToken(secret, contact.tokenNonce)).unsubscribe,
    })
    let ok = false
    try {
      ok = await send(message)
    } catch {
      ok = false
    }
    if (!ok) {
      report.failed++
      report.stopped = true
      break
    }
    try {
      await store.markAlerted(contact.id, range, now().toISOString())
    } catch {
      // Sent but not recorded: this contact may get the same alert once more. Stop before it happens to others.
      report.failed++
      report.stopped = true
      break
    }
    report.sent++
  }

  const head = apply ? 'Market-note alerts (apply)' : 'Market-note alerts (dry run: nothing was sent)'
  log(
    `${head}: confirmed contacts ${report.contacts}, watches ${report.watches}; due ${report.due}, sent ${report.sent}, ` +
      `failed ${report.failed}; skipped: watch not live ${report.skippedNotLive}.`,
  )
  if (report.stopped) log('The run stopped at the first email that was not sent; nothing after it was tried.')
  if (report.reachedMax) log(`This run reached its maximum of ${maxPerRun}; the next run continues.`)
  return report
}

export type SweepSettings = { on: true; maxPerRun: number; secret: string; base: string } | { on: false; reason: string }

export function readAlertSweepSettings(env: Record<string, string | undefined> = process.env): SweepSettings {
  if ((env.ZI_SAVE_ALERTS ?? '').trim() !== 'on') return { on: false, reason: 'save-and-alert is switched off (ZI_SAVE_ALERTS)' }
  const secret = env.PAYLOAD_SECRET ?? ''
  if (secret === '') return { on: false, reason: 'PAYLOAD_SECRET is not set, so no unsubscribe link can be made' }
  const raw = (env.ZI_ALERT_SWEEP_MAX ?? '').trim()
  const maxPerRun = raw === '' ? DEFAULT_SWEEP_MAX : /^[0-9]{1,6}$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(maxPerRun) || maxPerRun < 1 || maxPerRun > SWEEP_HARD_MAX)
    return { on: false, reason: `ZI_ALERT_SWEEP_MAX must be a whole number from 1 to ${SWEEP_HARD_MAX}` }
  let base: string
  try {
    base = readPublicBase(env)
  } catch {
    return { on: false, reason: 'ZI_PUBLIC_URL is not a valid public address' }
  }
  return { on: true, maxPerRun, secret, base }
}

/** The command. Exit codes: 0 done, 1 an email failed or the run stopped, 2 wrong usage, 3 switched off. */
export async function alertSweepCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  {
    getStore,
    send,
    now = () => new Date(),
    log = console.log,
  }: { getStore: () => Promise<Parameters<typeof runAlertSweep>[0]['store']>; send: Mailer; now?: () => Date; log?: (line: string) => void },
): Promise<number> {
  if (argv.some((arg) => arg !== '--apply')) {
    log('Usage: alert-sweep [--apply]   (a dry run unless --apply is given)')
    return 2
  }
  const settings = readAlertSweepSettings(env)
  if (!settings.on) {
    log(`Market-note alerts did nothing: ${settings.reason}.`)
    return 3
  }
  try {
    const report = await runAlertSweep({
      store: await getStore(),
      send,
      base: settings.base,
      secret: settings.secret,
      apply: argv.includes('--apply'),
      maxPerRun: settings.maxPerRun,
      now,
      log,
    })
    return report.failed > 0 ? 1 : 0
  } catch (error) {
    log(`Market-note alerts stopped: ${error instanceof Error ? error.message : 'unknown error'}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void (async () => {
    const [{ getPayload }, { default: config }, { payloadAlertStore, payloadMailer }] = await Promise.all([
      import('payload'),
      import('@payload-config'),
      import('./store'),
    ])
    const payload = await getPayload({ config })
    return alertSweepCommand(process.argv.slice(2), process.env, { getStore: async () => payloadAlertStore(payload), send: payloadMailer(payload) })
  })().then((code) => process.exit(code))
}
