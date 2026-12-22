// B-3.4 (NFR Observability): the one structured log format of the monitoring code. One JSON line per event: time,
// level and event first, then the fields. A field can never overwrite those three, and an email address or a long digit
// run (a phone number) in any text value is replaced, so a log line never carries a person's contact details.

export type LogLevel = 'info' | 'warn' | 'error'
export type LogFields = Record<string, string | number | boolean | null | undefined>

const EMAIL = /[^\s<>"'(),;]+@[^\s<>"'(),;]+/g
// A run of digits with spaces, dots, dashes or brackets that holds 9 or more digits: a phone number, never a date.
const DIGITS = /\+?\d[\d\s().-]{6,}\d/g
const phone = (run: string) => (run.replace(/\D/g, '').length >= 9 ? '<number>' : run)
// Text is cut before it is cleaned: the address pattern slows down with the square of the length (security review).
export const MAX_TEXT_LENGTH = 2_000

/** Cuts a text to MAX_TEXT_LENGTH and replaces every email address and phone number in it. */
export function redact(text: string): string {
  const cut = text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}...` : text
  return cut.replace(EMAIL, '<address>').replace(DIGITS, phone)
}
const clean = (value: unknown): unknown => (typeof value === 'string' ? redact(value) : value)

export function formatLogLine(level: LogLevel, event: string, fields: LogFields = {}, now: Date = new Date()): string {
  const line: Record<string, unknown> = { time: now.toISOString(), level, event }
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'time' || key === 'level' || key === 'event' || value === undefined) continue
    line[key] = clean(value)
  }
  return JSON.stringify(line)
}

/** Where the lines go: the host's log (stdout on Vercel). Tests pass their own. */
export type LogSink = (line: string) => void
export const consoleSink: LogSink = (line) => console.log(line)
