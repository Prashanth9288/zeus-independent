// @vitest-environment jsdom
// B-2.8 and B-2.6 follow-ups (owner's answers of 26 Dec 2026):
// - AP-17 trust promises: the owner approved two sentences word for word; the footer shows exactly those two.
// - "Limited to 1 piece", never "1 pieces" (issue #97 asks Person A for the same fix in the search copy).
// - B-2.1 / contract C7: an enquiry click records the currency the visitor has chosen (A-2.9), not always US dollars.
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { noteCurrency } from '@/features/currency-switcher/current'
import { clickContext } from '@/features/enquiry/context'
import { LegalFooter } from '@/features/legal/LegalNotice'
import { TRUST_PROMISES } from '@/features/legal/wording'
import { specRows } from '@/features/watch-detail'
import type { WatchDetailData } from '@/server/queries/types'

const AUTHENTICITY =
  'We check every watch for authenticity before we send it. If you report a doubt within 7 days of delivery and the watch is proved not genuine under our terms, we refund the full price you paid.'
const DAMAGED =
  'If your watch arrives damaged, tell us within 24 hours of delivery. If we approve your claim, we replace the watch or refund it.'

afterEach(() => {
  cleanup()
  noteCurrency('USD')
})

describe('the footer promises (AP-17, approved 26 Dec 2026)', () => {
  it('are exactly the two approved sentences, in order', () => {
    expect([...TRUST_PROMISES]).toEqual([AUTHENTICITY, DAMAGED])
  })

  it('never promise what is not true: no provenance file, live video viewing or buy-back', () => {
    const all = TRUST_PROMISES.join(' ').toLowerCase()
    for (const word of ['provenance', 'video', 'buy-back', 'buy back', 'buyback']) expect(all).not.toContain(word)
  })

  it('the footer shows both as a list', () => {
    const { container } = render(<LegalFooter />)
    const footer = container.querySelector('footer') as HTMLElement
    const items = within(footer).getAllByRole('listitem').map((li: HTMLElement) => li.textContent)
    expect(items).toEqual([AUTHENTICITY, DAMAGED])
    expect(screen.getByText(DAMAGED)).toBeTruthy()
  })
})

const edition = (limitedTo: number | null) =>
  specRows({ limitedTo } as unknown as WatchDetailData).find(([label]) => label === 'Edition')?.[1] ?? null

describe('the edition line', () => {
  it('says "Limited to 1 piece" for one piece', () => {
    expect(edition(1)).toBe('Limited to 1 piece')
  })

  it('says "pieces" for more than one, and nothing when there is no limit', () => {
    expect(edition(50)).toBe('Limited to 50 pieces')
    expect(edition(null)).toBeNull()
  })
})

describe('the currency an enquiry click records', () => {
  it('is US dollars until the visitor chooses another currency', () => {
    expect(clickContext()).toEqual({ currency: 'USD' })
  })

  it('follows the currency the visitor has chosen', () => {
    noteCurrency('EUR')
    expect(clickContext()).toEqual({ currency: 'EUR' })
    noteCurrency('INR')
    expect(clickContext()).toEqual({ currency: 'INR' })
  })
})
