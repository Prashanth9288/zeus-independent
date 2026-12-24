// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { EnquiryLink } from '@/features/enquiry/EnquiryLink'

// B-2.2 (LEAD-1): a click on Enquire or Sell also tells our own server, once, without waiting and without breaking
// the link. The browser sends only the click fields; the server adds the country and the time.
const sent: Array<{ url: string; body: unknown }> = []
beforeEach(() => {
  sent.length = 0
  window.history.replaceState({}, '', '/watches/halios-1?utm_source=instagram&utm_medium=x')
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, data: string) => {
      sent.push({ url, body: JSON.parse(data) })
      return true
    },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

it('an enquiry click sends one beacon with exactly the click fields', async () => {
  render(
    <EnquiryLink href="https://wa.me/1" event="zi_enquiry" brand="halios" watch="halios-1">
      Enquire
    </EnquiryLink>,
  )
  fireEvent.click(screen.getByText('Enquire'))
  await flush()
  expect(sent).toEqual([
    {
      url: '/api/enquiry-click',
      body: {
        type: 'enquiry',
        watch: 'halios-1',
        brand: 'halios',
        page: '/watches/halios-1',
        currency: 'USD',
        utmSource: 'instagram',
      },
    },
  ])
})
it('a sell click is sent as type sell', async () => {
  render(
    <EnquiryLink href="https://wa.me/1" event="zi_sell" brand="halios">
      Sell
    </EnquiryLink>,
  )
  fireEvent.click(screen.getByText('Sell'))
  await flush()
  expect(sent).toEqual([
    {
      url: '/api/enquiry-click',
      body: {
        type: 'sell',
        brand: 'halios',
        page: '/watches/halios-1',
        currency: 'USD',
        utmSource: 'instagram',
      },
    },
  ])
})
it('behind the Shopify App Proxy, posts through the proxy and leaves out a utm source it cannot store', async () => {
  window.history.replaceState({}, '', '/apps/zi/watches/halios-1?utm_source=Instagram%20Story')
  render(
    <EnquiryLink href="https://wa.me/1" event="zi_enquiry" brand="halios" watch="halios-1">
      Enquire
    </EnquiryLink>,
  )
  fireEvent.click(screen.getByText('Enquire'))
  expect(sent).toEqual([
    {
      url: '/apps/zi/api/enquiry-click',
      body: {
        type: 'enquiry',
        watch: 'halios-1',
        brand: 'halios',
        page: '/apps/zi/watches/halios-1',
        currency: 'USD',
      },
    },
  ])
})
it('falls back to a keep-alive fetch when the browser has no beacon, and never breaks the link', async () => {
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: undefined })
  const fetchMock = vi.fn(() => Promise.reject(new Error('offline')))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <EnquiryLink href="https://wa.me/1" event="zi_enquiry" watch="halios-1">
      Enquire
    </EnquiryLink>,
  )
  expect(() => fireEvent.click(screen.getByText('Enquire'))).not.toThrow()
  await flush()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock.mock.calls[0]).toMatchObject([
    '/api/enquiry-click',
    { method: 'POST', keepalive: true },
  ])
})
