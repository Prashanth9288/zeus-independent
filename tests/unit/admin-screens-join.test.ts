import { afterEach, expect, it, vi } from 'vitest'

// Person A's list (src/admin-screens-a.ts, contract team/contracts/pages-and-photos.md, A-1.3) is an array of
// { name, path, component }. src/admin-screens.ts turns it into Payload's keyed admin views and joins it with
// Person B's keyed list. These tests give it made-up screens through mocks.
afterEach(() => {
  vi.resetModules()
  vi.doUnmock('@/admin-screens-a')
  vi.doUnmock('@/admin-screens-b')
})

async function load(a: unknown[], b: Record<string, unknown> = {}) {
  vi.resetModules()
  vi.doMock('@/admin-screens-a', () => ({ adminScreensA: a }))
  vi.doMock('@/admin-screens-b', () => ({ adminScreensB: b }))
  return (await import('@/admin-screens')).adminScreens
}

it("turns each of Person A's screens into a keyed admin view", async () => {
  const screens = await load([{ name: 'photoQueue', path: '/photo-queue', component: '/components/admin/PhotoQueue#PhotoQueue' }])
  expect(screens).toEqual({ photoQueue: { Component: '/components/admin/PhotoQueue#PhotoQueue', path: '/photo-queue' } })
})

it("keeps Person B's screens next to Person A's", async () => {
  const b = { leadLookup: { Component: '/components/admin/LeadLookup#LeadLookup', path: '/lead-lookup' } }
  const screens = await load([{ name: 'photoQueue', path: '/photo-queue', component: '/x#X' }], b)
  expect(Object.keys(screens).sort()).toEqual(['leadLookup', 'photoQueue'])
  expect(screens.leadLookup).toEqual(b.leadLookup)
})

it('refuses a name used in both lists', async () => {
  await expect(load([{ name: 'leadLookup', path: '/a', component: '/x#X' }], { leadLookup: { Component: '/y#Y', path: '/b' } })).rejects.toThrow(
    /used by both lists: leadLookup/,
  )
})

it("refuses a name used twice in Person A's list", async () => {
  await expect(
    load([
      { name: 'photoQueue', path: '/a', component: '/x#X' },
      { name: 'photoQueue', path: '/b', component: '/y#Y' },
    ]),
  ).rejects.toThrow(/used twice in Person A's list: photoQueue/)
})
