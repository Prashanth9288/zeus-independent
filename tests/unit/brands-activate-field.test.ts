import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Field } from 'payload'
import { describe, expect, it } from 'vitest'

import { Brands } from '@/collections/Brands'

// Issue #32 (from Person A, after #31): the Activate brand panel sat in Payload's document-controls row, which is a
// fixed 44 px high, so on a phone it covered "Last Modified" and the Handle label. It is now the first field of the
// form (a ui field, the same pattern as ImportRuns' preview), where it pushes the fields down at every width.
const BUTTON = '/components/admin/ActivateBrandButton#ActivateBrandButton'

type UiField = Extract<Field, { type: 'ui' }>

describe('Activate brand button placement (issue #32)', () => {
  it('is no longer in the document-controls row', () => {
    const controls = Brands.admin?.components?.edit?.beforeDocumentControls ?? []
    expect(controls).not.toContain(BUTTON)
  })

  it('is the first field of the brand form, a ui field wired by its path only (contract C8)', () => {
    const first = Brands.fields[0] as UiField
    expect(first.type).toBe('ui')
    expect(first.name).toBe('activateBrand')
    expect(first.admin?.components?.Field).toBe(BUTTON)
  })

  it('is wired exactly once, so the button never shows twice', () => {
    const asText = JSON.stringify(Brands)
    expect(asText.split(BUTTON).length - 1).toBe(1)
  })

  it('stores nothing: every other field keeps its place and no other ui field was added', () => {
    const names = Brands.fields.map((f) => ('name' in f ? f.name : f.type))
    expect(names.slice(1, 4)).toEqual(['handle', 'sourceHandle', 'name'])
    expect(Brands.fields.filter((f) => f.type === 'ui')).toHaveLength(1)
  })

  it('the import map still knows the component, so the admin can load it', () => {
    const importMap = readFileSync(join(process.cwd(), 'src/app/(payload)/admin/importMap.js'), 'utf8')
    expect(importMap).toContain(`"${BUTTON}"`)
  })
})
