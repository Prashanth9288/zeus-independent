import { expect, it } from 'vitest'

import { can } from '@/access/roles'

// B-1.5: who writes the exchange rates (owner and the importer, never an editor or sales) and the source list the
// importers obey (owner and editor, never the importer itself or sales).
it.each([
  ['owner', true, true],
  ['editor', false, true],
  ['sales', false, false],
  ['system', true, false],
] as const)('%s: rates:write %s, sources:write %s', (role, rates, sources) => {
  expect(can(role, 'rates:write')).toBe(rates)
  expect(can(role, 'sources:write')).toBe(sources)
})
