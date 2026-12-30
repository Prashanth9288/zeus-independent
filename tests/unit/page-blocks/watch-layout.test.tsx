// @vitest-environment jsdom
// B-2.6 follow-up (PRD 4.1, PUB-6, PUB-10): the layout of the watch page. The photos are one strip with its own
// controls, the enquiry button is there once and stays in view, the page says whether the watch is still made and when
// its details were last checked, and links lead back to the brand and to all brands. Made-up sample data only.
import { readFileSync } from 'node:fs'

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const { WatchDetail } = await import('@/features/watch-detail')
const { statusLine } = await import('@/features/watch-detail/status')

const photo = (n: number) => ({
  url: `https://cdn.shopify.com/s/files/sample/${n}.jpg`,
  alt: `Sample Atelier Heritage, view ${n}`,
  credit: `Archive ${n}`,
  sourceUrl: `https://example.com/photos/${n}`,
  position: n,
  fillFrame: false,
})

function page(watch: Record<string, unknown> = {}, photos = [photo(1), photo(2), photo(3)]) {
  return {
    brand: { handle: 'sample-atelier', name: 'Sample Atelier', referenceCount: 1 },
    watch: {
      handle: 'sample-atelier-001',
      brandHandle: 'sample-atelier',
      brandName: 'Sample Atelier',
      title: 'Heritage No. 1',
      subtitle: null,
      reference: 'SA-001',
      editionType: 'regular',
      productionStatus: 'in_production',
      lastChecked: '2026-12-01',
      ...watch,
    },
    photos,
    otherVersions: [],
    marketNote: null,
    valueHistory: [],
  } as unknown as WatchPage
}

const show = (...args: Parameters<typeof page>) => render(<WatchDetail page={page(...args)} />)
const classesOf = (el: Element | null | undefined) => [...(el?.classList ?? [])]

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  cleanup()
})

describe('the way back', () => {
  it('links to all brands and to the brand, and names this watch as the current page', () => {
    show()
    const trail = within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    expect(trail.getByRole('link', { name: 'All brands' }).getAttribute('href')).toBe('/')
    expect(trail.getByRole('link', { name: 'Sample Atelier' }).getAttribute('href')).toBe(
      '/brands/sample-atelier',
    )
    expect(trail.getAllByRole('link')).toHaveLength(2)
    expect(trail.getByText('Heritage No. 1').getAttribute('aria-current')).toBe('page')
  })
})

describe('what we know about the watch', () => {
  it.each([
    ['in_production', 'regular', 'In production'],
    ['in_production', 'limited', 'In production, limited edition'],
    ['discontinued', 'regular', 'Discontinued'],
    ['discontinued', 'limited', 'Discontinued, limited edition'],
    ['discontinued', 'discontinued', 'Discontinued'],
    ['not_confirmed', 'discontinued', 'Discontinued'],
    ['not_confirmed', 'limited', 'Limited edition'],
    ['unique_or_commission', 'regular', 'Unique piece or commission'],
    ['unique_or_commission', 'unique', 'Unique piece'],
    // The two would contradict each other; the row "Edition" in the details still says how many were made.
    ['unique_or_commission', 'limited', 'Unique piece or commission'],
    ['not_confirmed', 'unique', 'Unique piece'],
    ['in_production', 'unknown', 'In production'],
  ] as const)('%s and %s read as "%s"', (productionStatus, editionType, words) => {
    expect(statusLine({ productionStatus, editionType })).toBe(words)
    show({ productionStatus, editionType })
    expect(screen.getByTestId('watch-status').textContent).toBe(words)
  })

  it('a status nobody has confirmed is left out, never guessed', () => {
    expect(statusLine({ productionStatus: 'not_confirmed', editionType: 'unknown' })).toBeNull()
    expect(statusLine({ productionStatus: 'not_confirmed', editionType: 'regular' })).toBeNull()
    show({ productionStatus: 'not_confirmed', editionType: 'unknown' })
    expect(screen.queryByTestId('watch-status')).toBeNull()
  })

  it('says when the details were last checked, and nothing without a real day', () => {
    show()
    expect(screen.getByTestId('last-checked').textContent).toBe(
      'Details last checked 1 December 2026',
    )
    for (const lastChecked of [null, '', 'soon', undefined]) {
      cleanup()
      show({ lastChecked })
      expect(screen.queryByTestId('last-checked')).toBeNull()
    }
  })
})

describe('the photos are one strip', () => {
  const strip = () => screen.getByRole('group', { name: 'Photos of Heritage No. 1' })
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
  const previous = () => fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }))
  // jsdom lays nothing out, so each photo is given the place it would have.
  const layOut = () =>
    [...strip().children].forEach((slide, n) =>
      Object.defineProperty(slide, 'offsetLeft', { value: n * 300, configurable: true }),
    )

  it('holds every photo with its own credit in the server markup, so it works before any script runs', () => {
    const html = document.createElement('div')
    html.innerHTML = renderToStaticMarkup(<WatchDetail page={page()} />)
    const slides = [...html.querySelectorAll('[role="group"] > figure')]
    expect(slides).toHaveLength(3)
    slides.forEach((slide, n) => {
      expect(slide.querySelectorAll('img')).toHaveLength(1)
      expect(slide.textContent).toContain(`Photo: Archive ${n + 1}`)
      expect(slide.textContent).toContain('Ask us to remove it')
    })
  })

  it('never shows a photo without its credit: there are as many photos as credits', () => {
    const { container } = show()
    expect(container.querySelectorAll('img')).toHaveLength(3)
    expect(screen.getAllByText(/^Photo: /)).toHaveLength(3)
  })

  it('can take the focus, so the arrow keys move it', () => {
    show()
    expect(strip().tabIndex).toBe(0)
  })

  it('Next and Previous move one photo and go round at the ends', () => {
    show()
    layOut()
    const at = () => [screen.getByText(/^\d of \d$/).textContent, strip().scrollLeft]
    expect(at()).toEqual(['1 of 3', 0])
    next()
    expect(at()).toEqual(['2 of 3', 300])
    next()
    expect(at()).toEqual(['3 of 3', 600])
    next()
    expect(at()).toEqual(['1 of 3', 0])
    previous()
    expect(at()).toEqual(['3 of 3', 600])
  })

  it('two quick presses move two photos, though the strip is still moving', () => {
    show()
    layOut()
    next()
    strip().scrollLeft = 20
    fireEvent.scroll(strip())
    next()
    expect(screen.getByText('3 of 3')).toBeTruthy()
  })

  it('a swipe changes the count once the strip has come to rest', () => {
    vi.useFakeTimers()
    show()
    layOut()
    strip().scrollLeft = 310
    fireEvent.scroll(strip())
    expect(screen.getByText('1 of 3')).toBeTruthy()
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByText('2 of 3')).toBeTruthy()
  })

  it('counts the last photo at the end of the strip, though it cannot reach the left edge there', () => {
    vi.useFakeTimers()
    show()
    layOut()
    Object.defineProperty(strip(), 'scrollWidth', { value: 900, configurable: true })
    Object.defineProperty(strip(), 'clientWidth', { value: 500, configurable: true })
    strip().scrollLeft = 400 // the end: nearer to photo 2 (at 300) than to photo 3 (at 600)
    fireEvent.scroll(strip())
    act(() => vi.advanceTimersByTime(500))
    expect(screen.getByText('3 of 3')).toBeTruthy()
  })

  // A low, wide screen: photos of 300 in a strip of 900, so the last three are in view together at the end.
  const lowScreen = (scrollWidth = 1500) => {
    layOut()
    Object.defineProperty(strip(), 'scrollWidth', { value: scrollWidth, configurable: true })
    Object.defineProperty(strip(), 'clientWidth', { value: 900, configurable: true })
  }

  it('every press moves the strip, also when several photos are in view at its end', () => {
    show({}, [1, 2, 3, 4, 5].map(photo))
    lowScreen()
    const at = () => [screen.getByText(/^\d of \d$/).textContent, strip().scrollLeft]
    previous()
    expect(at()).toEqual(['5 of 5', 600])
    previous()
    expect(at()).toEqual(['2 of 5', 300])
    next()
    expect(at()).toEqual(['5 of 5', 600])
    next()
    expect(at()).toEqual(['1 of 5', 0])
  })

  it('has no buttons while every photo is in view, and has them again when one is not', () => {
    let measure = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          measure = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    show()
    lowScreen(900)
    act(() => measure())
    expect(screen.queryByRole('button', { name: /photo/ })).toBeNull()
    expect(strip().hasAttribute('tabindex')).toBe(false)
    lowScreen(1500)
    act(() => measure())
    expect(screen.getByRole('button', { name: 'Next photo' })).toBeTruthy()
    expect(strip().tabIndex).toBe(0)
  })

  it('starts again at the first photo when an open pop-up switches to another watch', () => {
    const { rerender } = show()
    layOut()
    next()
    next()
    const other = page({ handle: 'sample-atelier-002', title: 'Heritage No. 2' }, [
      photo(4),
      photo(5),
    ])
    rerender(<WatchDetail page={other} />)
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  it('tells a screen reader which photo is shown', () => {
    show()
    expect(screen.getByText('1 of 3').closest('[aria-live="polite"]')).toBeTruthy()
  })

  it('one photo has no controls, and no photo leaves no empty strip', () => {
    show({}, [photo(1)])
    expect(strip().hasAttribute('tabindex')).toBe(false)
    expect(screen.queryByRole('button', { name: /photo/ })).toBeNull()
    expect(screen.queryByText(/^\d of \d$/)).toBeNull()
    cleanup()
    const { container } = show({}, [])
    expect(screen.queryByRole('group')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('the name of the watch', () => {
  it('comes before the photos in the page, with nothing to tab to, so the order of the Tab key is the order seen', () => {
    show({ subtitle: 'Blue enamel dial' })
    const title = screen.getByRole('heading', { level: 1 })
    const photos = screen.getByRole('group', { name: 'Photos of Heritage No. 1' })
    expect(title.compareDocumentPosition(photos)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(title.parentElement!.querySelector('a, button, select, input, [tabindex]')).toBeNull()
    expect(title.parentElement!.textContent).toContain('Blue enamel dial')
  })
})

describe('the enquiry button stays in view', () => {
  it('is on the page once, pinned to the bottom of a narrow page and in the panel of a wide one', () => {
    show()
    const enquire = screen.getAllByRole('link', { name: 'Enquire on WhatsApp' })
    expect(enquire).toHaveLength(1)
    const pinned = enquire[0]!.parentElement
    expect(classesOf(pinned)).toEqual(
      expect.arrayContaining(['zi:sticky', 'zi:bottom-0', 'zi:order-last', 'zi:@4xl:static']),
    )
    // It can only stay in view over the whole page when its panel has no box of its own there.
    expect(classesOf(pinned!.parentElement)).toEqual(
      expect.arrayContaining(['zi:contents', 'zi:@4xl:sticky']),
    )
  })

  it('the panel of a wide page scrolls by itself on a screen lower than the panel', () => {
    show()
    const enquire = screen.getByRole('link', { name: 'Enquire on WhatsApp' })
    expect(classesOf(enquire.parentElement!.parentElement)).toEqual(
      // Without box-border the padding would come on top of the height of the screen.
      expect.arrayContaining(['zi:@4xl:box-border', 'zi:@4xl:max-h-svh', 'zi:@4xl:overflow-y-auto']),
    )
  })

  it('takes back exactly the padding of the pop-up, which is written in the stylesheet', () => {
    show()
    const css = readFileSync('src/styles/site.css', 'utf8')
    const steps = [...css.matchAll(/\.zi-sheet \{\s*padding: var\((--zi-space-\d)\)/g)].map(
      ([, name]) => Number(css.match(new RegExp(`${name}: ([\\d.]+)rem`))![1]) / 0.25,
    )
    expect(steps).toHaveLength(2) // a phone, and from 48rem (md)
    const pinned = screen.getByRole('link', { name: 'Enquire on WhatsApp' }).parentElement
    expect(classesOf(pinned).filter((name) => name.includes('.zi-sheet'))).toEqual([
      `zi:[.zi-sheet_&]:-bottom-${steps[0]}`,
      `zi:md:[.zi-sheet_&]:-bottom-${steps[1]}`,
    ])
  })

  it('comes before the details for a keyboard and a screen reader', () => {
    show()
    const enquire = screen.getByRole('link', { name: 'Enquire on WhatsApp' })
    const details = screen.getByRole('region', { name: 'Details' })
    expect(enquire.compareDocumentPosition(details)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps the quote and sell links beside it', () => {
    show()
    expect(screen.getByRole('link', { name: 'Get a quote' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Sell or trade your timepiece' })).toBeTruthy()
  })
})
