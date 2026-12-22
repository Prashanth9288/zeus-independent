import type { Alert, Check } from './checks'

// B-3.4: the check for enquiry clicks below the baseline. It counts yesterday's stored enquiry clicks (B-2.2, a whole
// UTC day) and raises ONE alert when they fall below `threshold` (default half) of the daily baseline. The baseline
// comes from B-3.1 (seven recorded days, ops/checks/baseline-enquiry-clicks.md), which is not recorded yet: it is an
// input (ZI_CLICK_BASELINE_PER_DAY), and while it is missing the check says so in a warning instead of staying silent.

type Env = Record<string, string | undefined>
export const DEFAULT_THRESHOLD = 0.5
const DAY_MS = 24 * 60 * 60 * 1000

/** The daily baseline, or null while none is set. Anything but a positive number is a setup fault. */
export function readClickBaseline(env: Env): number | null {
  const value = (env.ZI_CLICK_BASELINE_PER_DAY ?? '').trim()
  if (value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error('ZI_CLICK_BASELINE_PER_DAY must be the daily average of the seven baseline days (B-3.1), a positive number.')
  }
  return n
}

export function clickDropCheck(deps: {
  baselinePerDay: number | null
  threshold?: number
  /** Enquiry clicks stored from `fromIso` (included) to `toIso` (excluded). */
  countClicks(fromIso: string, toIso: string): Promise<number>
  now?: () => Date
}): Check {
  return {
    name: 'enquiry-clicks',
    async run(): Promise<Alert[]> {
      if (deps.baselinePerDay === null) {
        return [
          {
            check: 'enquiry-clicks',
            severity: 'warning',
            title: 'No enquiry-click baseline is set, so a drop in clicks cannot be seen',
            detail: 'Record the seven baseline days (B-3.1) and set ZI_CLICK_BASELINE_PER_DAY to their daily average.',
          },
        ]
      }
      const today = new Date((deps.now ?? (() => new Date()))())
      today.setUTCHours(0, 0, 0, 0)
      const from = new Date(today.getTime() - DAY_MS).toISOString()
      const to = today.toISOString()
      const count = await deps.countClicks(from, to)
      const threshold = deps.threshold ?? DEFAULT_THRESHOLD
      const floor = deps.baselinePerDay * threshold
      if (count >= floor) return []
      const shown = (n: number) => Math.round(n * 100) / 100
      return [
        {
          check: 'enquiry-clicks',
          severity: 'critical',
          title: `Enquiry clicks dropped to ${count} yesterday`,
          detail: `${count} enquiry clicks on ${from.slice(0, 10)} (UTC), below ${Math.round(threshold * 100)}% of the baseline of ${shown(deps.baselinePerDay)} a day (alert under ${shown(floor)}).`,
        },
      ]
    },
  }
}
