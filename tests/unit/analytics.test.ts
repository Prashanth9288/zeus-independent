// @vitest-environment jsdom
// B-2.1: track() sends the five GA4 events (contract C14) with brand, watch, country and currency. The measurement
// ID comes from the environment (AP-21): without it, and on the server, track() sends nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { track, ZI_EVENTS } from '@/lib/analytics'

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] }
const win = () => window as GtagWindow
const ID = 'G-TEST000000'

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GA4_MEASUREMENT_ID', ID)
  delete win().gtag
  delete win().dataLayer
})
afterEach(() => {
  vi.unstubAllEnvs()
  delete win().gtag
  delete win().dataLayer
})

describe('track()', () => {
  it('sends each of the five events once through gtag, with its fields and the measurement ID', () => {
    const gtag = vi.fn()
    win().gtag = gtag
    for (const event of ZI_EVENTS) {
      gtag.mockClear()
      track(event, { brand: 'f-p-journe', watch: 'fpj-cb', country: 'IN', currency: 'USD' })
      expect(gtag).toHaveBeenCalledTimes(1)
      expect(gtag).toHaveBeenCalledWith('event', event, {
        brand: 'f-p-journe',
        watch: 'fpj-cb',
        country: 'IN',
        currency: 'USD',
        send_to: ID,
      })
    }
  })

  it('leaves out the fields it was not given (no empty or undefined values reach GA4)', () => {
    const gtag = vi.fn()
    win().gtag = gtag
    track('zi_sell', { brand: 'f-p-journe', watch: undefined, country: '' })
    expect(gtag).toHaveBeenCalledWith('event', 'zi_sell', { brand: 'f-p-journe', send_to: ID })
    gtag.mockClear()
    track('zi_view_brand')
    expect(gtag).toHaveBeenCalledWith('event', 'zi_view_brand', { send_to: ID })
  })

  it('queues the event on dataLayer in the gtag form when gtag.js has not loaded yet', () => {
    track('zi_enquiry', { brand: 'f-p-journe', watch: 'fpj-cb' })
    const queued = win().dataLayer
    expect(queued).toHaveLength(1)
    // gtag.js reads queued calls as `arguments` objects, not arrays.
    const entry = queued?.[0] as IArguments
    expect(Object.prototype.toString.call(entry)).toBe('[object Arguments]')
    expect([...entry]).toEqual(['event', 'zi_enquiry', { brand: 'f-p-journe', watch: 'fpj-cb', send_to: ID }])
  })

  it('sends nothing without a measurement ID (local work, tests, previews)', () => {
    vi.stubEnv('NEXT_PUBLIC_GA4_MEASUREMENT_ID', '')
    const gtag = vi.fn()
    win().gtag = gtag
    track('zi_enquiry', { brand: 'f-p-journe' })
    expect(gtag).not.toHaveBeenCalled()
    expect(win().dataLayer).toBeUndefined()
  })

  it('sends nothing for a measurement ID that is not a GA4 ID', () => {
    vi.stubEnv('NEXT_PUBLIC_GA4_MEASUREMENT_ID', 'UA-12345-1')
    const gtag = vi.fn()
    win().gtag = gtag
    track('zi_enquiry')
    expect(gtag).not.toHaveBeenCalled()
  })

  it('never throws, even when gtag itself throws (a click must still open WhatsApp)', () => {
    win().gtag = () => {
      throw new Error('blocked by an ad blocker')
    }
    expect(() => track('zi_enquiry', { brand: 'f-p-journe' })).not.toThrow()
  })
})
