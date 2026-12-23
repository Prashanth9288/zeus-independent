import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Ga4, ga4Snippet } from '@/app/(frontend)/ga4'

// A-2.12: contract C14 has Person A's layout load gtag.js when a measurement ID is set. The ID here is made up.
const ID = 'G-TEST123'

describe('the Google Analytics loader', () => {
  it('loads nothing until a measurement ID is set', () => {
    for (const id of [undefined, '', 'UA-1', 'G-x"></script><script>alert(1)//', "G-ABC');alert(1);('"]) {
      expect(renderToStaticMarkup(<Ga4 id={id} />), String(id)).toBe('')
    }
  })

  it('loads gtag.js once, for that ID', () => {
    const html = renderToStaticMarkup(<Ga4 id={ID} />)
    expect(html).toContain(`src="https://www.googletagmanager.com/gtag/js?id=${ID}"`)
    expect(html.match(/<script/g)).toHaveLength(2)
  })

  it('queues events from the start, the way track() sends them', () => {
    const w: { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void } = {}
    new Function('window', ga4Snippet(ID))(w)
    w.gtag!('event', 'zi_view_brand', { brand: 'sample-atelier' })
    const queued = w.dataLayer!.map((entry) => Array.from(entry as ArrayLike<unknown>))
    expect(queued.map((call) => call[0])).toEqual(['js', 'config', 'event'])
    expect(queued[1][1]).toBe(ID)
    expect(queued[2]).toEqual(['event', 'zi_view_brand', { brand: 'sample-atelier' }])
  })
})
