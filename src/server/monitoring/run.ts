import type { Alert, Check } from './checks'
import { consoleSink, formatLogLine, type LogSink } from './log'

// B-3.4: the daily run. It runs every check in the list (src/server/monitoring/checks.ts), sends each alert through
// the sender it is given (alertSender() in ./notify.ts), and turns a check that throws into an alert of its own, so a
// broken check is never silent. The error's text can hold a database host or a query, so the alert names only the kind
// of error; the reason goes to the log line monitoring_check_failed, cut short and cleaned. At most MAX_ALERTS_PER_RUN
// alerts are sent one by one; the rest are folded into one, so a noisy check cannot use up the email quota that
// password resets share (B-2.4, AP-20).
// Its schedule is its row in ops/schedules.md (B-3.3, AP-28): held, nothing schedules it yet.

export type RunSummary = { checks: number; alerts: number; failedChecks: number }

export const MAX_ALERTS_PER_RUN = 10
const MAX_REASON_LENGTH = 500
const MAX_FOLDED_NAMED = 20

export async function runChecks(
  checks: readonly Check[],
  send: (alert: Alert) => Promise<void>,
  log: LogSink = consoleSink,
): Promise<RunSummary> {
  const found: Alert[] = []
  let failedChecks = 0
  for (const check of checks) {
    try {
      found.push(...(await check.run()))
    } catch (error) {
      failedChecks += 1
      const kind = error instanceof Error ? error.name : 'unknown error'
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'
      log(formatLogLine('error', 'monitoring_check_failed', { check: check.name, reason: reason.slice(0, MAX_REASON_LENGTH) }))
      found.push({
        check: check.name,
        severity: 'critical',
        title: `The check ${check.name} could not run`,
        detail: `${kind}. The reason is in the host's log, in the monitoring_check_failed line of this run.`,
      })
    }
  }
  for (const alert of found.slice(0, MAX_ALERTS_PER_RUN)) await send(alert)
  const rest = found.slice(MAX_ALERTS_PER_RUN)
  if (rest.length > 0) {
    const named = rest.slice(0, MAX_FOLDED_NAMED).map((a) => `${a.check}: ${a.title}`)
    await send({
      check: 'monitoring',
      severity: rest.some((a) => a.severity === 'critical') ? 'critical' : 'warning',
      title: `${rest.length} more alerts were found in this run`,
      detail: [...named, ...(rest.length > named.length ? [`... and ${rest.length - named.length} more`] : [])].join('\n'),
    })
  }
  const summary = { checks: checks.length, alerts: found.length, failedChecks }
  log(formatLogLine(failedChecks > 0 ? 'error' : 'info', 'monitoring_run', summary))
  return summary
}
