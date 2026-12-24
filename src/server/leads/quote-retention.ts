// B-6.12 (LEAD-4, AP-25): the scheduled job that removes quote-form details once they are older than the retention
// period. A quote lead (name, country, WhatsApp, email) is deleted, or made anonymous where the law allows keeping an
// anonymous count (the owner chooses which after counsel: ZI_QUOTE_RETENTION_ACTION). Made anonymous means its name,
// WhatsApp number and email are emptied; the watch, the country and the dates stay, so the count is still there.
//
//  - It touches only leads rows of type quote: it asks the database for them and checks every answer itself; enquiry
//    and sell clicks (which hold no contact details and are kept) are never touched.
//  - It is a dry run unless --apply is given, and handles at most a fixed number of rows per run.
//  - It logs counts only: never an id, a name, a number or an email.
//  - It is switched on only after the owner's written yes to the period, the action and the schedule (AP-25):
//    ZI_QUOTE_RETENTION=on, ZI_QUOTE_RETENTION_DAYS and ZI_QUOTE_RETENTION_ACTION in the host's own settings. Its schedule is its row in ops/schedules.md (B-3.3).
//
// Run: pnpm exec tsx src/server/leads/quote-retention.ts [--apply]
import { pathToFileURL } from 'node:url'

import type { Payload } from 'payload'

import { DEFAULT_MAX_PER_RUN, checkPeriodAndMax, readPeriodAndMax } from './retention'

const DAY_MS = 86_400_000

export type QuoteRetentionAction = 'delete' | 'anonymise'
export type QuoteRetentionReport = {
  mode: 'dry-run' | 'apply'
  action: QuoteRetentionAction
  periodDays: number
  cutoff: string
  listed: number
  due: number
  done: number
  failed: number
  skippedNotQuote: number
  skippedTooYoung: number
  reachedMax: boolean
  stopped: boolean
}

type LeadRow = { id: number | string; type?: unknown; createdAt?: unknown }

export async function runQuoteRetention({
  payload,
  now = () => new Date(),
  periodDays,
  apply,
  action,
  maxPerRun = DEFAULT_MAX_PER_RUN,
  log = console.log,
}: {
  payload: Pick<Payload, 'find' | 'delete' | 'update'>
  now?: () => Date
  periodDays: number
  apply: boolean
  action: QuoteRetentionAction
  maxPerRun?: number
  log?: (line: string) => void
}): Promise<QuoteRetentionReport> {
  checkPeriodAndMax(periodDays, maxPerRun)
  if (action !== 'delete' && action !== 'anonymise') throw new Error('The action must be delete or anonymise.')

  const cutoffMs = now().getTime() - periodDays * DAY_MS
  const cutoff = new Date(cutoffMs).toISOString()
  const report: QuoteRetentionReport = {
    mode: apply ? 'apply' : 'dry-run',
    action,
    periodDays,
    cutoff,
    listed: 0,
    due: 0,
    done: 0,
    failed: 0,
    skippedNotQuote: 0,
    skippedTooYoung: 0,
    reachedMax: false,
    stopped: false,
  }

  // Only rows that still hold a detail: a row made anonymous is not found again, so the next run moves on.
  const found = await payload.find({
    collection: 'leads',
    where: {
      and: [
        { type: { equals: 'quote' } },
        { createdAt: { less_than: cutoff } },
        { or: [{ name: { exists: true } }, { whatsapp: { exists: true } }, { email: { exists: true } }, { contact: { exists: true } }] },
      ],
    },
    sort: 'createdAt',
    limit: maxPerRun,
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  const rows = (found.docs as LeadRow[]).slice(0, maxPerRun)
  report.listed = rows.length
  report.reachedMax = rows.length >= maxPerRun

  for (const row of rows) {
    if (row.type !== 'quote') {
      report.skippedNotQuote++
      continue
    }
    const created = typeof row.createdAt === 'string' ? Date.parse(row.createdAt) : Number.NaN
    if (!Number.isFinite(created) || created >= cutoffMs) {
      report.skippedTooYoung++
      continue
    }
    report.due++
    if (!apply) continue
    try {
      if (action === 'delete') await payload.delete({ collection: 'leads', id: row.id, overrideAccess: true })
      else
        await payload.update({
          collection: 'leads',
          id: row.id,
          data: { name: null, whatsapp: null, email: null, contact: null },
          overrideAccess: true,
        })
      report.done++
    } catch {
      // Stops at the first error, so a database that is failing is not asked again for every other row.
      report.failed++
      report.stopped = true
      break
    }
  }

  const head = apply ? `Quote retention (apply, ${action})` : `Quote retention (dry run: nothing was changed, ${action})`
  log(
    `${head}: period ${periodDays} days, cut-off ${cutoff}; listed ${report.listed}, due ${report.due}, ` +
      `${action === 'delete' ? 'deleted' : 'anonymised'} ${report.done}, failed ${report.failed}; ` +
      `skipped: not a quote ${report.skippedNotQuote}, too young ${report.skippedTooYoung}.`,
  )
  if (report.stopped) log('The run stopped at the first error; nothing after it was tried.')
  if (report.reachedMax && apply) log(`This run reached its maximum of ${maxPerRun}; the next run continues.`)
  return report
}

export type QuoteRetentionSettings =
  | { on: true; periodDays: number; maxPerRun: number; action: QuoteRetentionAction }
  | { on: false; reason: string }

export function readQuoteRetentionSettings(env: Record<string, string | undefined> = process.env): QuoteRetentionSettings {
  if ((env.ZI_QUOTE_RETENTION ?? '').trim() !== 'on') return { on: false, reason: 'the quote retention job is switched off (ZI_QUOTE_RETENTION)' }
  const action = (env.ZI_QUOTE_RETENTION_ACTION ?? '').trim()
  if (action !== 'delete' && action !== 'anonymise')
    return { on: false, reason: 'ZI_QUOTE_RETENTION_ACTION must be delete or anonymise (the owner chooses after counsel)' }
  const numbers = readPeriodAndMax(env, { days: 'ZI_QUOTE_RETENTION_DAYS', max: 'ZI_QUOTE_RETENTION_MAX' })
  if (!numbers.ok) return { on: false, reason: numbers.reason }
  return { on: true, periodDays: numbers.periodDays, maxPerRun: numbers.maxPerRun, action }
}

/** The command. Exit codes: 0 done, 1 a row failed or the run stopped, 2 wrong usage, 3 switched off. */
export async function quoteRetentionCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  {
    getPayload,
    now = () => new Date(),
    log = console.log,
  }: { getPayload: () => Promise<Pick<Payload, 'find' | 'delete' | 'update'>>; now?: () => Date; log?: (line: string) => void },
): Promise<number> {
  if (argv.some((arg) => arg !== '--apply')) {
    log('Usage: quote-retention [--apply]   (a dry run unless --apply is given)')
    return 2
  }
  const settings = readQuoteRetentionSettings(env)
  if (!settings.on) {
    log(`Quote retention did nothing: ${settings.reason}.`)
    return 3
  }
  try {
    const report = await runQuoteRetention({
      payload: await getPayload(),
      now,
      periodDays: settings.periodDays,
      apply: argv.includes('--apply'),
      action: settings.action,
      maxPerRun: settings.maxPerRun,
      log,
    })
    return report.failed > 0 ? 1 : 0
  } catch (error) {
    log(`Quote retention stopped: ${error instanceof Error ? error.message : 'unknown error'}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void quoteRetentionCommand(process.argv.slice(2), process.env, {
    getPayload: async () => {
      const [{ getPayload }, { default: config }] = await Promise.all([import('payload'), import('@payload-config')])
      return getPayload({ config })
    },
  }).then((code) => process.exit(code))
}
