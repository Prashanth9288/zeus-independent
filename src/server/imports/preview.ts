import { countDiff, type DiffCounts, diffFingerprint, type ImportDiff, readDiff } from './diff'

// B-5.6 (PRD ADM-2): what the import preview shows of one run. Built on the server from the stored row, so the screen
// and the approve route judge the same difference.

/** One `import-runs` row as the routes read it (depth 1: the brand and the source come with their names). */
export type ImportRunRow = {
  id: number
  status: string
  diff: unknown
  brand: unknown
  source: unknown
  startedAt: string | null
  finishedAt: string | null
  /** Approve changes the row only if it is still this version (another write in between makes it refuse). */
  updatedAt: string
}

export type ImportPreviewData = {
  run: { id: number; status: string; brand: string | null; source: string | null; startedAt: string | null; finishedAt: string | null }
  diff: ImportDiff | null
  counts: DiffCounts | null
  /** The sha-256 of `diff`; the approve route takes it back. */
  fingerprint: string | null
  /** Why a stored difference cannot be shown; null when there is nothing wrong. */
  problem: string | null
  /** True only for a run that waits for approval and whose difference can be shown in full. */
  canApprove: boolean
}

const nameOf = (value: unknown): string | null =>
  typeof value === 'object' && value !== null && typeof (value as { name?: unknown }).name === 'string' ? (value as { name: string }).name : null

// A run that is still collecting, stopped at a check or failed may have no difference yet; that is not a problem.
const NEEDS_A_DIFF = new Set(['pending_approval', 'approved', 'applied'])

export function buildPreview(row: ImportRunRow): ImportPreviewData {
  const run = {
    id: row.id,
    status: row.status,
    brand: nameOf(row.brand),
    source: nameOf(row.source),
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
  }
  if (row.diff === null || row.diff === undefined) {
    const problem = NEEDS_A_DIFF.has(row.status) ? 'This run has no difference stored, so there is nothing to approve.' : null
    return { run, diff: null, counts: null, fingerprint: null, problem, canApprove: false }
  }
  const read = readDiff(row.diff)
  if (!read.ok) {
    return { run, diff: null, counts: null, fingerprint: null, problem: `The difference cannot be read: ${read.error}.`, canApprove: false }
  }
  return {
    run,
    diff: read.value,
    counts: countDiff(read.value),
    fingerprint: diffFingerprint(read.value),
    problem: null,
    canApprove: row.status === 'pending_approval',
  }
}
