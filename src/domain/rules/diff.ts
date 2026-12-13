// Fields whose value is never written to the audit log: only the fact that they changed.
const SECRET_FIELDS = new Set(['password', 'hash', 'salt', 'apiKey', 'apiKeyIndex', 'resetPasswordToken', 'sessions'])
const IGNORED_FIELDS = new Set(['updatedAt'])
const HIDDEN = '[hidden]'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, n) => same(item, b[n]))
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    return [...keys].every((key) => same(a[key], b[key]))
  }
  return false
}

/** A copy of a value with every secret field inside a group or list replaced by "[hidden]". */
function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SECRET_FIELDS.has(key) ? HIDDEN : withoutSecrets(item)]),
  )
}

/**
 * ADM-6: what changed between two versions of a record, field by field, for the audit log.
 * Ignores updatedAt. A secret field is recorded as "[hidden]" on both sides, so its value is never stored.
 */
export function diffDocs(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (IGNORED_FIELDS.has(key) || same(before[key], after[key])) continue
    changes[key] = SECRET_FIELDS.has(key)
      ? { from: HIDDEN, to: HIDDEN }
      : { from: withoutSecrets(before[key]), to: withoutSecrets(after[key]) }
  }
  return changes
}
