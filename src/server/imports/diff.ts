import { createHash } from 'node:crypto'

// B-5.6 (PRD ADM-2, AP-35): an import run's difference, as Person A's importer stores it on `import-runs.diff`
// (contract C10, team/contracts/importers.md section 2). The preview shows it; a person approves exactly what was
// shown (the fingerprint); an apply writes only the new and changed watches and never a conflict. Nothing is deleted.

export type FieldChange = { from: unknown; to: unknown }
export type DiffUpdate = { handle: string; fields: string[]; changes: Record<string, FieldChange> }
export type DiffConflict = { handle: string; reason: string; fields: string[]; existing?: string }
export type DiffRowsDiffer = { handle: string; collection: string; missing: number; different: number }

export type ImportDiff = {
  create: string[]
  update: DiffUpdate[]
  conflicts: DiffConflict[]
  unchanged: string[]
  missing: string[]
  rows_differ: DiffRowsDiffer[]
}

export const DIFF_KEYS = ['create', 'update', 'conflicts', 'unchanged', 'missing', 'rows_differ'] as const
export type DiffCounts = Record<(typeof DIFF_KEYS)[number], number>

export type Read<T> = { ok: true; value: T } | { ok: false; error: string }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const has = (record: Record<string, unknown>, key: string) => Object.hasOwn(record, key)

function readHandles(list: unknown, name: string): Read<string[]> {
  if (!Array.isArray(list)) return { ok: false, error: `${name} is not a list` }
  if (!list.every(isText)) return { ok: false, error: `${name} holds something that is not a handle` }
  return { ok: true, value: list }
}

function readUpdate(item: unknown): DiffUpdate | string {
  if (!isRecord(item) || !isText(item.handle)) return 'an update has no handle'
  const fields = readHandles(item.fields, `the fields of ${item.handle}`)
  if (!fields.ok) return fields.error
  if (!isRecord(item.changes)) return `the update of ${item.handle} has no changes`
  const changes: Record<string, FieldChange> = {}
  for (const [field, change] of Object.entries(item.changes)) {
    if (!isRecord(change) || !has(change, 'from') || !has(change, 'to')) return `the change of ${field} on ${item.handle} has no "from" and "to"`
    if (!fields.value.includes(field)) return `the update of ${item.handle} changes ${field} without naming it`
    changes[field] = { from: change.from, to: change.to }
  }
  return { handle: item.handle, fields: fields.value, changes }
}

function readConflict(item: unknown): DiffConflict | string {
  if (!isRecord(item) || !isText(item.handle)) return 'a conflict has no handle'
  if (!isText(item.reason)) return `the conflict on ${item.handle} has no reason`
  const fields = readHandles(item.fields, `the fields of the conflict on ${item.handle}`)
  if (!fields.ok) return fields.error
  if (has(item, 'existing') && !isText(item.existing)) return `the conflict on ${item.handle} names no existing record`
  return { handle: item.handle, reason: item.reason, fields: fields.value, ...(isText(item.existing) ? { existing: item.existing } : {}) }
}

function readRowsDiffer(item: unknown): DiffRowsDiffer | string {
  if (!isRecord(item) || !isText(item.handle) || !isText(item.collection)) return 'a related row has no handle or table'
  if (!isCount(item.missing) || !isCount(item.different)) return `the related rows of ${item.handle} are not counted in whole numbers`
  return { handle: item.handle, collection: item.collection, missing: item.missing, different: item.different }
}

function readList<T>(list: unknown, name: string, readItem: (item: unknown) => T | string): Read<T[]> {
  if (!Array.isArray(list)) return { ok: false, error: `${name} is not a list` }
  const out: T[] = []
  for (const item of list) {
    const read = readItem(item)
    if (typeof read === 'string') return { ok: false, error: read }
    out.push(read)
  }
  return { ok: true, value: out }
}

/**
 * Reads a stored difference strictly: the six lists of the contract and nothing else. A difference with a part this
 * screen cannot show is refused, so a person never approves something they were not shown.
 */
export function readDiff(value: unknown): Read<ImportDiff> {
  if (!isRecord(value)) return { ok: false, error: 'there is no difference' }
  const extra = Object.keys(value).filter((key) => !(DIFF_KEYS as readonly string[]).includes(key))
  if (extra.length > 0) return { ok: false, error: `it has parts this screen cannot show (${extra.join(', ')})` }
  const create = readHandles(value.create, 'create')
  if (!create.ok) return create
  const update = readList(value.update, 'update', readUpdate)
  if (!update.ok) return update
  const conflicts = readList(value.conflicts, 'conflicts', readConflict)
  if (!conflicts.ok) return conflicts
  const unchanged = readHandles(value.unchanged, 'unchanged')
  if (!unchanged.ok) return unchanged
  const missing = readHandles(value.missing, 'missing')
  if (!missing.ok) return missing
  const rowsDiffer = readList(value.rows_differ, 'rows_differ', readRowsDiffer)
  if (!rowsDiffer.ok) return rowsDiffer
  return {
    ok: true,
    value: { create: create.value, update: update.value, conflicts: conflicts.value, unchanged: unchanged.value, missing: missing.value, rows_differ: rowsDiffer.value },
  }
}

export const countDiff = (diff: ImportDiff): DiffCounts =>
  Object.fromEntries(DIFF_KEYS.map((key) => [key, diff[key].length])) as DiffCounts

/** JSON with the keys of every object sorted, so the same difference always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/** The sha-256 of the difference a person saw. Approve takes it back and refuses when the stored one differs. */
export const diffFingerprint = (diff: ImportDiff): string => createHash('sha256').update(canonical(diff)).digest('hex')

/** True when two stored values are the same JSON, whatever the order of their keys. */
export const sameJson = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)

export type ApplyPlan = {
  create: string[]
  update: DiffUpdate[]
  /** Shown in the preview and never written: a conflict, a watch no longer on the source, a related row that differs. */
  leftAlone: { conflicts: string[]; missing: string[]; rowsDiffer: string[] }
}

/**
 * What an apply of an approved run may write: the new and the changed watches, minus every handle that is in
 * conflict (a conflict is shown, not overwritten). Nothing is deleted.
 */
export function applyPlan(diff: ImportDiff): ApplyPlan {
  const conflicted = new Set(diff.conflicts.map((c) => c.handle))
  return {
    create: diff.create.filter((handle) => !conflicted.has(handle)),
    update: diff.update.filter((u) => !conflicted.has(u.handle)),
    leftAlone: { conflicts: [...conflicted], missing: [...diff.missing], rowsDiffer: [...new Set(diff.rows_differ.map((r) => r.handle))] },
  }
}
