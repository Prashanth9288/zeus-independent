import { APIError, type Payload } from 'payload'

import { IMPORT_APPROVAL, type ImportApprovalMarker } from '../../collections/ImportRuns'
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

    async approve(id, updatedAt, fingerprint, caller: ImportCaller) {
      // As the person, with the table's own access rules and hooks, so the audit log records who approved. The
      // table's rule (onlyAPersonApproves) checks, inside this save, that the row is still 'pending_approval' at the
      // version read and holds the difference of this fingerprint; it answers 409 when not.
      const marker: ImportApprovalMarker = { fingerprint, updatedAt }
      try {
        await payload.update({
          collection: 'import-runs',
          id,
          data: { status: 'approved' },
          user: caller as never,
          overrideAccess: false,
          depth: 0,
          context: { [IMPORT_APPROVAL]: marker },
        })
        return true
      } catch (error) {
        if (error instanceof APIError && error.status === 409) return false
        throw error
      }
    },
  }
}
