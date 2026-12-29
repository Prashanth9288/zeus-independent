// A-1.7: the photos table is finished: the link check runs on save, and the two admin components are registered on it
// by file path (contract C8). The field list is pinned in tests/unit/pages/stand-ins.test.ts and does not change.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { Images } from '@/collections/Images'
import { collectionsA } from '@/collections/registry-a'
import { checkImageLink } from '@/hooks/check-image-link'
import { clearAgain } from '@/server/photos/clear-again'

const root = process.cwd()

describe('the photos table', () => {
  it('checks the photo link before it saves, and puts a changed photo back to not cleared', () => {
    expect(Images.hooks?.beforeChange).toEqual([checkImageLink, clearAgain])
  })

  it('is in Person A\'s list, which Person B\'s index joins', () => {
    expect(collectionsA).toEqual([Images])
  })

  it('has no delete for anyone, and no upload of its own (pixels are never stored)', async () => {
    expect(await Images.access?.delete?.({ req: { user: { role: 'owner' } } } as never)).toBe(false)
    expect(Images.upload).toBeFalsy()
  })

  // Issue 120: Payload drops a value this refuses, so the default (create) or the stored value (update) stays.
  describe('who may set the permission', () => {
    const permission = Images.fields.find((field) => 'name' in field && field.name === 'permission') as {
      access?: { create?: (args: never) => boolean; update?: (args: never) => boolean }
    }
    const create = (role: string, value: string) =>
      permission.access?.create?.({ req: { user: { role } }, siblingData: { permission: value } } as never)
    const update = (role: string, from: string, to?: string) =>
      permission.access?.update?.({ req: { user: { role } }, doc: { permission: from }, siblingData: { permission: to } } as never)
    const states = ['public_credited', 'cleared', 'not_cleared', 'removed_on_request']

    it('the owner sets any state, a photo that was taken down included', () => {
      for (const from of states) for (const to of states) expect(update('owner', from, to), `${from} to ${to}`).toBe(true)
      for (const to of states) expect(create('owner', to), to).toBe(true)
    })

    it.each(['editor', 'system'])('the %s never puts a photo on a page', (role) => {
      for (const to of ['public_credited', 'cleared']) {
        expect(create(role, to), `a new one, ${to}`).toBe(false)
        for (const from of states) expect(update(role, from, to), `${from} to ${to}`).toBe(false)
      }
    })

    it('the editor takes a photo down or hides it, and the system account only hides it', () => {
      expect(update('editor', 'cleared', 'removed_on_request')).toBe(true)
      expect(update('system', 'cleared', 'removed_on_request')).toBe(false)
      for (const role of ['editor', 'system']) expect(update(role, 'cleared', 'not_cleared'), role).toBe(true)
    })

    it.each(['editor', 'system', 'sales'])('the %s changes nothing on a photo that was taken down', (role) => {
      for (const to of states) expect(update(role, 'removed_on_request', to), to).toBe(false)
    })

    it('the form shows the field as read only to an editor: no new value is known when the form asks', () => {
      expect(update('editor', 'cleared')).toBe(false)
      expect(permission.access?.update?.({ req: { user: { role: 'editor' } } } as never)).toBe(false)
    })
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
