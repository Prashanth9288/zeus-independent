// @vitest-environment jsdom
// B-3.5 (P3-03, rule R9): the photo-rights report at /admin/photo-rights, for staff who may read the catalogue. It
// shows first the sources still at public_credited (for the owner to clear with written permission or replace,
// AP-25), then the count of each of the four states, then every photo under its state, brand and source. A link is
// shown as text, never as a link that opens it. The screen only reads: it has no button and no form.
import { cleanup, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PhotoRightsView } from '@/components/admin/PhotoRights'
import { NO_SOURCE, buildRightsReport, type RightsInput } from '@/server/legal/rights-report'

// Payload's own page around the screen loads style files that only its bundler can read.
vi.mock('@/components/admin/PayloadShell', () => ({ PayloadShell: ({ children }: { children: ReactNode }) => children }))

afterEach(cleanup)

const cdn = (name: string) => `https://cdn.shopify.com/s/files/1/0001/2345/6789/files/${name}`
const sample: RightsInput = {
  brands: [
    { id: 'b1', name: 'Maison South' },
    { id: 'b2', name: 'Atelier North' },
  ],
  watches: [
    { id: 'w1', title: 'North One' },
    { id: 'w3', title: 'South Three' },
  ],
  images: [
    { id: 'i1', url: cdn('n1-front.jpg'), watch: 'w1', brand: 'b2', position: 0, permission: 'public_credited', credit: 'Atelier North', sourceUrl: 'https://www.example-north.com/one' },
    { id: 'i3', url: cdn('n1-side.jpg'), watch: 'w1', brand: 'b2', position: 1, permission: 'cleared', credit: 'Studio Lens', sourceUrl: 'https://studio-lens.example/n1' },
    { id: 'i5', url: cdn('s3-side.jpg'), watch: 'w3', brand: 'b1', position: 1, permission: 'not_cleared', credit: null, sourceUrl: null },
    { id: 'i6', url: cdn('s3-wrist.jpg'), watch: 'w3', brand: 'b1', position: 2, permission: 'removed_on_request', credit: 'Forum user', sourceUrl: 'https://forum.example/t/9' },
  ],
}

describe('PhotoRightsView', () => {
  it('lists the sources still at public_credited first, with their brands, photo count and credits', () => {
    render(<PhotoRightsView report={buildRightsReport(sample)} />)
    const todo = within(screen.getByRole('region', { name: 'Sources still at public_credited' }))
    expect(todo.getByRole('row', { name: /example-north\.com.*Atelier North.*1.*Atelier North/ })).toBeTruthy()
    expect(todo.queryByText('studio-lens.example')).toBeNull()
  })

  it('shows the count of each of the four states', () => {
    render(<PhotoRightsView report={buildRightsReport(sample)} />)
    const counts = within(screen.getByRole('region', { name: 'Photos in each state' }))
    for (const [state, count] of [['public_credited', 1], ['cleared', 1], ['not_cleared', 1], ['removed_on_request', 1]] as const) {
      expect(counts.getByRole('row', { name: new RegExp(`^${state} ${count}$`) })).toBeTruthy()
    }
    expect(counts.getByRole('row', { name: /^All photos 4$/ })).toBeTruthy()
  })

  it('lists every photo under its state, brand and source', () => {
    render(<PhotoRightsView report={buildRightsReport(sample)} />)
    const cleared = within(screen.getByRole('region', { name: 'cleared (1)' }))
    expect(cleared.getByRole('row', { name: /Atelier North.*studio-lens\.example.*North One.*n1-side\.jpg.*Studio Lens/ })).toBeTruthy()
    const notCleared = within(screen.getByRole('region', { name: 'not_cleared (1)' }))
    expect(notCleared.getByRole('row', { name: new RegExp(`Maison South.*${NO_SOURCE.replace(/[()]/g, '\\$&')}.*South Three.*s3-side\\.jpg`) })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'removed_on_request (1)' })).getByText(/s3-wrist\.jpg/)).toBeTruthy()
  })

  it('says so when a list is empty, rather than showing an empty table', () => {
    render(<PhotoRightsView report={buildRightsReport({ brands: [], watches: [], images: [] })} />)
    expect(within(screen.getByRole('region', { name: 'Sources still at public_credited' })).getByText('Nothing here.')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'public_credited (0)' })).getByText('Nothing here.')).toBeTruthy()
  })

  it('shows an address as text, never as a link, and has no button or form', () => {
    const { container } = render(<PhotoRightsView report={buildRightsReport(sample)} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.querySelector('form, input, select')).toBeNull()
  })
})

describe('the screen', () => {
  it('is registered at /admin/photo-rights and calls requireScreen with catalogue:read', async () => {
    const { adminScreensB } = await import('@/admin-screens-b')
    expect(adminScreensB.photoRights).toEqual({ Component: '/components/admin/PhotoRights#PhotoRights', path: '/photo-rights', meta: { title: 'Photo rights' } })
    expect(readFileSync('src/components/admin/PhotoRights.tsx', 'utf8')).toMatch(/requireScreen\([^)]*'catalogue:read'\)/)
  })

  it('is in the regenerated import map', () => {
    expect(readFileSync('src/app/(payload)/admin/importMap.js', 'utf8')).toContain('"/components/admin/PhotoRights#PhotoRights"')
  })

  it('reads the tables as the signed-in person, never overriding their read rules', () => {
    const source = readFileSync('src/server/legal/rights-report.ts', 'utf8')
    expect(source).toMatch(/overrideAccess: false/)
    expect(source).not.toMatch(/overrideAccess: true/)
    // It only reads: no create, update or delete of any table.
    expect(source).not.toMatch(/payload\.(create|update|delete)\b/)
  })
})
