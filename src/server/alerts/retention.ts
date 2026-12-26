// B-6.6 (PUB-15, AP-25): the scheduled job that deletes alert contacts. An alert contact (an email address for one
// watch) is deleted once it is older than the retention period the owner gives after counsel (AP-25), and a request
// that was never confirmed after UNCONFIRMED_DAYS. Unsubscribing deletes a contact at once (src/server/alerts/manage.ts).
//
//  - It is a dry run unless --apply is given, and handles at most a fixed number of rows per run.
//  - It checks every row the database gives it itself, and logs counts only: never an address or an id.
//  - It is switched on only after the owner's written yes to the period and the schedule (AP-25):
//    ZI_ALERT_RETENTION=on and ZI_ALERT_RETENTION_DAYS (and optionally ZI_ALERT_RETENTION_MAX) in the host's own
//    settings. Its schedule is its row in ops/schedules.md (B-3.3).
//
// Run: pnpm exec tsx src/server/alerts/retention.ts [--apply]
import { pathToFileURL } from 'node:url'

import { DEFAULT_MAX_PER_RUN, checkPeriodAndMax, readPeriodAndMax } from '../leads/retention'
import type { AlertStore } from './types'

const DAY_MS = 86_400_000
/** A request nobody confirmed is deleted after a week: its owner may never have asked for it. */
export const UNCONFIRMED_DAYS = 7

export type AlertRetentionReport = {
  mode: 'dry-run' | 'apply'
  periodDays: number
  cutoff: string
  unconfirmedCutoff: string
  listed: number
  dueExpired: number
  dueUnconfirmed: number
  deleted: number
  failed: number
  skippedTooYoung: number
  reachedMax: boolean
  stopped: boolean
}

export async function runAlertRetention({
  store,
  now = () => new Date(),
  periodDays,
  apply,
  maxPerRun = DEFAULT_MAX_PER_RUN,
  log = console.log,
}: {
  store: Pick<AlertStore, 'oldContacts' | 'remove'>
  now?: () => Date
  periodDays: number
  apply: boolean
  maxPerRun?: number
  log?: (line: string) => void
}): Promise<AlertRetentionReport> {
  checkPeriodAndMax(periodDays, maxPerRun)
  const nowMs = now().getTime()
  const cutoffMs = nowMs - periodDays * DAY_MS
  const unconfirmedMs = nowMs - UNCONFIRMED_DAYS * DAY_MS
  const report: AlertRetentionReport = {
    mode: apply ? 'apply' : 'dry-run',
    periodDays,
    cutoff: new Date(cutoffMs).toISOString(),
    unconfirmedCutoff: new Date(unconfirmedMs).toISOString(),
    listed: 0,
    dueExpired: 0,
    dueUnconfirmed: 0,
    deleted: 0,
    failed: 0,
    skippedTooYoung: 0,
    reachedMax: false,
    stopped: false,
  }

  const rows = (await store.oldContacts({ createdBefore: report.cutoff, unconfirmedBefore: report.unconfirmedCutoff, limit: maxPerRun })).slice(0, maxPerRun)
  report.listed = rows.length
  report.reachedMax = rows.length >= maxPerRun

  for (const row of rows) {
    const created = Date.parse(row.createdAt)
    if (Number.isFinite(created) && created < cutoffMs) report.dueExpired++
    else if (Number.isFinite(created) && row.confirmedAt === null && created < unconfirmedMs) report.dueUnconfirmed++
    else {
      report.skippedTooYoung++
      continue
    }
    if (!apply) continue
    try {
      await store.remove(row.id)
      report.deleted++
    } catch {
      // Stops at the first error, so a database that is failing is not asked again for every other row.
      report.failed++
      report.stopped = true
      break
    }
  }

  const head = apply ? 'Alert-contact retention (apply)' : 'Alert-contact retention (dry run: nothing was changed)'
  log(
    `${head}: period ${periodDays} days, cut-off ${report.cutoff}; unconfirmed after ${UNCONFIRMED_DAYS} days; ` +
      `listed ${report.listed}, due ${report.dueExpired} past the period and ${report.dueUnconfirmed} never confirmed, ` +
      `deleted ${report.deleted}, failed ${report.failed}; skipped: too young ${report.skippedTooYoung}.`,
  )
  if (report.stopped) log('The run stopped at the first error; nothing after it was tried.')
  if (report.reachedMax && apply) log(`This run reached its maximum of ${maxPerRun}; the next run continues.`)
  return report
}

export type AlertRetentionSettings = { on: true; periodDays: number; maxPerRun: number } | { on: false; reason: string }

export function readAlertRetentionSettings(env: Record<string, string | undefined> = process.env): AlertRetentionSettings {
  if ((env.ZI_ALERT_RETENTION ?? '').trim() !== 'on') return { on: false, reason: 'the alert-contact retention job is switched off (ZI_ALERT_RETENTION)' }
  const numbers = readPeriodAndMax(env, { days: 'ZI_ALERT_RETENTION_DAYS', max: 'ZI_ALERT_RETENTION_MAX' })
  if (!numbers.ok) return { on: false, reason: numbers.reason }
  return { on: true, periodDays: numbers.periodDays, maxPerRun: numbers.maxPerRun }
}

/** The command. Exit codes: 0 done, 1 a row failed or the run stopped, 2 wrong usage, 3 switched off. */
export async function alertRetentionCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  {
    getStore,
    now = () => new Date(),
    log = console.log,
  }: { getStore: () => Promise<Pick<AlertStore, 'oldContacts' | 'remove'>>; now?: () => Date; log?: (line: string) => void },
): Promise<number> {
  if (argv.some((arg) => arg !== '--apply')) {
    log('Usage: alert-retention [--apply]   (a dry run unless --apply is given)')
    return 2
  }
  const settings = readAlertRetentionSettings(env)
  if (!settings.on) {
    log(`Alert-contact retention did nothing: ${settings.reason}.`)
    return 3
  }
  try {
    const report = await runAlertRetention({
      store: await getStore(),
      now,
      periodDays: settings.periodDays,
      apply: argv.includes('--apply'),
      maxPerRun: settings.maxPerRun,
      log,
    })
    return report.failed > 0 ? 1 : 0
  } catch (error) {
    log(`Alert-contact retention stopped: ${error instanceof Error ? error.message : 'unknown error'}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void (async () => {
    const [{ getPayload }, { default: config }, { payloadAlertStore }] = await Promise.all([import('payload'), import('@payload-config'), import('./store')])
    const payload = await getPayload({ config })
    return alertRetentionCommand(process.argv.slice(2), process.env, { getStore: async () => payloadAlertStore(payload) })
  })().then((code) => process.exit(code))
}
