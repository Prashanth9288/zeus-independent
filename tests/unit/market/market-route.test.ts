import { describe, expect, it, vi } from 'vitest'

import { handleMarketQueue, handleMarketResults, MAX_RESULTS_BYTES, type MarketRouteDeps, type MarketStore } from '@/server/market'

// B-5.2 (guide section 8.2): the two market routes the daily job calls. Only the system account's key gets in; anyone
// else, signed in or not, gets 403, and the caller is judged before the body is read.

const TODAY = '2027-03-10'

function emptyStore(): MarketStore & { saved: unknown[] } {
  const saved: unknown[] = []
  return {
    saved,
    activeWatches: async () => [
      { id: 1, handle: 'w-1', brandHandle: 'atelier-a', status: 'active', reference: 'REF-1', modelKey: null, retailUsd: null, retailSourceUrl: null, retailCheckedOn: null },
    ],
    clickCounts: async () => new Map(),
    pastLookups: async () => [],
    saveLookup: async (entry) => {
      saved.push(entry)
    },
  }
}

const deps = (role: string | null, store = emptyStore()): MarketRouteDeps & { store: ReturnType<typeof emptyStore> } => ({
  authenticate: vi.fn(async () => (role === null ? null : { role })),
  today: () => TODAY,
  store,
})

const post = (body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  new Request('https://zi.example/api/market/results', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })

describe('who may call the market routes', () => {
  it.each([null, 'owner', 'editor', 'sales', 'nobody-role'])('refuses %s with 403, for the queue and for results', async (role) => {
    const d = deps(role)
    const queue = await handleMarketQueue(post({}), d)
    expect(queue.status).toBe(403)
    expect(queue.headers.get('cache-control')).toBe('no-store')
    const results = await handleMarketResults(post({ date: TODAY, lines: [] }), d)
    expect(results.status).toBe(403)
    expect(d.store.saved).toEqual([])
  })

  it('judges the caller before reading the body', async () => {
    const request = post({ lines: [] })
    const read = vi.spyOn(request, 'json')
    const text = vi.spyOn(request, 'text')
    await handleMarketResults(request, deps('owner'))
    expect(read).not.toHaveBeenCalled()
    expect(text).not.toHaveBeenCalled()
  })

  it('the system account gets today’s queue', async () => {
    const response = await handleMarketQueue(post({}), deps('system'))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      ok: true,
      date: TODAY,
      blocked: false,
      exhausted: [],
      items: [{ watchId: 1, watch: 'w-1', brand: 'atelier-a', reference: 'REF-1', modelKey: null, due: 'new' }],
    })
  })
})

describe('what the results route accepts', () => {
  it('writes the results and answers with the day’s summary', async () => {
    const d = deps('system')
    const response = await handleMarketResults(post({ date: TODAY, lines: [{ watch: 'w-1', listings: [] }] }), d)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, date: TODAY, looked: 1, notes: 0, nothingWritten: 1, ignored: [], failed: [], blocked: false })
    expect(d.store.saved).toEqual([
      { watchId: 1, note: null, dates: { noDataUntil: '2027-04-09' }, row: expect.objectContaining({ watchId: 1, outcome: 'no_data', date: TODAY }) },
    ])
  })

  it('results planned just before midnight (UTC) count for the queue’s day; an older day is refused', async () => {
    const yesterday = '2027-03-09'
    const ok = await handleMarketResults(post({ date: yesterday, lines: [{ watch: 'w-1', listings: [] }] }), deps('system'))
    expect(await ok.json()).toMatchObject({ ok: true, date: yesterday, looked: 1 })
    const d = deps('system')
    const old = await handleMarketResults(post({ date: '2027-03-08', lines: [] }), d)
    expect(old.status).toBe(400)
    expect(d.store.saved).toEqual([])
  })

  it('refuses a stated length that is not a whole number (400)', async () => {
    const response = await handleMarketResults(post({ date: TODAY, lines: [] }, { 'content-type': 'application/json', 'content-length': 'lots' }), deps('system'))
    expect(response.status).toBe(400)
  })

  it('stops reading a body without a stated length once it passes the limit', async () => {
    let pulled = 0
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024))
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 1000) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const request = new Request('https://zi.example/api/market/results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit)
    expect((await handleMarketResults(request, deps('system'))).status).toBe(413)
    expect(pulled).toBeLessThan(40)
  })

  it('refuses a body that is not JSON by its content type (415)', async () => {
    expect((await handleMarketResults(post({ lines: [] }, { 'content-type': 'text/plain' }), deps('system'))).status).toBe(415)
  })

  it('refuses a body larger than the limit (413), by its stated length and by what arrives', async () => {
    const big = JSON.stringify({ lines: [], pad: 'x'.repeat(MAX_RESULTS_BYTES) })
    expect((await handleMarketResults(post(big, { 'content-type': 'application/json', 'content-length': String(big.length) }), deps('system'))).status).toBe(413)
    expect((await handleMarketResults(post(big), deps('system'))).status).toBe(413)
  })

  it.each([
    ['broken JSON', '{"lines": ['],
    ['a body of the wrong shape', JSON.stringify({ lines: 'none' })],
  ])('refuses %s (400) and writes nothing', async (_label, body) => {
    const d = deps('system')
    const response = await handleMarketResults(post(body), d)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ ok: false, error: expect.any(String) })
    expect(d.store.saved).toEqual([])
  })

  it('a failing table write is named in the answer, never a silent success', async () => {
    const store = emptyStore()
    store.saveLookup = async () => {
      throw new Error('database gone')
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await handleMarketResults(post({ date: TODAY, lines: [{ watch: 'w-1', listings: [] }] }), deps('system', store))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, looked: 0, failed: ['w-1'] })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})
