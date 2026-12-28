// A-2.8, AP-21: the European Central Bank's daily file as the rate source. No network: the file below has the bank's
// layout with made-up numbers, and fetch is a stand-in.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ECB_DAILY_URL, ecbSource, readEcbRates } from '@/server/fx/ecb'

const file = (cubes: string, day = "<Cube time='2026-12-28'>") => `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
	<gesmes:subject>Reference rates</gesmes:subject>
	<Cube>
		${day}
${cubes}
		</Cube>
	</Cube>
</gesmes:Envelope>`
const cube = (currency: string, rate: string) => `			<Cube currency='${currency}' rate='${rate}'/>`
const GOOD = file([cube('USD', '1.25'), cube('INR', '100'), cube('GBP', '0.8')].join('\n'))

const answer = (body: string, init?: ResponseInit) => vi.fn(async () => new Response(body, init))
afterEach(() => vi.unstubAllGlobals())

describe('readEcbRates: from units for one euro to units for one US dollar', () => {
  it('divides each rate by the dollar rate, and adds the euro itself', () => {
    expect(readEcbRates(GOOD)).toEqual([
      { currency: 'EUR', date: '2026-12-28', perUsd: 0.8 },
      { currency: 'INR', date: '2026-12-28', perUsd: 80 },
      { currency: 'GBP', date: '2026-12-28', perUsd: 0.64 },
    ])
  })

  it('never returns the US dollar, which is the stored currency', () => {
    expect(readEcbRates(GOOD).map((rate) => rate.currency)).not.toContain('USD')
  })

  it('reads the same file written with double quotes', () => {
    expect(readEcbRates(GOOD.replace(/'/g, '"'))).toEqual(readEcbRates(GOOD))
  })

  it.each([
    ['no US dollar rate', file(cube('INR', '100'))],
    ['a US dollar rate of zero', file([cube('USD', '0'), cube('INR', '100')].join('\n'))],
    ['no date', file(cube('USD', '1.25'), '<Cube>')],
    ['two dates', GOOD + GOOD],
    ['a web page instead of the file', '<html><body>Access denied</body></html>'],
    ['nothing', ''],
  ])('refuses a file with %s instead of guessing', (_, xml) => {
    expect(() => readEcbRates(xml)).toThrow('European Central Bank')
  })
})

describe('ecbSource', () => {
  it('asks the one fixed address, past every cache, follows no redirect and gives up on its own', async () => {
    const fetched = answer(GOOD)
    vi.stubGlobal('fetch', fetched)
    expect(await ecbSource.fetchRates()).toHaveLength(3)
    expect(ECB_DAILY_URL).toBe('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml')
    expect(fetched).toHaveBeenCalledTimes(1)
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(ECB_DAILY_URL)
    expect(init).toMatchObject({ cache: 'no-store', redirect: 'error' })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('throws when the bank answers with an error', async () => {
    vi.stubGlobal('fetch', answer(GOOD, { status: 503 }))
    await expect(ecbSource.fetchRates()).rejects.toThrow('503')
  })

  it('is named in full, because the name is stored with every row as its source', () => {
    expect(ecbSource.name).toBe('European Central Bank euro reference rates')
  })
})
