import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionConfig,
  Field,
  Plugin,
  PayloadRequest,
} from 'payload'

import { diffDocs } from '../domain/rules/diff'

// B-1.7 (PRD ADM-6): the audit log as a Payload plugin, so no collection file is edited. It adds an afterChange and
// an afterDelete hook to every editable table (Person A's included, whatever registry it comes from) except the log
// itself and Payload's own tables. Each hook writes one audit-events row in the same request (and so the same
// database transaction) as the save: if the row cannot be written, the save fails too.

export const AUDIT_SLUG = 'audit-events'
type Doc = Record<string, unknown>

// Record bookkeeping that is not a change anybody made: the row's own id and timestamps.
const BOOKKEEPING = new Set(['id', 'createdAt', 'updatedAt'])

const isObject = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value)
const idOf = (value: unknown): unknown => (isObject(value) && 'id' in value ? value.id : value)

/** One link value as stored: a populated record becomes its id; a polymorphic link keeps relationTo. */
function linkAsId(value: unknown, polymorphic: boolean): unknown {
  if (polymorphic && isObject(value) && 'relationTo' in value) return { ...value, value: idOf(value.value) }
  return idOf(value)
}

/**
 * A copy of a record in which every relationship and upload value is the linked record's id, at any depth (groups,
 * arrays, blocks, rows, collapsibles and tabs), and join fields (read from other tables) and hidden fields are left
 * out. A save that returns a linked record populated must not look like a change of that link. Hidden fields (the
 * sign-in fields of Users: hash, salt, login attempts, reset tokens, ...) are read for the record before a save but
 * not after it, so keeping them would report a change nobody made; they are never shown to anyone anyway.
 */
export function linksAsIds(fields: readonly Field[], data: unknown): unknown {
  if (!isObject(data)) return data
  const out: Doc = { ...data }
  for (const field of fields) {
    const f = field as Field & { name?: string; fields?: Field[]; hasMany?: boolean; relationTo?: unknown; hidden?: boolean }
    if (f.type === 'tabs') {
      for (const tab of (field as { tabs: { name?: string; fields: Field[] }[] }).tabs) {
        if (tab.name) out[tab.name] = linksAsIds(tab.fields, out[tab.name])
        else Object.assign(out, linksAsIds(tab.fields, out))
      }
      continue
    }
    if (!f.name) {
      // row, collapsible and an unnamed group lay out fields that sit on this same level.
      if (f.fields) Object.assign(out, linksAsIds(f.fields, out))
      continue
    }
    if (!(f.name in out)) continue
    const value = out[f.name]
    if (f.type === 'join' || f.hidden === true) delete out[f.name]
    else if (f.type === 'relationship' || f.type === 'upload') {
      const polymorphic = Array.isArray(f.relationTo)
      out[f.name] = Array.isArray(value) ? value.map((item) => linkAsId(item, polymorphic)) : linkAsId(value, polymorphic)
    } else if (f.type === 'group' && f.fields) out[f.name] = linksAsIds(f.fields, value)
    else if (f.type === 'array' && f.fields && Array.isArray(value)) out[f.name] = value.map((row) => linksAsIds(f.fields!, row))
    else if (f.type === 'blocks' && Array.isArray(value)) {
      const blocks = (field as { blocks: { slug: string; fields: Field[] }[] }).blocks
      out[f.name] = value.map((row) => {
        const block = isObject(row) ? blocks.find((b) => b.slug === row.blockType) : undefined
        return block ? linksAsIds(block.fields, row) : row
      })
    }
  }
  return out
}

function stored(fields: readonly Field[], doc: unknown): Doc {
  const plain = linksAsIds(fields, doc)
  if (!isObject(plain)) return {}
  return Object.fromEntries(Object.entries(plain).filter(([key]) => !BOOKKEEPING.has(key)))
}

/**
 * B-6.12: the changes with every value of a field marked custom.personal (a visitor's name, number or email) replaced
 * by '[personal]', and an empty side kept empty. Nobody can delete an audit row, so a personal value copied into one
 * would outlive the retention job. Masked after the comparison, so a change is still recorded as a change. Top-level
 * fields only: no table keeps a personal field inside a group or an array.
 */
export function maskPersonal(
  fields: readonly Field[],
  changes: Record<string, { from: unknown; to: unknown }>,
): Record<string, { from: unknown; to: unknown }> {
  const personal = new Set(
    fields
      .filter((field) => 'name' in field && (field as { custom?: { personal?: unknown } }).custom?.personal === true)
      .map((field) => (field as { name: string }).name),
  )
  if (personal.size === 0) return changes
  const mask = (value: unknown) => (value === null || value === undefined ? value : '[personal]')
  return Object.fromEntries(
    Object.entries(changes).map(([key, change]) =>
      personal.has(key) ? [key, { from: mask(change.from), to: mask(change.to) }] : [key, change],
    ),
  )
}

/** The same keys as `doc`, every value null: the empty side of a create or a delete. */
const emptyLike = (doc: Doc): Doc => Object.fromEntries(Object.keys(doc).map((key) => [key, null]))

async function record(
  req: PayloadRequest,
  entity: string,
  entityId: unknown,
  action: 'create' | 'update' | 'delete',
  changes: Record<string, { from: unknown; to: unknown }>,
): Promise<void> {
  if (action === 'update' && Object.keys(changes).length === 0) return
  const email = (req.user as { email?: unknown } | null | undefined)?.email
  await req.payload.create({
    collection: AUDIT_SLUG as never,
    data: {
      entity,
      entityId: String(entityId),
      action,
      userEmail: typeof email === 'string' ? email : null,
      changes,
    } as never,
    // Same request, so the same transaction as the save. Only this hook may write the log (its access says nobody).
    req,
    overrideAccess: true,
    depth: 0,
  })
}

/**
 * Whether this save changed a person's password. The password is not in the hook's data and its hash is a hidden
 * field, so the stored hash is read again (same request, same transaction) and compared with the one before the save.
 * Only the fact is recorded, never either hash.
 */
async function passwordChanged(req: PayloadRequest, slug: string, id: unknown, previousDoc: unknown): Promise<boolean> {
  if (!isObject(previousDoc) || typeof previousDoc.hash !== 'string') return false
  const now = await req.payload.findByID({
    collection: slug as never,
    id: id as never,
    req,
    overrideAccess: true,
    showHiddenFields: true,
    depth: 0,
  })
  return (now as Doc).hash !== previousDoc.hash
}

export const auditAfterChange: CollectionAfterChangeHook = async ({ collection, doc, previousDoc, operation, req }) => {
  const after = stored(collection.fields, doc)
  if (operation === 'create') {
    await record(req, collection.slug, doc.id, 'create', maskPersonal(collection.fields, diffDocs(emptyLike(after), after)))
  } else {
    const changes = maskPersonal(collection.fields, diffDocs(stored(collection.fields, previousDoc), after))
    if (collection.auth && (await passwordChanged(req, collection.slug, doc.id, previousDoc)))
      changes.password = { from: '[hidden]', to: '[hidden]' }
    await record(req, collection.slug, doc.id, 'update', changes)
  }
  return doc
}

export const auditAfterDelete: CollectionAfterDeleteHook = async ({ collection, doc, id, req }) => {
  const before = stored(collection.fields, doc)
  await record(req, collection.slug, doc?.id ?? id, 'delete', maskPersonal(collection.fields, diffDocs(before, emptyLike(before))))
  return doc
}

// B-5.4: a table written only by a server job, never by a person, opts out with custom.audit === false (link-checks:
// one row per address, changed every day, would bury the change history). Only an explicit false opts out.
const audited = (collection: CollectionConfig): boolean =>
  collection.slug !== AUDIT_SLUG && !collection.slug.startsWith('payload-') && collection.custom?.audit !== false

/** The plugin: every editable table gets both hooks after its own; the collection objects passed in are not changed. */
export const auditPlugin: Plugin = (config) => ({
  ...config,
  collections: (config.collections ?? []).map((collection) =>
    audited(collection)
      ? {
          ...collection,
          hooks: {
            ...collection.hooks,
            afterChange: [...(collection.hooks?.afterChange ?? []), auditAfterChange],
            afterDelete: [...(collection.hooks?.afterDelete ?? []), auditAfterDelete],
          },
        }
      : collection,
  ),
})
