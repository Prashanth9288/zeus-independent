// B-5.4 (PRD ADM-8): the scheduled link check behind the stale-data report. It asks each photo and source address
// once a day, a few seconds apart per site, reads robots.txt first for a source and honours it, never retries a
// refusal or a human check the same day, and stores each address's status and the day it was checked (LinkChecks).
import { describe, expect, it } from 'vitest'

import {
  isPublicAddress,
  linkCheckJob,
  makePinnedSend,
  pinnedSend,
  LINK_CHECK_AGENT,
  type LinkRecord,
  robotsAllows,
  runLinkCheck,
} from '@/server/monitoring/link-check'

type Reply = { status: number; headers?: Record<string, string>; body?: string }

/** A stand-in for fetch: answers by address and records every request (address, method, user agent). */
function fakeWeb(replies: Record<string, Reply | 'throw'>) {
  const asked: Array<{ url: string; method: string; agent: string | null; redirect: string | undefined }> = []
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    asked.push({ url, method, agent: new Headers(init?.headers).get('user-agent'), redirect: init?.redirect })
    const reply = replies[url]
    if (reply === 'throw') throw Object.assign(new Error('connect failed'), { name: 'TypeError' })
    if (!reply) return new Response(null, { status: 404 })
    return new Response(method === 'HEAD' ? null : (reply.body ?? null), { status: reply.status, headers: reply.headers })
  }) as typeof fetch
  return { send, asked }
}

const DAY = '2027-03-10'
const at = (time: string) => new Date(`${DAY}T${time}Z`)

function harness(replies: Record<string, Reply | 'throw'>, previous: LinkRecord[] = []) {
  const web = fakeWeb(replies)
  const saved: LinkRecord[] = []
  const waits: number[] = []
  let clock = at('03:00:00').getTime()
  const deps = {
    send: web.send,
    previous: (url: string) => previous.find((r) => r.url === url),
    save: async (record: LinkRecord) => {
      saved.push(record)
    },
    resolveHost: async (_host: string): Promise<string[]> => ['93.184.216.34'],
    sleep: async (ms: number) => {
      waits.push(ms)
      clock += ms
    },
    now: () => new Date(clock),
  }
  return { web, saved, waits, deps }
}

const SHOP_PHOTO = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/a.jpg'
const SOURCE = 'https://www.example-auctions.com/lot/42'
const ROBOTS = 'https://www.example-auctions.com/robots.txt'

describe('robotsAllows', () => {
  it('honours the longest matching rule for our agent, or for * when no group names it', () => {
    const robots = 'User-agent: *\nDisallow: /private\nAllow: /private/open\n\nUser-agent: OtherBot\nDisallow: /'
    expect(robotsAllows(robots, 'https://a.com/lot/1')).toBe(true)
    expect(robotsAllows(robots, 'https://a.com/private/x')).toBe(false)
    expect(robotsAllows(robots, 'https://a.com/private/open/1')).toBe(true)
  })

  it('uses only the group that names our agent when there is one', () => {
    const robots = `User-agent: *\nDisallow: /\n\nUser-agent: ${LINK_CHECK_AGENT}\nDisallow: /cart`
    expect(robotsAllows(robots, 'https://a.com/lot/1')).toBe(true)
    expect(robotsAllows(robots, 'https://a.com/cart')).toBe(false)
  })

  it('understands * and $ in a path, and an empty Disallow allows everything', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /*.pdf$', 'https://a.com/files/x.pdf')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /*.pdf$', 'https://a.com/files/x.pdf?y=1')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow:', 'https://a.com/anything')).toBe(true)
    expect(robotsAllows('', 'https://a.com/anything')).toBe(true)
  })
})

describe('isPublicAddress', () => {
  it('refuses private, loopback, link-local and unspecified addresses, IPv4 and IPv6', () => {
    for (const ip of ['10.0.0.1', '172.16.5.4', '192.168.1.1', '127.0.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1'])
      expect(isPublicAddress(ip), ip).toBe(false)
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true)
  })
})

describe('runLinkCheck', () => {
  it('records a dead photo and a dead source with their status and the day they were checked', async () => {
    const h = harness({
      [SHOP_PHOTO]: { status: 404 },
      [ROBOTS]: { status: 200, body: 'User-agent: *\nDisallow: /admin' },
      [SOURCE]: { status: 410 },
    })
    const result = await runLinkCheck({ ...h.deps, links: [{ url: SHOP_PHOTO, kind: 'photo' }, { url: SOURCE, kind: 'source' }] })
    expect(result).toEqual({ checked: 2, skipped: 0, notChecked: 0, failed: 0 })
    expect(h.saved).toEqual([
      { url: SHOP_PHOTO, kind: 'photo', state: 'broken', status: 404, reason: 'HTTP 404', lastChecked: expect.stringMatching(/^2027-03-10T/) },
      { url: SOURCE, kind: 'source', state: 'broken', status: 410, reason: 'HTTP 410', lastChecked: expect.stringMatching(/^2027-03-10T/) },
    ])
  })

  it('reads robots.txt before a source, sends our agent, follows no redirect, and records a working link as ok', async () => {
    const h = harness({ [ROBOTS]: { status: 200, body: 'User-agent: *\nAllow: /' }, [SOURCE]: { status: 200 } })
    await runLinkCheck({ ...h.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(h.web.asked.map((a) => [a.url, a.method])).toEqual([[ROBOTS, 'GET'], [SOURCE, 'HEAD']])
    expect(h.web.asked.every((a) => a.agent?.includes(LINK_CHECK_AGENT) && a.redirect === 'manual')).toBe(true)
    expect(h.saved[0]).toMatchObject({ state: 'ok', status: 200 })
  })

  it('does not ask a source that robots.txt refuses: it is recorded as blocked', async () => {
    const h = harness({ [ROBOTS]: { status: 200, body: 'User-agent: *\nDisallow: /lot/' }, [SOURCE]: { status: 200 } })
    await runLinkCheck({ ...h.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(h.web.asked.map((a) => a.url)).toEqual([ROBOTS])
    expect(h.saved[0]).toMatchObject({ state: 'blocked', status: null, reason: 'robots.txt does not allow it' })
  })

  it('treats a robots.txt that cannot be read (server error, no answer) as a refusal, and a missing one as no rules', async () => {
    const down = harness({ [ROBOTS]: { status: 503 }, [SOURCE]: { status: 200 } })
    await runLinkCheck({ ...down.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(down.saved[0]).toMatchObject({ state: 'blocked', reason: 'robots.txt could not be read (HTTP 503)' })
    expect(down.web.asked.map((a) => a.url)).toEqual([ROBOTS])

    const missing = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 } })
    await runLinkCheck({ ...missing.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(missing.saved[0]).toMatchObject({ state: 'ok', status: 200 })
  })

  it('records a refusal or a human check as blocked, never as broken', async () => {
    // Three sites: after a refusal the run asks nothing more of the same site (tested below).
    const other = 'https://www.example-dealer.com/item/43'
    const third = 'https://www.example-house.com/lot/44'
    const h = harness({
      [ROBOTS]: { status: 404 },
      [SOURCE]: { status: 403 },
      [other]: { status: 429 },
      [third]: { status: 503, headers: { 'cf-mitigated': 'challenge' } },
    })
    await runLinkCheck({ ...h.deps, links: [SOURCE, other, third].map((url) => ({ url, kind: 'source' as const })) })
    expect(h.saved.map((r) => [r.state, r.status, r.reason])).toEqual([
      ['blocked', 403, 'refused (HTTP 403)'],
      ['blocked', 429, 'refused (HTTP 429)'],
      ['blocked', 503, 'human check'],
    ])
  })

  it('does not retry a blocked address the same day, and asks it again the next day', async () => {
    const blocked: LinkRecord = { url: SOURCE, kind: 'source', state: 'blocked', status: 403, reason: 'refused (HTTP 403)', lastChecked: `${DAY}T01:00:00.000Z` }
    const sameDay = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 } }, [blocked])
    expect(await runLinkCheck({ ...sameDay.deps, links: [{ url: SOURCE, kind: 'source' }] })).toEqual({ checked: 0, skipped: 1, notChecked: 0, failed: 0 })
    expect(sameDay.web.asked).toEqual([])
    expect(sameDay.saved).toEqual([])

    const nextDay = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 } }, [{ ...blocked, lastChecked: '2027-03-09T23:00:00.000Z' }])
    await runLinkCheck({ ...nextDay.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(nextDay.saved[0]).toMatchObject({ state: 'ok', status: 200 })
  })

  it('asks the same site a few seconds apart, and reads its robots.txt only once a run', async () => {
    const other = 'https://www.example-auctions.com/lot/43'
    const h = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 }, [other]: { status: 200 } })
    await runLinkCheck({ ...h.deps, gapMs: 3000, links: [{ url: SOURCE, kind: 'source' }, { url: other, kind: 'source' }] })
    expect(h.web.asked.map((a) => a.url)).toEqual([ROBOTS, SOURCE, other])
    // Before the page after robots.txt, and before the second page: one wait each.
    expect(h.waits).toEqual([3000, 3000])
  })

  it('never asks an address that is not a public web link: a photo off Shopify Files, a private host, words', async () => {
    const h = harness({})
    h.deps.resolveHost = async (host: string) => (host === 'intranet.example.com' ? ['10.1.2.3'] : ['93.184.216.34'])
    await runLinkCheck({
      ...h.deps,
      links: [
        { url: 'https://images.example.com/a.jpg', kind: 'photo' },
        { url: 'https://intranet.example.com/page', kind: 'source' },
        { url: 'see the brand catalogue', kind: 'source' },
      ],
    })
    expect(h.web.asked).toEqual([])
    expect(h.saved.map((r) => [r.state, r.reason])).toEqual([
      ['broken', 'not a Shopify Files photo address'],
      ['broken', 'the host is a private address'],
      ['broken', 'not a full web address'],
    ])
  })

  it('records an address that does not answer as broken, with no status', async () => {
    const h = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: 'throw' })
    await runLinkCheck({ ...h.deps, links: [{ url: SOURCE, kind: 'source' }] })
    expect(h.saved[0]).toMatchObject({ state: 'broken', status: null, reason: 'no answer (TypeError)' })
  })

  it('stops asking when its time budget is used up; the rest are counted, not saved', async () => {
    const other = 'https://www.example-auctions.com/lot/43'
    const h = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 }, [other]: { status: 200 } })
    const result = await runLinkCheck({ ...h.deps, gapMs: 5000, budgetMs: 4000, links: [{ url: SOURCE, kind: 'source' }, { url: other, kind: 'source' }] })
    expect(result).toEqual({ checked: 1, skipped: 0, notChecked: 1, failed: 0 })
    expect(h.saved.map((r) => r.url)).toEqual([SOURCE])
  })
})

// --- Review fixes (security and code review, 24 Dec 2026) ----------------------------------------------------------

describe('review: robots.txt matching', () => {
  it('a rule with many wildcards is matched in linear time, never by backtracking', () => {
    const robots = `User-agent: *\nDisallow: /${'*a'.repeat(40)}*X`
    const started = performance.now()
    expect(robotsAllows(robots, `https://a.com/${'a'.repeat(200)}`)).toBe(true)
    expect(robotsAllows(robots, `https://a.com/${'a'.repeat(200)}X`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('Allow wins a tie of equal length, whatever the order of the lines', () => {
    expect(robotsAllows('User-agent: *\nAllow: /lot\nDisallow: /lot', 'https://a.com/lot/1')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /lot\nAllow: /lot', 'https://a.com/lot/1')).toBe(true)
  })

  it('the longest rule wins even when it comes first', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /lot/private\nAllow: /lot', 'https://a.com/lot/private/1')).toBe(false)
  })

  it('agent names match in any case, and a group may list several agents', () => {
    const robots = `User-agent: OtherBot\nuser-agent: ${LINK_CHECK_AGENT.toUpperCase()}\nDisallow: /cart\n\nUser-agent: *\nDisallow: /`
    expect(robotsAllows(robots, 'https://a.com/lot/1')).toBe(true)
    expect(robotsAllows(robots, 'https://a.com/cart')).toBe(false)
  })
})

describe('review: a site that refuses is not asked again in the run', () => {
  const LOT2 = 'https://www.example-auctions.com/lot/43'
  it.each([
    [{ status: 403 }, 'robots.txt refused (HTTP 403)'],
    [{ status: 429 }, 'robots.txt refused (HTTP 429)'],
    [{ status: 503, headers: { 'cf-mitigated': 'challenge' } }, 'robots.txt: human check'],
  ] as const)('robots.txt answering %o blocks every address of the site, none of them asked', async (reply, reason) => {
    const h = harness({ [ROBOTS]: reply, [SOURCE]: { status: 200 }, [LOT2]: { status: 200 } })
    await runLinkCheck({ ...h.deps, links: [{ url: SOURCE, kind: 'source' }, { url: LOT2, kind: 'source' }] })
    expect(h.web.asked.map((a) => a.url)).toEqual([ROBOTS])
    expect(h.saved.map((r) => [r.state, r.reason])).toEqual([['blocked', reason], ['blocked', reason]])
  })

  it('a page that refuses (429) stops the run asking that site; other sites are still asked', async () => {
    const other = 'https://www.example-dealer.com/item/7'
    const h = harness({
      [ROBOTS]: { status: 404 },
      [SOURCE]: { status: 429 },
      [LOT2]: { status: 200 },
      'https://www.example-dealer.com/robots.txt': { status: 404 },
      [other]: { status: 200 },
    })
    await runLinkCheck({ ...h.deps, links: [SOURCE, LOT2, other].map((url) => ({ url, kind: 'source' as const })) })
    expect(h.web.asked.map((a) => a.url)).not.toContain(LOT2)
    expect(h.saved.map((r) => [r.url, r.state, r.reason])).toEqual([
      [SOURCE, 'blocked', 'refused (HTTP 429)'],
      [LOT2, 'blocked', 'the site refused an earlier address in this run'],
      [other, 'ok', ''],
    ])
  })
})

describe('review: budget, order, failures, ports and photos', () => {
  it('asks the addresses checked longest ago first (never checked before that), so a short budget still moves on', async () => {
    const older: LinkRecord = { url: SOURCE, kind: 'source', state: 'ok', status: 200, reason: '', lastChecked: '2027-03-01T00:00:00.000Z' }
    const newer: LinkRecord = { url: 'https://www.example-auctions.com/lot/43', kind: 'source', state: 'ok', status: 200, reason: '', lastChecked: '2027-03-09T00:00:00.000Z' }
    const fresh = 'https://www.example-auctions.com/lot/44'
    const h = harness({ [ROBOTS]: { status: 404 } }, [older, newer])
    await runLinkCheck({ ...h.deps, links: [newer, older, { url: fresh, kind: 'source' }].map(({ url }) => ({ url, kind: 'source' as const })) })
    expect(h.saved.map((r) => r.url)).toEqual([fresh, SOURCE, newer.url])
  })

  it('a save that fails is counted and the run goes on', async () => {
    const other = 'https://www.example-auctions.com/lot/43'
    const h = harness({ [ROBOTS]: { status: 404 }, [SOURCE]: { status: 200 }, [other]: { status: 200 } })
    let first = true
    const result = await runLinkCheck({
      ...h.deps,
      save: async (record) => {
        if (first) {
          first = false
          throw new Error('unique')
        }
        h.saved.push(record)
      },
      links: [{ url: SOURCE, kind: 'source' }, { url: other, kind: 'source' }],
    })
    expect(result).toEqual({ checked: 1, skipped: 0, notChecked: 0, failed: 1 })
    expect(h.saved.map((r) => r.url)).toEqual([other])
  })

  it('never asks a source on a port other than the web ports', async () => {
    const h = harness({})
    await runLinkCheck({ ...h.deps, links: [{ url: 'https://www.example-auctions.com:5432/x', kind: 'source' }] })
    expect(h.web.asked).toEqual([])
    expect(h.saved[0]).toMatchObject({ state: 'broken', reason: 'not on the standard web port' })
  })

  it('a photo that refuses is blocked, and one that answers with something other than an image says so', async () => {
    const refused = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/b.jpg'
    const page = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/c.jpg'
    const h = harness({ [refused]: { status: 403 }, [page]: { status: 200, headers: { 'content-type': 'text/html' } } })
    await runLinkCheck({ ...h.deps, links: [{ url: refused, kind: 'photo' }, { url: page, kind: 'photo' }] })
    expect(h.saved.map((r) => [r.state, r.status, r.reason])).toEqual([
      ['blocked', 403, 'refused (HTTP 403)'],
      ['broken', 200, 'not an image (HTTP 200)'],
    ])
  })

  it('reads at most 512 KiB of a robots.txt, however much the site sends', async () => {
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 65536
        controller.enqueue(new TextEncoder().encode('#'.repeat(65535) + '\n'))
      },
    })
    const send = (async (input: string | URL | Request) =>
      String(input) === ROBOTS ? new Response(endless, { status: 200 }) : new Response(null, { status: 200 })) as typeof fetch
    const h = harness({})
    await runLinkCheck({ ...h.deps, send, links: [{ url: SOURCE, kind: 'source' }] })
    expect(h.saved[0]).toMatchObject({ state: 'ok' })
    expect(sent).toBeLessThanOrEqual(1024 * 1024)
  })
})

describe('review: isPublicAddress for IPv6 forms that reach other networks', () => {
  it('refuses NAT64, 6to4, Teredo, IPv4-compatible, site-local, discard and documentation ranges', () => {
    for (const ip of ['64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2001:0:4136:e378::1', '::7f00:1', 'fec0::1', '100::1', '2001:db8::1'])
      expect(isPublicAddress(ip), ip).toBe(false)
    expect(isPublicAddress('2a00:1450:4001:81c::200e')).toBe(true)
  })
})

describe('review: the request the server makes itself', () => {
  it('connects only to the address it checked: a host that resolves to this machine is refused at connect time', async () => {
    const { createServer } = await import('node:http')
    const server = createServer((_req, res) => res.end('hello'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port
    try {
      await expect(pinnedSend(`http://localhost:${port}/`, { method: 'GET' })).rejects.toThrow(/not a public address/)
      // The same request with a check that allows this machine answers, so the refusal above is the check's.
      const allowAll = makePinnedSend(() => true)
      const response = await allowAll(`http://localhost:${port}/`, { method: 'GET' })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('hello')
    } finally {
      server.close()
    }
  })
})

describe('review: linkCheckJob keeps only rows for addresses the catalogue holds', () => {
  it('removes the row of an address no table holds, and skips the stored row blocked today', async () => {
    const photo = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/a.jpg'
    const stored = [
      { id: 1, url: photo, kind: 'photo', state: 'blocked', status: 429, reason: 'refused (HTTP 429)', lastChecked: '2027-03-10T01:00:00.000Z' },
      { id: 2, url: 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/gone.jpg', kind: 'photo', state: 'broken', status: 404, reason: 'HTTP 404', lastChecked: '2027-03-09T01:00:00.000Z' },
    ]
    const calls: string[] = []
    const payload = {
      find: async ({ collection }: { collection: string }) => ({
        docs: collection === 'link-checks' ? stored : collection === 'images' ? [{ url: photo }] : [],
      }),
      create: async () => calls.push('create'),
      update: async ({ id }: { id: number }) => calls.push(`update ${id}`),
      delete: async ({ where }: { where: { id: { in: number[] } } }) => calls.push(`delete ${where.id.in.join(',')}`),
    }
    const result = await linkCheckJob(payload as never, { send: (async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })) as typeof fetch, now: () => new Date('2027-03-10T09:00:00Z') })
    // The stored blocked row is today's, so the photo is not asked again (the previous mapping works).
    expect(result).toMatchObject({ checked: 0, skipped: 1, removed: 1 })
    expect(calls).toEqual(['delete 2'])
  })
})
