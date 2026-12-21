// @vitest-environment jsdom
// B-2.7 (PRD PUB-11): the @zeuskickshyd feed on the hub and brand pages, through Instagram's own embed, lazy-loaded:
// nothing of Instagram's loads in the first view; the embed loads only once the block is scrolled near.
import { act, cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { INSTAGRAM_EMBED_URL, INSTAGRAM_PROFILE_URL, InstagramFeed, NEAR_MARGIN } from '@/features/instagram-feed'

type Watcher = { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; disconnected: boolean; targets: Element[] }
let watchers: Watcher[] = []
// When true, the fake browser reports the block as already on screen the moment it is watched (as a real one does).
let onScreenAtStart = false

class FakeObserver {
  watcher: Watcher
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.watcher = { callback, options, disconnected: false, targets: [] }
    watchers.push(this.watcher)
  }
  observe(target: Element) {
    this.watcher.targets.push(target)
    if (onScreenAtStart)
      queueMicrotask(() =>
        this.watcher.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], {} as IntersectionObserver),
      )
  }
  unobserve() {}
  disconnect() {
    this.watcher.disconnected = true
  }
  takeRecords() {
    return []
  }
}

const scrollNear = (near: boolean) =>
  act(() => {
    for (const w of watchers)
      w.callback([{ isIntersecting: near, target: w.targets[0] } as IntersectionObserverEntry], {} as IntersectionObserver)
  })

beforeEach(() => {
  watchers = []
  onScreenAtStart = false
  ;(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver
})
afterEach(() => {
  cleanup()
  delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver
})

describe('the first view', () => {
  it('the server HTML has the profile link and no Instagram frame or script', () => {
    const html = renderToStaticMarkup(createElement(InstagramFeed))
    expect(html).toContain(`href="${INSTAGRAM_PROFILE_URL}"`)
    expect(html).not.toMatch(/<iframe|<script|embed\.js/i)
  })

  it('before the block is scrolled near, nothing of Instagram loads; the space is kept so nothing jumps', () => {
    render(createElement(InstagramFeed))
    expect(document.querySelector('iframe')).toBeNull()
    scrollNear(false)
    expect(document.querySelector('iframe')).toBeNull()
    expect(screen.getByTestId('instagram-placeholder').style.minHeight).not.toBe('')
  })

  it('watches for the block coming near, a little before it is on screen', () => {
    render(createElement(InstagramFeed))
    expect(watchers).toHaveLength(1)
    expect(watchers[0].options?.rootMargin).toBe(NEAR_MARGIN)
    expect(NEAR_MARGIN).toBe('200px 0px')
  })
})

describe('scrolled near', () => {
  it("loads Instagram's own profile embed, sandboxed and lazy, and stops watching", () => {
    render(createElement(InstagramFeed))
    scrollNear(true)
    const frame = document.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe(INSTAGRAM_EMBED_URL)
    expect(INSTAGRAM_EMBED_URL).toBe('https://www.instagram.com/zeuskickshyd/embed')
    expect(frame.getAttribute('title')).toMatch(/instagram/i)
    expect(frame.getAttribute('loading')).toBe('lazy')
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')
    expect(watchers[0].disconnected).toBe(true)
  })

  it('the profile link stays, for anyone the embed does not reach', () => {
    render(createElement(InstagramFeed))
    scrollNear(true)
    const link = screen.getByRole('link', { name: /@zeuskickshyd/ })
    expect(link.getAttribute('href')).toBe(INSTAGRAM_PROFILE_URL)
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })
})

describe('a browser that cannot tell when the block is near', () => {
  it('shows the profile link only and never loads the embed', () => {
    delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver
    render(createElement(InstagramFeed))
    expect(document.querySelector('iframe')).toBeNull()
    expect(screen.getByRole('link', { name: /@zeuskickshyd/ })).toBeTruthy()
  })
})

describe('review findings (17 Dec 2026)', () => {
  it('a block already on screen when the page opens loads at once', async () => {
    onScreenAtStart = true
    render(createElement(InstagramFeed))
    await act(async () => {
      await Promise.resolve()
    })
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
  })

  it('told several times that it is near, it still loads one embed', () => {
    render(createElement(InstagramFeed))
    scrollNear(true)
    scrollNear(true)
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
  })

  it('a page left before the block came near stops watching and loads nothing', () => {
    const { unmount } = render(createElement(InstagramFeed))
    unmount()
    expect(watchers.every((w) => w.disconnected)).toBe(true)
    expect(document.querySelector('iframe')).toBeNull()
  })
})
