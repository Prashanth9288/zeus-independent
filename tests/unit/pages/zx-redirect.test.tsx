// @vitest-environment jsdom
// A-2.11 (PRD PUB-4, plan decision 7): an old watch link ends in #zx={watch-handle}. A browser never sends that part to
// the server, so a script on the brand page reads it and opens the watch.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', async (original) => ({ ...(await original<object>()), useRouter: () => router }))

const data = vi.hoisted(() => ({ moved: null as null | { kind: 'watch'; from: string; to: string } }))
vi.mock('@/server/queries', async (original) => ({
  ...(await original<typeof import('@/server/queries')>()),
  getWatchPage: async () => null,
  redirectFor: async () => data.moved,
}))

import BrandLayout from '@/app/(frontend)/brands/[brand]/layout'
import SheetRoute from '@/app/(frontend)/brands/[brand]/@sheet/(.)[watch]/page'
import { ZxRedirect, zxHandle } from '@/features/brand-gallery'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLElement | null = null

const open = (address: string): void => {
  window.history.replaceState(null, '', address)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root!.render(<ZxRedirect brand="sample-atelier" />))
}

beforeEach(() => {
  router.push.mockClear()
  router.replace.mockClear()
  data.moved = null
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('the handle in an old link', () => {
  it('is read from #zx=', () => {
    expect(zxHandle('#zx=piece-no-12')).toBe('piece-no-12')
    expect(zxHandle('#zx=piece-no-12&utm=x')).toBe('piece-no-12')
    expect(zxHandle('#zx=r%C3%A9gulateur-1')).toBe('régulateur-1')
  })

  it('is nothing for any other fragment, and never a path', () => {
    for (const hash of ['', '#', '#zx=', '#top', '#zx=..', '#zx=a/b', '#zx=%2F%2Fexample.com', '#zx=%E0%A4%A', '#zx=a%20b']) {
      expect(zxHandle(hash), hash).toBeNull()
    }
  })
})

describe('an old link opened on the brand page', () => {
  it('cleans the address, then opens the watch as a new history entry, so Close lands on the brand page', () => {
    open('/brands/sample-atelier?page=2#zx=piece-no-12')
    expect(window.location.hash).toBe('')
    expect(window.location.pathname + window.location.search).toBe('/brands/sample-atelier?page=2')
    expect(router.push.mock.calls).toEqual([['/brands/sample-atelier/piece-no-12', { scroll: false }]])
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('does the same when the fragment arrives later on the same page', () => {
    open('/brands/sample-atelier')
    expect(router.push).not.toHaveBeenCalled()
    window.history.replaceState(null, '', '/brands/sample-atelier#zx=piece-no-3')
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(router.push.mock.calls).toEqual([['/brands/sample-atelier/piece-no-3', { scroll: false }]])
  })

  it('leaves any other address alone', () => {
    open('/brands/sample-atelier#reviews')
    expect(router.push).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('#reviews')
  })

  it('is on the brand page', async () => {
    const page = (await BrandLayout({
      params: Promise.resolve({ brand: 'sample-atelier' }),
      children: null,
      sheet: null,
    })) as React.ReactElement<{ children: React.ReactNode }>
    const script = React.Children.toArray(page.props.children).find((c) => React.isValidElement(c) && c.type === ZxRedirect)
    expect((script as React.ReactElement<{ brand: string }>)?.props.brand).toBe('sample-atelier')
  })
})

describe('an old link to a watch that has been renamed since', () => {
  it('goes on to the new address from the sheet', async () => {
    data.moved = { kind: 'watch', from: 'old-name', to: 'new-name' }
    const params = Promise.resolve({ brand: 'sample-atelier', watch: 'old-name' })
    await expect(SheetRoute({ params })).rejects.toMatchObject({
      digest: expect.stringContaining('/brands/sample-atelier/new-name'),
    })
  })
})
