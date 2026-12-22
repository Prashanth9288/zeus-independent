import type { Payload } from 'payload'

import { readEmailSettings } from '@/lib/email'

import type { Alert } from './checks'
import { consoleSink, formatLogLine, redact, type LogSink } from './log'

// B-3.4: sendAlert() is the ONE function that sends an alert (contract C7). Every alert is written to the log; the
// owner's chosen channel then gets it too. The guide makes email through the service of B-2.4 the intended channel;
// until the owner's yes (AP-20 for the email key, AP-28 for the production host) it is switched off and the channel is
// the log only. ZI_ALERTS=email sends each alert through Payload's email adapter (Resend) to ZI_ALERT_EMAIL_TO.
// A paid monitoring tool needs the owner's yes inside the written monthly limit (AP-10, AP-28).

type Env = Record<string, string | undefined>
type EmailSender = Pick<Payload, 'sendEmail'>
export type AlertChannel = { channel: 'log' } | { channel: 'email'; to: string }

export const MAX_SUBJECT_LENGTH = 150

export function readAlertChannel(env: Env): AlertChannel {
  if (env.ZI_ALERTS !== 'email') return { channel: 'log' }
  const to = (env.ZI_ALERT_EMAIL_TO ?? '').trim()
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to)) {
    throw new Error('ZI_ALERTS is email, so ZI_ALERT_EMAIL_TO must be the one address the alerts go to.')
  }
  // Without the email service, Payload's console stand-in would "send" every alert to nowhere (code review).
  if (readEmailSettings(env) === null) {
    throw new Error('ZI_ALERTS is email, so the email service must be set up too: RESEND_API_KEY and ZI_EMAIL_FROM_ADDRESS (B-2.4).')
  }
  return { channel: 'email', to }
}

export type Notifier = { name: string; notify(alert: Alert): Promise<void> }

/** The log channel: sendAlert() has already written the line, so it sends nothing more. */
export const logNotifier: Notifier = { name: 'log', notify: async () => {} }

/**
 * The email channel, through Payload's configured email adapter (B-2.4). That adapter never throws (it logs a refused
 * send and answers an empty id), so a send counts only when the service gives back an id; anything else throws here,
 * and sendAlert() logs it as not sent. The subject is one line of at most 150 characters; both texts are cleaned of
 * contact details, whatever a check put in them.
 */
export function emailNotifier(payload: EmailSender, to: string): Notifier {
  return {
    name: 'email',
    async notify(alert) {
      const title = redact(alert.title.replace(/[\r\n\t]+/g, ' '))
      const result = (await payload.sendEmail({
        to,
        subject: `[Zeus Independent alert] ${title}`.slice(0, MAX_SUBJECT_LENGTH),
        text: `${title}\n\nCheck: ${alert.check}\nSeverity: ${alert.severity}\n\n${redact(alert.detail)}\n\nWhat to do: ops/alerts.md`,
      })) as { id?: unknown } | undefined | null
      if (!result || typeof result.id !== 'string' || result.id === '') {
        throw new Error('The email service did not confirm the alert email.')
      }
    },
  }
}

/** The notifier for the channel the settings name. */
export function selectNotifier(channel: AlertChannel, payload: EmailSender): Notifier {
  return channel.channel === 'email' ? emailNotifier(payload, channel.to) : logNotifier
}

/** Sends one alert: always one log line (with the detail, cleaned), then the channel. It never throws. */
export async function sendAlert(alert: Alert, notifier: Notifier = logNotifier, log: LogSink = consoleSink): Promise<void> {
  log(formatLogLine(alert.severity === 'critical' ? 'error' : 'warn', 'monitoring_alert', {
    check: alert.check,
    severity: alert.severity,
    title: alert.title,
    detail: alert.detail,
    channel: notifier.name,
  }))
  try {
    await notifier.notify(alert)
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'
    log(formatLogLine('error', 'monitoring_alert_not_sent', { check: alert.check, channel: notifier.name, reason }))
  }
}

/**
 * The sender the daily run passes to runChecks(): sendAlert() on the channel the settings name. A bad alert setting
 * never stops the run: it is logged at once (monitoring_settings_invalid), the alerts go to the log, and the first
 * alert of the run is preceded by one critical alert that names the setting (never its value).
 */
export function alertSender(env: Env, payload: EmailSender, log: LogSink = consoleSink): (alert: Alert) => Promise<void> {
  let notifier: Notifier = logNotifier
  let settingProblem: string | null = null
  try {
    notifier = selectNotifier(readAlertChannel(env), payload)
  } catch (error) {
    settingProblem = error instanceof Error ? error.message : 'unknown error'
    log(formatLogLine('error', 'monitoring_settings_invalid', { reason: settingProblem }))
  }
  return async (alert) => {
    if (settingProblem !== null) {
      const detail = settingProblem
      settingProblem = null
      await sendAlert({ check: 'monitoring-settings', severity: 'critical', title: 'An alert setting is not valid, so alerts go to the log only', detail }, logNotifier, log)
    }
    await sendAlert(alert, notifier, log)
  }
}
