// B-3.4 (NFR Observability): the one structured log format of the monitoring code. One JSON line per event: time,
// level and event first, then the fields. A field can never overwrite those three, and an email address or a long digit
// run (a phone number) in any text value is replaced, so a log line never carries a person's contact details.

export type LogLevel = 'info' | 'warn' | 'error'
export type LogFields = Record<string, string | number | boolean | null | undefined>

const EMAIL = /[^\s<>"'(),;]+@[^\s<>"'(),;]+/g
// A free-standing run of digits with spaces, dots, dashes or brackets that holds 9 or more digits: a phone number. A run
// that is part of a word, a file name or an address (a watch reference such as 116500-0001 or omega-310-30-42-50-01-001)
// is left alone, so an alert can still say which photo or watch it means (final review).
const DIGITS = /(?<![\w/.-])\+?\d[\d\s().-]{6,}\d(?![\w/-])/g
const phone = (run: string) => (run.replace(/\D/g, '').length >= 9 ? '<number>' : run)
// Text is cut before it is cleaned, line by line: the address pattern slows down with the square of a line's length
// (security review), and a cut of the whole text would drop the last broken addresses of a long alert (final review).
export const MAX_TEXT_LENGTH = 2_000
export const MAX_LINES = 50

const redactLine = (line: string): string => {
  const cut = line.length > MAX_TEXT_LENGTH ? `${line.slice(0, MAX_TEXT_LENGTH)}...` : line
  return cut.replace(EMAIL, '<address>').replace(DIGITS, phone)
}

/** Keeps at most MAX_LINES lines, cuts each to MAX_TEXT_LENGTH, and replaces every email address and phone number. */
export function redact(text: string): string {
  const lines = text.split('\n')
  const kept = lines.slice(0, MAX_LINES).map(redactLine)
  if (lines.length > MAX_LINES) kept.push(`... ${lines.length - MAX_LINES} more lines`)
  return kept.join('\n')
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
