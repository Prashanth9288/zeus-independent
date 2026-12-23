// B-5.8 (PRD LEAD-3, AP-25, AP-36): the one scheduled job that deletes lead customers older than the retention period.
//
//  - It touches only customers tagged zi-lead: it asks Shopify for that tag (and no orders) and then checks every
//    answer itself, so a wrong search can never reach any other customer. A customer with orders or a store account is
//    a real customer: it is left alone and counted for the owner, never deleted or changed here.
//  - It is a dry run unless --apply is given. One run deletes at most `maxPerRun` customers and reads at most
//    RETENTION_MAX_PAGES pages, so customers it leaves alone cannot stop it from reaching newer due leads.
//  - It stops at the first error Shopify sends (a refused token, a slow-down) instead of trying every other customer;
//    an error or a refused delete fails the run (exit 1), so the schedule shows it.
//  - It logs counts only: never an id, a name, a number or an email.
//  - It has its own switch, store and credential (ZI_LEAD_RETENTION, ZI_LEAD_RETENTION_SHOP, ZI_LEAD_RETENTION_TOKEN),
//    apart from the ones that save leads, and is switched on only after the owner's written yes to the period and the
//    schedule (AP-25) and to the customer permission (AP-36), entered in the host's own settings. Its schedule is its
//    row in ops/schedules.md (B-3.3).
//
// Run: pnpm exec tsx src/server/leads/retention.ts [--apply]
import { pathToFileURL } from 'node:url'

import { LEAD_TAG, createShopifyCustomerStore, readShopTarget, type CustomerFetch, type CustomerPage, type CustomerStore } from './customers'

/** No setting can raise the number of customers one run deletes above this. */
export const RETENTION_HARD_MAX = 200
export const DEFAULT_MAX_PER_RUN = 50
/** At most this many pages of customers are read in one run. */
export const RETENTION_MAX_PAGES = 4
/** The shortest period a setting may give, so one mistyped number cannot delete this month's leads. */
export const RETENTION_MIN_DAYS = 30
export const RETENTION_MAX_DAYS = 3650
const DAY_MS = 86_400_000

export type RetentionReport = {
  mode: 'dry-run' | 'apply'
  periodDays: number
  cutoff: string
  listed: number
  due: number
  deleted: number
  refused: number
  failed: number
  skippedNotTagged: number
  skippedTooYoung: number
  skippedNoDate: number
  skippedCustomer: number
  reachedMax: boolean
  stopped: boolean
}

const hasLeadTag = (tags: string[]) => tags.some((tag) => tag.trim().toLowerCase() === LEAD_TAG)

export function checkPeriodAndMax(periodDays: number, maxPerRun: number): void {
  if (!Number.isInteger(periodDays) || periodDays < RETENTION_MIN_DAYS || periodDays > RETENTION_MAX_DAYS)
    throw new Error(`The retention period must be a whole number of days from ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS}.`)
  if (!Number.isInteger(maxPerRun) || maxPerRun < 1 || maxPerRun > RETENTION_HARD_MAX)
    throw new Error(`The maximum per run must be a whole number from 1 to ${RETENTION_HARD_MAX}.`)
}

export async function runCustomerRetention({
  store,
  now = () => new Date(),
  periodDays,
  apply,
  maxPerRun = DEFAULT_MAX_PER_RUN,
  log = console.log,
}: {
  store: CustomerStore
  now?: () => Date
  periodDays: number
  apply: boolean
  maxPerRun?: number
  log?: (line: string) => void
}): Promise<RetentionReport> {
  checkPeriodAndMax(periodDays, maxPerRun)
  const cutoffMs = now().getTime() - periodDays * DAY_MS
  const cutoff = new Date(cutoffMs)
  const report: RetentionReport = {
    mode: apply ? 'apply' : 'dry-run',
    periodDays,
    cutoff: cutoff.toISOString(),
    listed: 0,
    due: 0,
    deleted: 0,
    refused: 0,
    failed: 0,
    skippedNotTagged: 0,
    skippedTooYoung: 0,
    skippedNoDate: 0,
    skippedCustomer: 0,
    reachedMax: false,
    stopped: false,
  }

  let after: string | undefined
  pages: for (let page = 0; page < RETENTION_MAX_PAGES; page++) {
    let listed: CustomerPage
    try {
      listed = await store.listTagged(LEAD_TAG, { createdBefore: cutoff, first: maxPerRun, after })
    } catch {
      // Counted like a failed delete, so the counts of what this run already did are still logged.
      report.failed++
      report.stopped = true
      break
    }
    const { customers, nextCursor } = listed
    for (const customer of customers) {
      report.listed++
      if (!hasLeadTag(customer.tags)) {
        report.skippedNotTagged++
        continue
      }
      const created = Date.parse(customer.createdAt)
      if (!Number.isFinite(created)) {
        report.skippedNoDate++
        continue
      }
      if (created >= cutoffMs) {
        report.skippedTooYoung++
        continue
      }
      if (customer.numberOfOrders !== 0 || customer.hasAccount) {
        report.skippedCustomer++
        continue
      }
      report.due++
      if (apply) {
        try {
          const result = await store.delete(customer.id)
          if (result.deleted) report.deleted++
          else report.refused++
        } catch {
          report.failed++
          report.stopped = true
          break pages
        }
      }
      if (report.due >= maxPerRun) {
        report.reachedMax = true
        break pages
      }
    }
    if (nextCursor === null) break
    after = nextCursor
  }

  const head = apply ? 'Lead retention (apply)' : 'Lead retention (dry run: nothing was changed)'
  log(
    `${head}: period ${periodDays} days, cut-off ${report.cutoff}; listed ${report.listed}, due ${report.due}, ` +
      `deleted ${report.deleted}, refused ${report.refused}, failed ${report.failed}; skipped: not tagged ` +
      `${report.skippedNotTagged}, too young ${report.skippedTooYoung}, no date ${report.skippedNoDate}, ` +
      `orders or a store account ${report.skippedCustomer}.`,
  )
  if (report.skippedCustomer > 0)
    log(`${report.skippedCustomer} lead customer(s) past the period have orders or a store account: left for the owner to decide.`)
  if (report.refused > 0) log(`${report.refused} delete(s) were refused by Shopify and left as they are: the owner decides.`)
  if (report.stopped) log('The run stopped at the first error from Shopify; nothing after it was tried.')
  if (report.reachedMax && apply) log(`This run reached its maximum of ${maxPerRun}; the next run continues.`)
  return report
}

export type RetentionSettings =
  | { on: true; periodDays: number; maxPerRun: number; shop: string; token: string }
  | { on: false; reason: string }

export const wholeNumber = (value: string | undefined): number | undefined =>
  value !== undefined && /^[0-9]{1,6}$/.test(value.trim()) ? Number(value.trim()) : undefined

/** The period and the maximum per run as settings give them, or why they are refused. Messages name settings only. */
export function readPeriodAndMax(
  env: Record<string, string | undefined>,
  names: { days: string; max: string },
): { ok: true; periodDays: number; maxPerRun: number } | { ok: false; reason: string } {
  const periodDays = wholeNumber(env[names.days])
  if (periodDays === undefined || periodDays < RETENTION_MIN_DAYS || periodDays > RETENTION_MAX_DAYS)
    return { ok: false, reason: `${names.days} must be a whole number of days from ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS}` }
  const rawMax = env[names.max]
  const maxPerRun = rawMax === undefined || rawMax.trim() === '' ? DEFAULT_MAX_PER_RUN : wholeNumber(rawMax)
  if (maxPerRun === undefined || maxPerRun < 1 || maxPerRun > RETENTION_HARD_MAX)
    return { ok: false, reason: `${names.max} must be a whole number from 1 to ${RETENTION_HARD_MAX}` }
  return { ok: true, periodDays, maxPerRun }
}

export function readRetentionSettings(env: Record<string, string | undefined> = process.env): RetentionSettings {
  const target = readShopTarget(
    env,
    { mode: 'ZI_LEAD_RETENTION', shop: 'ZI_LEAD_RETENTION_SHOP', token: 'ZI_LEAD_RETENTION_TOKEN' },
    'the retention job is switched off (ZI_LEAD_RETENTION)',
  )
  if (!target.on) return target
  if (target.token === (env.SHOPIFY_LEADS_CUSTOMER_TOKEN ?? '').trim())
    return { on: false, reason: 'ZI_LEAD_RETENTION_TOKEN must not be the token that saves leads (SHOPIFY_LEADS_CUSTOMER_TOKEN)' }
  const numbers = readPeriodAndMax(env, { days: 'ZI_LEAD_RETENTION_DAYS', max: 'ZI_LEAD_RETENTION_MAX' })
  if (!numbers.ok) return { on: false, reason: numbers.reason }
  return { on: true, periodDays: numbers.periodDays, maxPerRun: numbers.maxPerRun, shop: target.shop, token: target.token }
}

/**
 * The command. Exit codes: 0 done, 1 a delete failed or was refused (or the run stopped), 2 wrong usage, 3 switched off
 * (nothing was done). `makeStore` is given the checked store and token, so tests pass an in-memory store and the real
 * run builds the Shopify one.
 */
export async function retentionCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  {
    makeStore,
    now = () => new Date(),
    log = console.log,
  }: { makeStore: (settings: { shop: string; token: string }) => CustomerStore; now?: () => Date; log?: (line: string) => void },
): Promise<number> {
  if (argv.some((arg) => arg !== '--apply')) {
    log('Usage: retention [--apply]   (a dry run unless --apply is given)')
    return 2
  }
  const settings = readRetentionSettings(env)
  if (!settings.on) {
    log(`Lead retention did nothing: ${settings.reason}.`)
    return 3
  }
  try {
    const report = await runCustomerRetention({
      store: makeStore({ shop: settings.shop, token: settings.token }),
      now,
      periodDays: settings.periodDays,
      apply: argv.includes('--apply'),
      maxPerRun: settings.maxPerRun,
      log,
    })
    return report.failed > 0 || report.refused > 0 ? 1 : 0
  } catch (error) {
    log(`Lead retention stopped: ${error instanceof Error ? error.message : 'unknown error'}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void retentionCommand(process.argv.slice(2), process.env, {
    makeStore: ({ shop, token }) => createShopifyCustomerStore({ shop, token, fetch: fetch as unknown as CustomerFetch }),
  }).then((code) => process.exit(code))
}
