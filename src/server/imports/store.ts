import type { Payload, Where } from 'payload'

import type { ImportCaller, ImportStore } from './handle-imports'
import type { ImportRunRow } from './preview'

// B-5.6: the import routes' reads and writes on the real `import-runs` table.

export function payloadImportStore(payload: Payload): ImportStore {
  return {
    async findRun(id) {
      const { docs } = await payload.find({ collection: 'import-runs', where: { id: { equals: id } }, depth: 1, limit: 1, pagination: false })
      const doc = docs[0]
      if (!doc) return null
      const row: ImportRunRow = {
        id: doc.id,
        status: doc.status,
        diff: doc.diff ?? null,
        brand: doc.brand ?? null,
        source: doc.source ?? null,
        startedAt: doc.startedAt ?? null,
        finishedAt: doc.finishedAt ?? null,
        updatedAt: doc.updatedAt,
      }
      return row
    },

    async approve(id, updatedAt, caller: ImportCaller) {
      // As the person, with the table's own access rules and hooks (only a person sets 'approved', and only from
      // 'pending_approval'), so the audit log records who approved. The row must still be the version that was read.
      const where: Where = { and: [{ id: { equals: id } }, { status: { equals: 'pending_approval' } }, { updatedAt: { equals: updatedAt } }] }
      const { docs, errors } = await payload.update({
        collection: 'import-runs',
        where,
        data: { status: 'approved' },
        user: caller as never,
        overrideAccess: false,
        depth: 0,
      })
      if (errors.length > 0) throw new Error(`the run could not be approved: ${errors.map((e) => e.message).join('; ')}`)
      return docs.length === 1
    },
  }
}
