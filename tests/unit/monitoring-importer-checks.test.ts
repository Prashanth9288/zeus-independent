import { describe, expect, it, vi } from 'vitest'

import { importerChecks } from '@/server/importer-alerts'
import { createChecks } from '@/server/monitoring/checks'

// B-5.7 (contract C7): the daily run also calls Person A's importer checks (A-5.7). Nothing here opens a database:
// a check only reads when its run() is called, and no run() is called.
vi.mock('payload', () => ({ getPayload: () => Promise.reject(new Error('no database in a unit test')) }))

const deps = {
  listPhotos: async () => [],
  probe: async () => ({ ok: true, status: 200 }),
  countClicks: async () => 0,
  baselinePerDay: 10,
}

describe('checks.ts registers the importer checks (B-5.7)', () => {
  it('lists the photo-address and click checks first, then every importer check, by name', () => {
    expect(createChecks(deps).map((c) => c.name)).toEqual([
      'photo-addresses',
      'enquiry-clicks',
      ...importerChecks.map((c) => c.name),
    ])
  })

  it('the importer checks are the three of A-5.7: failed or blocked runs, the daily quota and blocked market lookups', () => {
    expect(importerChecks.map((c) => c.name)).toEqual(['importer-runs', 'importer-quota', 'importer-market'])
  })

  it('registers the same check objects, so an alert still goes out only through sendAlert()', () => {
    const listed = createChecks(deps)
    for (const check of importerChecks) expect(listed).toContain(check)
  })
})
