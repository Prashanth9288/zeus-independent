import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'
import { proposeToFile } from '../../scripts/propose-model-groups'

// B-2.13 (PRD PUB-6) on the test database, with made-up watches: the proposal reads the database read-only and
// writes only a report; a person (an editor in the admin) sets modelKey on the approved group; getWatchPage then lists
// the group's other active watches. Test values for the disposable test database only.
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args),
  revalidateTag: () => {},
}))
const { getWatchPage } = await import('@/server/queries')

const payload = await getPayload({ config })
const ids = {} as Record<string, number>
const source = 'https://example.com/w'
let editor: User & { collection: 'users' }
let client: pg.Client
const folder = mkdtempSync(path.join(os.tmpdir(), 'zi-model-groups-'))

const brand = async (handle: string) =>
  (ids[handle] = (await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status: 'active' } as Brand })).id)
const collection = async (handle: string, brandHandle: string) =>
  (ids[handle] = (await payload.create({ collection: 'watch-collections', data: { brand: ids[brandHandle], name: handle, handle } })).id)
const watch = async (handle: string, brandHandle: string, title: string, extra: Partial<Watch> = {}) =>
  (ids[handle] = (
    await payload.create({
      collection: 'watches',
      data: { handle, brand: ids[brandHandle], title, reference: `REF-${handle}`, sourceUrl: source, status: 'active', ...extra } as Watch,
    })
  ).id)

const tableCounts = async () =>
  (
    await client.query<{ n: string; keys: string }>(
      `SELECT count(*)::text AS n, string_agg(coalesce(model_key, '-'), ',' ORDER BY handle) AS keys, max(updated_at)::text AS changed FROM watches`,
    )
  ).rows[0]

beforeAll(async () => {
  // The first account on an empty database always becomes the owner, so the owner comes first and the editor second.
  await payload.create({ collection: 'users', data: { email: 'owner-model-groups@example.test', password: 'long-enough-password-1', role: 'owner' } })
  const made = await payload.create({ collection: 'users', data: { email: 'editor-model-groups@example.test', password: 'long-enough-password-1', role: 'editor' } })
  editor = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  expect(editor.role).toBe('editor')
  await brand('mg-atelier')
  await brand('mg-maison')
  await collection('mg-atelier-heritage', 'mg-atelier')
  await collection('mg-maison-classic', 'mg-maison')
  await watch('mg-one', 'mg-atelier', 'Heritage Chronograph', { watchCollection: ids['mg-atelier-heritage'] })
  await watch('mg-two', 'mg-atelier', 'heritage  chronograph', { watchCollection: ids['mg-atelier-heritage'] })
  await watch('mg-three', 'mg-atelier', 'Heritage Chronograph', { watchCollection: ids['mg-atelier-heritage'], status: 'draft' })
  await watch('mg-alone', 'mg-atelier', 'Heritage Diver', { watchCollection: ids['mg-atelier-heritage'] })
  await watch('mg-loose', 'mg-atelier', 'Heritage Chronograph')
  // Same title, other brand: never in the same group.
  await watch('mg-other-brand', 'mg-maison', 'Heritage Chronograph', { watchCollection: ids['mg-maison-classic'] })
  client = new pg.Client({ connectionString: process.env.DATABASE_URL, options: '-c default_transaction_read_only=on' })
  await client.connect()
})

afterAll(async () => {
  await client?.end()
  rmSync(folder, { recursive: true, force: true })
})

describe('the model-group proposal on the test database', () => {
  it('proposes only the proven group, lists the rest, and writes nothing to the database', async () => {
    const before = await tableCounts()
    const file = path.join(folder, 'proposal.md')
    const proposal = await proposeToFile(client, file, { generatedAt: '2026-12-22T10:00:00.000Z', database: 'test' })
    expect(await tableCounts()).toEqual(before)

    expect(proposal.groups).toHaveLength(1)
    expect(proposal.groups[0].proposedKey).toBe('mg-atelier-heritage--heritage-chronograph')
    expect(proposal.groups[0].watches.map((w) => w.handle)).toEqual(['mg-one', 'mg-three', 'mg-two'])
    expect(Object.fromEntries(proposal.unresolved.map((u) => [u.handle, u.reason]))).toEqual({
      'mg-alone': 'no other watch of this brand, collection and model name',
      'mg-loose': 'no collection',
      'mg-other-brand': 'no other watch of this brand, collection and model name',
    })
    const report = readFileSync(file, 'utf8')
    expect(report).toContain('Proposal only: nothing was written to the database.')
    expect(report).toContain('| mg-loose | no collection |')
    // An earlier report is never overwritten.
    await expect(proposeToFile(client, file, { generatedAt: 'again', database: 'test' })).rejects.toThrow(/EEXIST/)
    expect(readFileSync(file, 'utf8')).toBe(report)
  })

  it('cannot write on its session even if a write were added by mistake', async () => {
    await expect(client.query(`UPDATE watches SET model_key = 'x'`)).rejects.toThrow(/read-only transaction/)
  })

  it('getWatchPage lists the other active watches once a person sets the approved key', async () => {
    expect((await getWatchPage('mg-atelier', 'mg-one'))?.otherVersions).toEqual([])
    const key = 'mg-atelier-heritage--heritage-chronograph'
    for (const handle of ['mg-one', 'mg-two', 'mg-three']) {
      await payload.update({ collection: 'watches', id: ids[handle], data: { modelKey: key }, user: editor, overrideAccess: false })
    }
    const page = await getWatchPage('mg-atelier', 'mg-one')
    // The draft version is grouped but not shown; the same title of another brand is never shown.
    expect(page?.otherVersions.map((w) => w.handle)).toEqual(['mg-two'])
    expect((await getWatchPage('mg-atelier', 'mg-two'))?.otherVersions.map((w) => w.handle)).toEqual(['mg-one'])

    const again = await proposeToFile(client, path.join(folder, 'after.md'), { generatedAt: 'later', database: 'test' })
    expect(again.groups[0]).toMatchObject({ alreadyApproved: true, needsAttention: [] })
    expect(existsSync(path.join(folder, 'after.md'))).toBe(true)
  })
})
