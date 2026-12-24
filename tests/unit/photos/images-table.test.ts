// A-1.7: the photos table is finished: the link check runs on save, and the two admin components are registered on it
// by file path (contract C8). The field list is pinned in tests/unit/pages/stand-ins.test.ts and does not change.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { Images } from '@/collections/Images'
import { collectionsA } from '@/collections/registry-a'
import { checkImageLink } from '@/hooks/check-image-link'

const root = process.cwd()

describe('the photos table', () => {
  it('checks the photo link before it saves, through the one hook of src/hooks/check-image-link.ts', () => {
    expect(Images.hooks?.beforeChange).toEqual([checkImageLink])
  })

  it('is in Person A\'s list, which Person B\'s index joins', () => {
    expect(collectionsA).toEqual([Images])
  })

  it('has no delete for anyone, and no upload of its own (pixels are never stored)', async () => {
    expect(await Images.access?.delete?.({ req: { user: { role: 'owner' } } } as never)).toBe(false)
    expect(Images.upload).toBeFalsy()
  })

  describe('admin components, registered by file path', () => {
    // The Take down button sits in the control row. The upload panel is a field in the form since A-2.7: it is far taller
    // than that 44 px row (the overlap A-1.14 found with the Activate button).
    const controls = Images.admin?.components?.edit?.beforeDocumentControls ?? []
    const upload = Images.fields.find((field) => 'name' in field && field.name === 'photoUploader')
    const registered = [...controls, upload?.type === 'ui' ? upload.admin?.components?.Field : undefined]

    it.each(['TakeDownButton', 'PhotoUploader'])('%s is registered as a path inside src/, naming its export', (name) => {
      const path = `/components/admin/${name}#${name}`
      expect(registered).toContain(path)
      // Payload resolves the path from src/ (importMap baseDir in payload.config.ts), so the file must be there ...
      const file = join(root, 'src', 'components', 'admin', `${name}.tsx`)
      expect(existsSync(file)).toBe(true)
      // ... and must export the name the path asks for.
      expect(readFileSync(file, 'utf8')).toMatch(new RegExp(`export function ${name}\\b`))
    })

    it('registers nothing else', () => {
      expect(controls).toEqual(['/components/admin/TakeDownButton#TakeDownButton'])
      expect(Images.fields.filter((field) => field.type === 'ui')).toHaveLength(1)
    })

    it('draws the upload panel in the form, with no column of its own in the list', () => {
      expect(upload).toMatchObject({ type: 'ui', admin: { disableListColumn: true } })
    })
  })
})
