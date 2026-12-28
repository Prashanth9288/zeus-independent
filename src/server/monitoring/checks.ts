import { importerChecks } from '../importer-alerts'
import { clickDropCheck } from './click-drop'
import { photoAddressCheck, type PhotoAddress, type ProbeResult } from './photo-addresses'

// B-3.4, contract C7 (team/contracts/widgets.md): the list of checks the daily run calls. A check is
// { name, run() } and returns the alerts it found; sendAlert() (./notify.ts) is the one function that sends them
// (the daily run gets it as alertSender(env, payload)).
// Phase 5: Person A's A-5.7 exports `importerChecks: Check[]` in this shape from src/server/importer-alerts/; B-5.7
// registers them below. Nothing of A-5.7 is changed here.

export type AlertSeverity = 'warning' | 'critical'
export type Alert = {
  /** The check's name. */
  check: string
  severity: AlertSeverity
  /** One line, used as the email subject. */
  title: string
  /** What was found; never a password, a key or a person's contact details. */
  detail: string
}
export type Check = { name: string; run(): Promise<Alert[]> }

export type CheckDeps = {
  /** Every photo the pages may show: all of them, not the first page of a find (Payload's default limit is 10). */
  listPhotos(): Promise<PhotoAddress[]>
  probe(url: string): Promise<ProbeResult>
  /** This shop's folder on cdn.shopify.com (readShopFilesPrefix()), when it is set. */
  shopPrefix?: string
  countClicks(fromIso: string, toIso: string): Promise<number>
  baselinePerDay: number | null
}

export function createChecks(deps: CheckDeps): Check[] {
  return [
    photoAddressCheck({ listPhotos: deps.listPhotos, probe: deps.probe, shopPrefix: deps.shopPrefix }),
    clickDropCheck({ baselinePerDay: deps.baselinePerDay, countClicks: deps.countClicks }),
    // B-5.7: the importer checks of A-5.7 (failed, blocked or unfinished runs, the daily quota, blocked market lookups).
    ...importerChecks,
  ]
}
