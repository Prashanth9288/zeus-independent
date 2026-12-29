import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { ImportRun, User } from '@/payload-types'
import {
  diffFingerprint,
  handleImportApply,
  handleImportApprove,
  handleImportPreview,
  type ImportDiff,
  type ImportRouteDeps,
  payloadImportStore,
} from '@/server/imports'

import { signInToken } from './sign-in'

// B-5.6 (PRD ADM-2, AP-35): the import preview, approval and apply gate on the real tables, signed in the way the
// admin signs in (the zi-token cookie) and with the importer's API key. A run waits as pending_approval until a person
// approves exactly the difference shown, through the preview's approve step only; nobody else, the importer
// included, can set it to approved, and an approved run keeps its difference; apply refuses a
// run nobody approved and, for an approved one, writes nothing from the admin (switched off). Every row is made up.
const payload = await getPayload({ config })
// Made up from parts, so no secret scanner takes it for a real one (lane 3's lesson).
const PASSWORD = ['b56', 'made', 'up', 'password'].join('-')
const KEY = ['b56', 'system', 'key', 'test', 'database', 'only'].join('-')
type Role = 'owner' | 'editor' | 'sales' | 'system'
type Actor = User & { collection: 'users' }
const people = {} as Record<Role, Actor>
const cookies = {} as Record<Exclude<Role, 'system'>, string>
let brand: number
let source: number

const deps: ImportRouteDeps = {
  authenticate: async (headers) => (await payload.auth({ headers })).user,
  store: payloadImportStore(payload),
}

beforeAll(async () => {
  for (const role of ['owner', 'editor', 'sales', 'system'] as const) {
    const made = await payload.create({
      collection: 'users',
      data: { email: `${role}-b56@example.test`, password: PASSWORD, role, ...(role === 'system' ? { apiKey: KEY } : {}) },
    })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
    if (role !== 'system') cookies[role] = await signInToken(`${role}-b56@example.test`, PASSWORD)
  }
  brand = (await payload.create({ collection: 'brands', data: { handle: 'b56-atelier', name: 'B56 Atelier', status: 'active' } as never })).id
  source = (await payload.create({ collection: 'sources', data: { name: 'B56 sample source', url: 'https://example.com/b56', dailyLimit: 40 } })).id
})

const sampleDiff = (): ImportDiff => ({
  create: ['b56-atelier-ref-new'],
  update: [{ handle: 'b56-atelier-ref-1', fields: ['caseDiameterMm'], changes: { caseDiameterMm: { from: 38, to: 39 } } }],
  conflicts: [{ handle: 'b56-atelier-ref-2', reason: 'edited here since the last import', fields: ['title'] }],
  unchanged: ['b56-atelier-ref-3'],
  missing: ['b56-atelier-ref-old'],
  rows_differ: [{ handle: 'b56-atelier-ref-3', collection: 'images', missing: 0, different: 1 }],
})

/** A run as the importer leaves it (the importer's own account, through the access rules). */
async function runOf(status: ImportRun['status'], diff: ImportDiff | null = sampleDiff()): Promise<ImportRun> {
  return payload.create({
    collection: 'import-runs',
    data: { brand, source, startedAt: '2026-12-20T10:00:00.000Z', finishedAt: '2026-12-20T10:05:00.000Z', status, diff },
    user: people.system,
    overrideAccess: false,
  })
}
/** Approves as the preview's approve step does: with the fingerprint of the stored difference and the row's version. */
async function approveAs(who: 'owner' | 'editor', run: ImportRun): Promise<boolean> {
  const row = await payload.findByID({ collection: 'import-runs', id: run.id })
  return deps.store.approve(run.id, row.updatedAt, diffFingerprint(row.diff as ImportDiff), people[who])
}
const statusOf = async (id: number) => (await payload.findByID({ collection: 'import-runs', id })).status
const tried = (work: Promise<unknown>) => work.then(() => 'saved', (error: Error) => error.message)

type Caller = Role | 'nobody' | 'owner from another site'
// The admin's own pages send the cookie with sec-fetch-site: same-origin; Payload ignores a cookie sent from another
// site (its CSRF check), so a request without it is a signed-out one.
const sameSite = { 'sec-fetch-site': 'same-origin' }
function headersOf(who: Caller): Record<string, string> {
  if (who === 'nobody') return {}
  if (who === 'system') return { authorization: `users API-Key ${KEY}` }
  if (who === 'owner from another site') return { cookie: `zi-token=${cookies.owner}`, 'sec-fetch-site': 'cross-site' }
  return { cookie: `zi-token=${cookies[who]}`, ...sameSite }
}
const get = (who: Caller, id: number) => new Request(`http://localhost:3000/api/imports/${id}/preview`, { headers: headersOf(who) })
const post = (who: Caller, id: number, what: 'approve' | 'apply', body: unknown = {}) =>
  new Request(`http://localhost:3000/api/imports/${id}/${what}`, {
    method: 'POST',
    headers: { ...headersOf(who), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const read = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> })

describe('only a person approves a run (AP-35), from its preview', () => {
  it.each(['owner', 'editor'] as const)('%s may approve a waiting run through the approve step', async (who) => {
    const run = await runOf('pending_approval')
    expect(await approveAs(who, run)).toBe(true)
    expect(await statusOf(run.id)).toBe('approved')
  })

  it.each(['owner', 'editor'] as const)('%s cannot approve outside the preview (the form, the REST API)', async (who) => {
    const run = await runOf('pending_approval')
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'approved' }, user: people[who], overrideAccess: false }))).toMatch(/import preview/i)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('a bulk update cannot approve every waiting run at once', async () => {
    const runs = [await runOf('pending_approval'), await runOf('pending_approval')]
    const { docs, errors } = await payload.update({
      collection: 'import-runs',
      where: { id: { in: runs.map((r) => r.id) } },
      data: { status: 'approved' },
      user: people.owner,
      overrideAccess: false,
    })
    expect(docs).toHaveLength(0)
    expect(errors).toHaveLength(2)
    for (const run of runs) expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('a difference the screen cannot show cannot be approved, not even through the approve step', async () => {
    const run = await payload.create({
      collection: 'import-runs',
      data: { brand, startedAt: '2026-12-20T10:00:00.000Z', status: 'pending_approval', diff: { ...sampleDiff(), delete: ['b56-atelier-ref-1'] } },
      user: people.system,
      overrideAccess: false,
    })
    const row = await payload.findByID({ collection: 'import-runs', id: run.id })
    expect(await deps.store.approve(run.id, row.updatedAt, diffFingerprint(sampleDiff()), people.owner)).toBe(false)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('the importer cannot set a run to approved, though it may write the table', async () => {
    const run = await runOf('pending_approval')
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'approved' }, user: people.system, overrideAccess: false }))).toMatch(/person/i)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('a server script with no one signed in cannot set it either', async () => {
    const run = await runOf('pending_approval')
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'approved' } }))).toMatch(/person/i)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('no run is created already approved, not even by the owner', async () => {
    expect(
      await tried(payload.create({ collection: 'import-runs', data: { brand, startedAt: '2026-12-20T10:00:00.000Z', status: 'approved' }, user: people.owner, overrideAccess: false })),
    ).toMatch(/waiting for approval/i)
  })

  it.each(['running', 'blocked', 'failed', 'applied'] as const)('a run that is %s cannot be approved, even by the owner', async (status) => {
    const run = await runOf(status)
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'approved' }, user: people.owner, overrideAccess: false }))).toMatch(/waiting for approval/i)
    expect(await statusOf(run.id)).toBe(status)
  })

  it('the importer still moves an approved run on (applied, or back to waiting with a new difference)', async () => {
    const one = await runOf('pending_approval')
    expect(await approveAs('editor', one)).toBe(true)
    await payload.update({ collection: 'import-runs', id: one.id, data: { status: 'applied', finishedAt: '2026-12-20T11:00:00.000Z' }, user: people.system, overrideAccess: false })
    expect(await statusOf(one.id)).toBe('applied')
    const two = await runOf('pending_approval')
    expect(await approveAs('editor', two)).toBe(true)
    await payload.update({ collection: 'import-runs', id: two.id, data: { status: 'pending_approval', diff: { ...sampleDiff(), create: [] } }, user: people.system, overrideAccess: false })
    expect(await statusOf(two.id)).toBe('pending_approval')
  })

  it('an edit of another field leaves an approved run approved', async () => {
    const run = await runOf('pending_approval')
    expect(await approveAs('editor', run)).toBe(true)
    await payload.update({ collection: 'import-runs', id: run.id, data: { finishedAt: '2026-12-20T12:00:00.000Z' }, user: people.system, overrideAccess: false })
    expect(await statusOf(run.id)).toBe('approved')
  })

  it.each(['system', 'owner'] as const)('%s cannot change the difference of an approved run while it stays approved', async (who) => {
    const run = await runOf('pending_approval')
    expect(await approveAs('editor', run)).toBe(true)
    const changed = { ...sampleDiff(), create: ['b56-atelier-ref-not-approved'] }
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { diff: changed }, user: people[who], overrideAccess: false }))).toMatch(/keeps the difference/i)
    const row = await payload.findByID({ collection: 'import-runs', id: run.id })
    expect(row.status).toBe('approved')
    expect(row.diff).toEqual(sampleDiff())
  })
})

// Issue 151 (issue 105, contract importers.md section 1): a person can also say no. The status box of the run's own
// screen saves it through these same rules.
describe('only a person rejects a run, and it stays rejected', () => {
  /** A waiting run that a person has rejected. */
  async function rejectedRun(who: 'owner' | 'editor' = 'owner'): Promise<ImportRun> {
    const run = await runOf('pending_approval')
    return payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people[who], overrideAccess: false })
  }

  it.each(['owner', 'editor'] as const)('%s rejects a waiting run, and the audit log names who did', async (who) => {
    const run = await rejectedRun(who)
    expect(await statusOf(run.id)).toBe('rejected')
    const { docs } = await payload.find({ collection: 'audit-events', where: { and: [{ entity: { equals: 'import-runs' } }, { entityId: { equals: String(run.id) } }, { action: { equals: 'update' } }] } })
    expect(docs.map((d) => d.userEmail)).toContain(`${who}-b56@example.test`)
  })

  it('sales, who may only look, cannot reject', async () => {
    const run = await runOf('pending_approval')
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people.sales, overrideAccess: false }))).toMatch(/not allowed/i)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('the importer cannot, though it may write the table; nor can a server script with no one signed in', async () => {
    const run = await runOf('pending_approval')
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people.system, overrideAccess: false }))).toMatch(/person/i)
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' } }))).toMatch(/person/i)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it.each(['running', 'blocked', 'failed', 'applied'] as const)('a run that is %s cannot be rejected, even by the owner', async (status) => {
    const run = await runOf(status)
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people.owner, overrideAccess: false }))).toMatch(/waiting for approval/i)
    expect(await statusOf(run.id)).toBe(status)
  })

  it('an approved run cannot be rejected, and no run is created rejected', async () => {
    const run = await runOf('pending_approval')
    expect(await approveAs('owner', run)).toBe(true)
    expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people.owner, overrideAccess: false }))).toMatch(/waiting for approval/i)
    expect(await statusOf(run.id)).toBe('approved')
    expect(
      await tried(payload.create({ collection: 'import-runs', data: { brand, startedAt: '2026-12-20T10:00:00.000Z', status: 'rejected' }, user: people.owner, overrideAccess: false })),
    ).toMatch(/waiting for approval/i)
  })

  it('a rejected run cannot be approved, not even through the approve step, nor put back by the importer', async () => {
    const run = await rejectedRun()
    expect(await approveAs('owner', run)).toBe(false)
    for (const status of ['pending_approval', 'applied'] as const) {
      expect(await tried(payload.update({ collection: 'import-runs', id: run.id, data: { status }, user: people.system, overrideAccess: false }))).toMatch(/stays rejected/i)
    }
    expect(await statusOf(run.id)).toBe('rejected')
  })
})

describe('the routes let in the owner and editors only', () => {
  it.each(['nobody', 'sales', 'system', 'owner from another site'] as const)('%s gets 403 from preview, approve and apply, and nothing changes', async (who) => {
    const run = await runOf('pending_approval')
    const fingerprint = diffFingerprint(sampleDiff())
    expect((await handleImportPreview(get(who, run.id), String(run.id), deps)).status).toBe(403)
    expect((await handleImportApprove(post(who, run.id, 'approve', { fingerprint }), String(run.id), deps)).status).toBe(403)
    expect((await handleImportApply(post(who, run.id, 'apply'), String(run.id), deps)).status).toBe(403)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })
})

describe('a sample run', () => {
  it('shows its new, changed and removed lists, and its conflict', async () => {
    const run = await runOf('pending_approval')
    const { status, body } = await read(await handleImportPreview(get('editor', run.id), String(run.id), deps))
    expect(status).toBe(200)
    expect(body.run).toMatchObject({ id: run.id, status: 'pending_approval', brand: 'B56 Atelier', source: 'B56 sample source' })
    const diff = body.diff as ImportDiff
    expect(diff.create).toEqual(['b56-atelier-ref-new'])
    expect(diff.update[0].changes.caseDiameterMm).toEqual({ from: 38, to: 39 })
    expect(diff.missing).toEqual(['b56-atelier-ref-old'])
    expect(diff.conflicts.map((c) => c.handle)).toEqual(['b56-atelier-ref-2'])
    expect(body.canApprove).toBe(true)
  })

  it('is approved by an editor for the difference shown, and the audit log names who approved', async () => {
    const run = await runOf('pending_approval')
    const { body: preview } = await read(await handleImportPreview(get('editor', run.id), String(run.id), deps))
    const { status, body } = await read(await handleImportApprove(post('editor', run.id, 'approve', { fingerprint: preview.fingerprint }), String(run.id), deps))
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, status: 'approved' })
    expect(await statusOf(run.id)).toBe('approved')
    const { docs } = await payload.find({ collection: 'audit-events', where: { and: [{ entity: { equals: 'import-runs' } }, { entityId: { equals: String(run.id) } }, { action: { equals: 'update' } }] } })
    expect(docs.map((d) => d.userEmail)).toContain('editor-b56@example.test')
  })

  it('is not approved when the importer stored a new difference after the person looked', async () => {
    const run = await runOf('pending_approval')
    const { body: preview } = await read(await handleImportPreview(get('owner', run.id), String(run.id), deps))
    await payload.update({ collection: 'import-runs', id: run.id, data: { diff: { ...sampleDiff(), create: ['b56-atelier-ref-other'] } }, user: people.system, overrideAccess: false })
    const { status, body } = await read(await handleImportApprove(post('owner', run.id, 'approve', { fingerprint: preview.fingerprint }), String(run.id), deps))
    expect(status).toBe(409)
    expect(body.error).toMatch(/changed/)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })

  it('is not approved when the row changed between the read and the write (the store checks the version)', async () => {
    const run = await runOf('pending_approval')
    const stale = (await payload.findByID({ collection: 'import-runs', id: run.id })).updatedAt
    await new Promise((resolve) => setTimeout(resolve, 5))
    await payload.update({ collection: 'import-runs', id: run.id, data: { finishedAt: '2026-12-20T10:06:00.000Z' }, user: people.system, overrideAccess: false })
    expect(await deps.store.approve(run.id, stale, diffFingerprint(sampleDiff()), people.owner)).toBe(false)
    expect(await statusOf(run.id)).toBe('pending_approval')
  })
})

describe('apply', () => {
  it.each(['pending_approval', 'running', 'blocked', 'failed', 'applied'] as const)('refuses a run that is %s: nobody approved it', async (status) => {
    const run = await runOf(status)
    const { status: code, body } = await read(await handleImportApply(post('owner', run.id, 'apply'), String(run.id), deps))
    expect(code).toBe(409)
    expect(body.error).toMatch(/nobody approved/i)
    expect(await statusOf(run.id)).toBe(status)
  })

  it('refuses a rejected run: a person said no', async () => {
    const run = await runOf('pending_approval')
    await payload.update({ collection: 'import-runs', id: run.id, data: { status: 'rejected' }, user: people.owner, overrideAccess: false })
    const { status: code, body } = await read(await handleImportApply(post('owner', run.id, 'apply'), String(run.id), deps))
    expect(code).toBe(409)
    expect(body.error).toMatch(/nobody approved/i)
    expect(await statusOf(run.id)).toBe('rejected')
  })

  it('for an approved run writes nothing from the admin (switched off) and names the importer step', async () => {
    const run = await runOf('pending_approval')
    expect(await approveAs('owner', run)).toBe(true)
    const watchesBefore = (await payload.count({ collection: 'watches' })).totalDocs
    const { status, body } = await read(await handleImportApply(post('editor', run.id, 'apply'), String(run.id), deps))
    expect(status).toBe(501)
    expect(body.error).toContain(`--apply-run ${run.id}`)
    expect(await statusOf(run.id)).toBe('approved')
    expect((await payload.count({ collection: 'watches' })).totalDocs).toBe(watchesBefore)
  })

  it('answers 404 for a run that does not exist', async () => {
    expect((await handleImportApply(post('owner', 999_999_999, 'apply'), '999999999', deps)).status).toBe(404)
    expect((await handleImportPreview(get('owner', 1), '999999999999', deps)).status).toBe(404)
  })
})
