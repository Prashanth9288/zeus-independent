/**
 * B-2.13 (PRD PUB-6): which watches are versions of one model. A group is proposed only where the stored data proves
 * it: the same brand, the same collection (of that brand) and the same model name. Every other watch is listed as
 * unresolved, with its reason, for an editor or the owner. Nothing is guessed and nothing is written: this module only
 * reads and reports, and a person sets `modelKey` on each approved group in the admin. getWatchPage (src/server/queries)
 * then lists the other active watches with the same brand and modelKey as "Other versions of this model".
 *
 * The model name is the watch's title: the watches table has no other model-name field (team/contracts/data-model.md).
 * Titles are compared after Unicode normalisation, trimming, collapsing spaces and folding case, and nothing else: no
 * word is dropped and no near-match counts, so "Heritage 42" and "Heritage" are two models until a person says not.
 *
 * Proposed key (the value a person types into modelKey): `<collection handle>--<model name as a slug>`. Collection
 * handles are unique and already start with the brand, so the key is unique across brands.
 */

export type WatchRow = {
  id: number
  handle: string
  status: string
  brandId: number
  brandHandle: string | null
  collectionId: number | null
  collectionHandle: string | null
  /** The brand the watch's collection belongs to; a collection of another brand proves nothing. */
  collectionBrandId: number | null
  title: string | null
  reference: string | null
  modelKey: string | null
}

export type GroupedWatch = { handle: string; reference: string | null; status: string; modelKey: string | null }

export type ProposedGroup = {
  proposedKey: string
  brandId: number
  brandHandle: string
  collectionHandle: string
  modelName: string
  watches: GroupedWatch[]
  /** The modelKeys the group's watches carry today, without duplicates; empty when none has one. */
  existingKeys: string[]
  /**
   * A person approved this group before: every watch carries one and the same key (the proposed one or a key typed by
   * hand) and no other watch of the brand carries it.
   */
  alreadyApproved: boolean
  /** Reasons a person must look before approving. Empty when the group is clean. */
  needsAttention: string[]
}

export type UnresolvedWatch = { handle: string; reason: string }

export type Proposal = {
  groups: ProposedGroup[]
  unresolved: UnresolvedWatch[]
  counts: { watches: number; grouped: number; groups: number; alreadyApproved: number; needsAttention: number; unresolved: number }
}

const NO_OTHER = 'no other watch of this brand, collection and model name'

/** The model name as compared: Unicode NFC, trimmed, spaces collapsed, lower case. Null for an empty title. */
export function modelNameOf(title: string | null | undefined): string | null {
  const name = (title ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
  return name === '' ? null : name
}

function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const plainReference = (reference: string | null) => {
  const value = (reference ?? '').trim().toLowerCase()
  return value === '' ? null : value
}

const unique = <T>(values: T[]) => [...new Set(values)]

export function proposeModelGroups(rows: readonly WatchRow[]): Proposal {
  const unresolved: UnresolvedWatch[] = []
  const buckets = new Map<string, { rows: WatchRow[]; modelName: string; collectionHandle: string; brandHandle: string }>()

  for (const row of rows) {
    const modelName = modelNameOf(row.title)
    let reason: string | null = null
    if (row.collectionId == null || !row.collectionHandle) reason = 'no collection'
    else if (row.collectionBrandId !== row.brandId) reason = 'its collection belongs to another brand'
    else if (!modelName) reason = 'no model name (empty title)'
    else if (slug(modelName) === '') reason = 'its model name has no letter or digit to make a key from'
    if (reason) {
      unresolved.push({ handle: row.handle, reason })
      continue
    }
    // Ids, not handles, decide the bucket; the model name is the folded title.
    const bucketKey = JSON.stringify([row.brandId, row.collectionId, modelName])
    const bucket = buckets.get(bucketKey) ?? { rows: [], modelName: modelName!, collectionHandle: row.collectionHandle!, brandHandle: row.brandHandle ?? '' }
    bucket.rows.push(row)
    buckets.set(bucketKey, bucket)
  }

  const groups: ProposedGroup[] = []
  const groupedIds = new Set<number>()
  for (const bucket of buckets.values()) {
    if (bucket.rows.length < 2) {
      unresolved.push({ handle: bucket.rows[0].handle, reason: NO_OTHER })
      continue
    }
    for (const row of bucket.rows) groupedIds.add(row.id)
    const proposedKey = `${bucket.collectionHandle}--${slug(bucket.modelName)}`
    const existingKeys = unique(bucket.rows.map((r) => r.modelKey).filter((k): k is string => !!k))
    groups.push({
      proposedKey,
      brandId: bucket.rows[0].brandId,
      brandHandle: bucket.brandHandle,
      collectionHandle: bucket.collectionHandle,
      modelName: bucket.modelName,
      watches: bucket.rows.map((r) => ({ handle: r.handle, reference: r.reference, status: r.status, modelKey: r.modelKey })),
      existingKeys,
      alreadyApproved: false,
      needsAttention: [],
    })
  }

  // Checks that need every group and every watch.
  const keyCount = new Map<string, number>()
  for (const group of groups) keyCount.set(group.proposedKey, (keyCount.get(group.proposedKey) ?? 0) + 1)
  for (const group of groups) {
    const members = new Set(group.watches.map((w) => w.handle))
    const outside = rows.filter((r) => !members.has(r.handle))
    const attention = group.needsAttention
    if (group.existingKeys.length > 1) attention.push(`its watches already carry different modelKeys: ${group.existingKeys.join(', ')}`)
    for (const key of group.existingKeys) {
      const others = outside.filter((r) => r.modelKey === key && r.brandId === group.brandId)
      if (others.length > 0) attention.push(`modelKey ${key} is also set on a watch outside this group: ${others.map((r) => r.handle).join(', ')}`)
    }
    const takers = outside.filter((r) => r.modelKey === group.proposedKey)
    if (takers.length > 0 && !group.existingKeys.includes(group.proposedKey)) {
      attention.push(`the proposed key is already set on a watch outside this group: ${takers.map((r) => r.handle).join(', ')}`)
    }
    if ((keyCount.get(group.proposedKey) ?? 0) > 1) attention.push('another group would get the same proposed key')
    const shared = group.existingKeys.length === 1 && group.watches.every((w) => w.modelKey === group.existingKeys[0])
    group.alreadyApproved = shared && !outside.some((r) => r.brandId === group.brandId && r.modelKey === group.existingKeys[0])
    const references = group.watches.map((w) => plainReference(w.reference))
    for (const reference of unique(references.filter((r): r is string => r !== null))) {
      if (references.filter((r) => r === reference).length > 1) attention.push(`two or more watches share the reference ${reference}`)
    }
    const noReference = group.watches.filter((w) => plainReference(w.reference) === null)
    if (noReference.length > 0) attention.push(`a watch has no reference to tell it apart: ${noReference.map((w) => w.handle).join(', ')}`)
  }

  return {
    groups,
    unresolved,
    counts: {
      watches: rows.length,
      grouped: groupedIds.size,
      groups: groups.length,
      alreadyApproved: groups.filter((g) => g.alreadyApproved).length,
      needsAttention: groups.filter((g) => g.needsAttention.length > 0).length,
      unresolved: unresolved.length,
    },
  }
}

/** The one statement the proposal runs. It reads three catalogue tables and nothing else (no users, no keys). */
export const WATCH_ROWS_SQL = `SELECT w.id, w.handle, w.status::text AS status, w.brand_id, b.handle AS brand_handle,
  w.watch_collection_id AS collection_id, c.handle AS collection_handle, c.brand_id AS collection_brand_id,
  w.title, w.reference, w.model_key
FROM watches w
JOIN brands b ON b.id = w.brand_id
LEFT JOIN watch_collections c ON c.id = w.watch_collection_id
ORDER BY b.handle, c.handle NULLS LAST, w.handle`

type Row = Record<string, unknown>
export type SqlClient = { query: (sql: string) => Promise<{ rows: Row[] }> }

const text = (value: unknown) => (value == null ? null : String(value))
const num = (value: unknown) => (value == null ? null : Number(value))

/** Reads every watch inside a READ ONLY transaction, which Postgres itself enforces, and always ends it. */
export async function readWatchRows(client: SqlClient): Promise<WatchRow[]> {
  await client.query('BEGIN TRANSACTION READ ONLY')
  try {
    const { rows } = await client.query(WATCH_ROWS_SQL)
    return rows.map((r) => ({
      id: Number(r.id),
      handle: String(r.handle),
      status: String(r.status),
      brandId: Number(r.brand_id),
      brandHandle: text(r.brand_handle),
      collectionId: num(r.collection_id),
      collectionHandle: text(r.collection_handle),
      collectionBrandId: num(r.collection_brand_id),
      title: text(r.title),
      reference: text(r.reference),
      modelKey: text(r.model_key),
    }))
  } finally {
    // A failed ROLLBACK must not hide the error of the read itself; the session closes right after anyway.
    await client.query('ROLLBACK').catch(() => {})
  }
}

/** Text for one table cell: one line, and no character Markdown would read as a link, an image, HTML or a column. */
const cell = (value: string | null | undefined) =>
  (value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_[\]()<>!|#]/g, (mark) => `\\${mark}`)

/** The proposal as a Markdown report for the person who approves it. */
export function renderReport(proposal: Proposal, meta: { generatedAt: string; database: string }): string {
  const { counts } = proposal
  const lines = [
    '# Model-group proposal (B-2.13)',
    '',
    `Generated ${meta.generatedAt} from the ${meta.database} database.`,
    '',
    'Proposal only: nothing was written to the database. A person approves each group by setting the proposed key',
    'as `modelKey` on its watches in the admin; a group with a note needs a look first. Unresolved watches keep an',
    'empty modelKey unless a person groups them by hand.',
    '',
    '| Count | Number |',
    '|---|---|',
    `| Watches read | ${counts.watches} |`,
    `| Proposed groups | ${counts.groups} |`,
    `| Watches in a proposed group | ${counts.grouped} |`,
    `| Groups already approved (every watch carries the key) | ${counts.alreadyApproved} |`,
    `| Groups that need a look | ${counts.needsAttention} |`,
    `| Unresolved watches | ${counts.unresolved} |`,
    '',
    '## Proposed groups',
    '',
  ]
  for (const group of proposal.groups) {
    lines.push(`### ${cell(group.proposedKey)}`, '')
    lines.push(`Brand ${cell(group.brandHandle)}, collection ${cell(group.collectionHandle)}, model name "${cell(group.modelName)}".`)
    lines.push(group.alreadyApproved ? 'Already approved.' : 'Not approved yet.', '')
    for (const note of group.needsAttention) lines.push(`- Needs a look: ${cell(note)}`)
    if (group.needsAttention.length > 0) lines.push('')
    lines.push('| Watch | Reference | Status | modelKey now |', '|---|---|---|---|')
    for (const w of group.watches) lines.push(`| ${cell(w.handle)} | ${cell(w.reference)} | ${cell(w.status)} | ${cell(w.modelKey)} |`)
    lines.push('')
  }
  if (proposal.groups.length === 0) lines.push('None.', '')
  lines.push('## Unresolved watches', '', '| Watch | Why no group is proposed |', '|---|---|')
  for (const u of proposal.unresolved) lines.push(`| ${cell(u.handle)} | ${cell(u.reason)} |`)
  lines.push('')
  return lines.join('\n')
}
