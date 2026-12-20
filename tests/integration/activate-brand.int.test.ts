import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'
import { activateBrand, previewBrandActivation, type ActivationPayload } from '@/server/activation/activate-brand'

// A-1.13 (guide 14.3 and 14.4, "Done when"): the activation service against the real tables, save rules (B-1.6) and
// audit log (B-1.7) on the test database. The tests run in order and share records. Test values only.
const PASSWORD = 'long-enough-password-1'
const payload = await getPayload({ config })
const service = payload as unknown as ActivationPayload

type Actor = User & { collection: 'users' }
let owner: Actor
let editor: Actor
let sales: Actor
let brandId: number
let completeId: number
let heldId: number
let noSourceId: number

const watchStatus = async (id: number) => (await payload.findByID({ collection: 'watches', id })).status
const auditOf = async (entity: string, id: number) =>
  (await payload.find({ collection: 'audit-events', where: { entity: { equals: entity }, entityId: { equals: String(id) } }, limit: 100 })).docs

beforeAll(async () => {
  const make = async (role: 'owner' | 'editor' | 'sales') => {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-a113@example.test`, password: PASSWORD, role } })
    return { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' as const }
  }
  owner = await make('owner')
  editor = await make('editor')
  sales = await make('sales')
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'a113-atelier', name: 'A113 Atelier' } as Brand })).id
  const watch = async (handle: string, extra: Partial<Watch>) =>
    (
      await payload.create({
        collection: 'watches',
        data: { handle, brand: brandId, title: `Sample ${handle}`, reference: 'REF-1', sourceUrl: 'https://example.com/w', ...extra } as Watch,
      })
    ).id
  completeId = await watch('a113-complete', {})
  heldId = await watch('a113-held', { holdReasons: ['description quotes a price not yet checked'] })
  noSourceId = await watch('a113-no-source', { sourceUrl: null })
})

it('1. the preview counts a held watch and a watch with no source link as staying draft, and writes nothing', async () => {
  const result = await previewBrandActivation(service, brandId, owner)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.plan.activate).toEqual([completeId])
  expect(result.plan.reasons).toEqual({ 'held for review': 1, 'no source link': 1 })
  expect((await payload.findByID({ collection: 'brands', id: brandId })).status).toBe('draft')
  expect(await watchStatus(completeId)).toBe('draft')
})

it('2. an editor and a sales user are refused, and nothing changes', async () => {
  for (const user of [editor, sales]) {
    expect(await activateBrand(service, brandId, user)).toEqual({ ok: false, reason: 'forbidden' })
  }
  expect((await payload.findByID({ collection: 'brands', id: brandId })).status).toBe('draft')
})

it('3. activating makes the brand and only the complete watch active, with no save-rule refusals', async () => {
  const result = await activateBrand(service, brandId, owner)
  expect(result).toMatchObject({ ok: true, brandActivated: true, activated: [completeId], refused: [] })
  expect((await payload.findByID({ collection: 'brands', id: brandId })).status).toBe('active')
  expect(await watchStatus(completeId)).toBe('active')
  expect(await watchStatus(heldId)).toBe('draft')
  expect(await watchStatus(noSourceId)).toBe('draft')
})

it("4. each activation is one audit event under the owner's email", async () => {
  for (const [entity, id] of [['brands', brandId], ['watches', completeId]] as const) {
    const updates = (await auditOf(entity, id)).filter((event) => event.action === 'update')
    expect(updates).toHaveLength(1)
    expect(updates[0].userEmail).toBe(owner.email)
  }
})

it('5. a second run activates nothing more, and an excluded brand is refused before anything changes', async () => {
  expect(await activateBrand(service, brandId, owner)).toMatchObject({ ok: true, brandActivated: false, activated: [] })
  const excludedId = (await payload.create({ collection: 'brands', data: { handle: 'a113-excluded', name: 'A113 Excluded', excluded: true } as Brand })).id
  // B-1.6 stores an excluded brand as archived (enforce-brand-rules.ts); the activation must leave it exactly as it was.
  const before = (await payload.findByID({ collection: 'brands', id: excludedId })).status
  expect(before).not.toBe('active')
  expect(await activateBrand(service, excludedId, owner)).toEqual({ ok: false, reason: 'brand_excluded' })
  expect((await payload.findByID({ collection: 'brands', id: excludedId })).status).toBe(before)
  expect((await auditOf('brands', excludedId)).filter((event) => event.action === 'update')).toEqual([])
})
