import type { Payload } from 'payload'

import { readShopFilesPrefix } from '../photos/shop-prefix'
import { createChecks, type Alert, type Check } from './checks'
import { readClickBaseline } from './click-drop'
import { consoleSink, type LogSink } from './log'
import { alertSender } from './notify'
import { probePhoto, type ProbeResult } from './photo-addresses'
import { countEnquiryClicks, listShownPhotos } from './readers'
import { runChecks, type RunSummary } from './run'

// B-3.4 (guide finding 36): the daily run with a caller. GET /api/cron/monitoring (src/app/api/cron/monitoring) calls
// this once a day when the host's scheduler is switched on (ops/schedules.md, AP-28; held). It builds the checks of
// checks.ts from the real readers (./readers.ts), sends each alert through alertSender() (the log, and an email when
// ZI_ALERTS=email, ./notify.ts) and returns runChecks()'s summary.
//
// A setting it cannot read never stops the run (ops/alerts.md): it becomes ONE critical alert that names the setting
// (the readers' messages never repeat a value), and the run goes on without it. A baseline nobody can read means the
// drop in clicks is not checked (and not reported a second time as "no baseline"); a shop folder nobody can read means
// photo addresses are accepted from any shop, as before A-2.6.

type Env = Record<string, string | undefined>
type DailyPayload = Pick<Payload, 'find' | 'count' | 'sendEmail'>

export type DailyDeps = {
  payload: DailyPayload
  /** Asks one photo address; probePhoto (HEAD, no redirect, only cdn.shopify.com) unless a test passes its own. */
  probe?: (url: string) => Promise<ProbeResult>
  log?: LogSink
}

const settingAlert = (setting: string, error: unknown): Alert => ({
  check: 'monitoring-settings',
  severity: 'critical',
  title: `A monitoring setting is not valid: ${setting}`,
  detail: error instanceof Error ? error.message : `${setting} could not be read.`,
})

export async function runDailyMonitoring(env: Env, deps: DailyDeps): Promise<RunSummary> {
  const log = deps.log ?? consoleSink
  const problems: Alert[] = []

  let baselinePerDay: number | null = null
  let baselineReadable = true
  try {
    baselinePerDay = readClickBaseline(env)
  } catch (error) {
    baselineReadable = false
    problems.push(settingAlert('ZI_CLICK_BASELINE_PER_DAY', error))
  }
  let shopPrefix: string | undefined
  try {
    shopPrefix = readShopFilesPrefix(env)
  } catch (error) {
    problems.push(settingAlert('ZI_SHOP_FILES_PREFIX', error))
  }

  const probe = deps.probe ?? ((url: string) => probePhoto(url))
  const checks = createChecks({
    listPhotos: () => listShownPhotos(deps.payload),
    probe,
    shopPrefix,
    countClicks: (fromIso, toIso) => countEnquiryClicks(deps.payload, fromIso, toIso),
    baselinePerDay,
  }).filter((check) => baselineReadable || check.name !== 'enquiry-clicks')
  const settings: Check[] = problems.length > 0 ? [{ name: 'monitoring-settings', run: async () => problems }] : []

  return runChecks([...settings, ...checks], alertSender(env, deps.payload, log), log)
}
