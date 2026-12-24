// A-1.7: takeDownPhoto sets permission removed_on_request and keeps the record (rule R9, PRD ADM-3).
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import { isPhotoVisible } from '@/domain/rules/image-rights'
import { canTakeDownPhotos, takeDownPhoto, type PhotoDoc, type PhotosPayload } from '@/server/photos/take-down'

type Role = 'owner' | 'editor' | 'sales' | 'system'
const caller = (role: Role | null = 'editor') => ({ id: 7, email: 'staff@example.test', role })

function fakePayload(docs: Record<string, PhotoDoc>) {
  const stored = new Map(Object.entries(docs).map(([id, doc]) => [id, { ...doc }]))
  const findByID = vi.fn(async ({ id }: { id: number | string }) => stored.get(String(id)) ?? null)
  const update = vi.fn(async ({ id, data }: { id: number | string; data: Partial<PhotoDoc> }) => {
    const current = stored.get(String(id))
    if (!current) throw new Error('no such photo')
    Object.assign(current, data)
    return current
  })
  return { payload: { findByID, update } as unknown as PhotosPayload, findByID, update, stored }
}

const shown: PhotoDoc = { id: 1, permission: 'public_credited', url: 'https://cdn.shopify.com/a.jpg', credit: 'Studio', sourceUrl: 'https://example.com/a' }

describe('canTakeDownPhotos', () => {
  it.each<[Role | null | undefined, boolean]>([
    ['owner', true],
    ['editor', true],
    ['sales', false],
    ['system', false],
    [null, false],
    [undefined, false],
  ])('role %s -> %s', (role, expected) => {
    expect(canTakeDownPhotos(role)).toBe(expected)
  })

  it('refuses a role that does not exist', () => {
    expect(canTakeDownPhotos('admin' as never)).toBe(false)
  })
})

describe('takeDownPhoto', () => {
  it('sets permission to removed_on_request, changes nothing else and keeps the record', async () => {
    const { payload, update, stored } = fakePayload({ '1': shown })
    const result = await takeDownPhoto(payload, 1, caller('editor'))
    expect(result).toEqual({ ok: true, status: 'removed' })
    expect(update).toHaveBeenCalledOnce()
    const args = update.mock.calls[0][0] as unknown as Record<string, unknown>
    expect(args.collection).toBe('images')
    expect(args.id).toBe(1)
    expect(args.data).toEqual({ permission: 'removed_on_request' })
    expect(stored.get('1')).toEqual({ ...shown, permission: 'removed_on_request' })
  })

  it('hides the photo: it no longer passes the visibility rule (R9)', async () => {
    const { payload, stored } = fakePayload({ '1': shown })
    const before = stored.get('1') as PhotoDoc & { credit: string; sourceUrl: string }
    expect(isPhotoVisible({ permission: 'public_credited', credit: before.credit, sourceUrl: before.sourceUrl })).toBe(true)
    await takeDownPhoto(payload, 1, caller('owner'))
    const after = stored.get('1') as typeof before
    expect(isPhotoVisible({ permission: after.permission as 'removed_on_request', credit: after.credit, sourceUrl: after.sourceUrl })).toBe(false)
  })

  it('works as the signed-in person, with access rules on, so the save-time rules and the audit log apply to them', async () => {
    const { payload, update, findByID } = fakePayload({ '1': shown })
    const user = caller('editor')
    await takeDownPhoto(payload, 1, user)
    for (const call of [findByID.mock.calls[0][0], update.mock.calls[0][0]] as unknown as Array<Record<string, unknown>>) {
      expect(call.user).toBe(user)
      expect(call.overrideAccess).toBe(false)
    }
  })

  it('is safe to repeat: an already removed photo is reported and not written again (no second audit event)', async () => {
    const { payload, update } = fakePayload({ '1': { ...shown, permission: 'removed_on_request' } })
    await expect(takeDownPhoto(payload, 1, caller('owner'))).resolves.toEqual({ ok: true, status: 'already_removed' })
    expect(update).not.toHaveBeenCalled()
  })

  it('takes down a photo that was never cleared, too', async () => {
    const { payload, stored } = fakePayload({ '1': { ...shown, permission: 'not_cleared' } })
    await expect(takeDownPhoto(payload, 1, caller('editor'))).resolves.toEqual({ ok: true, status: 'removed' })
    expect(stored.get('1')?.permission).toBe('removed_on_request')
  })

  it('reports a photo that does not exist and writes nothing', async () => {
    const { payload, update } = fakePayload({})
    await expect(takeDownPhoto(payload, 99, caller('owner'))).resolves.toEqual({ ok: false, reason: 'not_found' })
    expect(update).not.toHaveBeenCalled()
  })

  it.each<Role | null>(['sales', 'system', null])('refuses role %s before it reads or changes anything', async (role) => {
    const { payload, findByID, update } = fakePayload({ '1': shown })
    await expect(takeDownPhoto(payload, 1, caller(role))).resolves.toEqual({ ok: false, reason: 'forbidden' })
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('refuses when nobody is signed in', async () => {
    const { payload, update } = fakePayload({ '1': shown })
    await expect(takeDownPhoto(payload, 1, null)).resolves.toEqual({ ok: false, reason: 'forbidden' })
    expect(update).not.toHaveBeenCalled()
  })

  it('has no way to delete: the payload type it needs offers only find and update (checked by pnpm typecheck)', () => {
    expectTypeOf<keyof PhotosPayload>().toEqualTypeOf<'findByID' | 'update'>()
  })
})
