import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { getBrandPage, getWatchPage, type WatchPage } from '@/server/queries'
import {
  attachWatchCard,
  buildWatchCard,
  createCloudApiTransport,
  createFakeTransport,
  createMemorySentLog,
  createSenderLimiter,
  findCode,
  MAX_ATTEMPTS,
  MAX_MESSAGES_PER_BODY,
  NotSent,
  SendRefused,
  handleWebhookPost,
  pageDataFinder,
  readInboundMessages,
  readWhatsAppSettings,
  verifyChallenge,
  verifyWebhookSignature,
  WHATSAPP_GRAPH_ORIGIN,
  type CardDeps,
  type WhatsAppSettings,
} from '@/server/leads/whatsapp-api'

// B-6.1 (LEAD-5): the shared-inbox watch card. Every value here is made up: the numbers are fictional, the tokens
// are test strings, and no test reaches Meta (the real transport gets a stand-in fetch).

const SETTINGS: WhatsAppSettings = {
  accessToken: 'test-access-token-not-real',
  phoneNumberId: '100000000000001',
  appSecret: 'test-app-secret-not-real',
  verifyToken: 'test-verify-token-not-real',
  apiVersion: 'v21.0',
}
const ON_ENV = {
  ZI_WHATSAPP_API: 'on',
  WHATSAPP_ACCESS_TOKEN: SETTINGS.accessToken,
  WHATSAPP_PHONE_NUMBER_ID: SETTINGS.phoneNumberId,
  WHATSAPP_APP_SECRET: SETTINGS.appSecret,
  WHATSAPP_VERIFY_TOKEN: SETTINGS.verifyToken,
}
const BASE = 'https://example.com/apps/zi'
const CUSTOMER = '15550000001' // a fictional number

async function samplePage(): Promise<WatchPage> {
  const brand = await getBrandPage('sample-atelier')
  const first = brand!.items[0]!
  return (await getWatchPage('sample-atelier', first.handle))!
}

function deps(over: Partial<CardDeps> = {}): CardDeps & { transport: ReturnType<typeof createFakeTransport> } {
  const transport = createFakeTransport()
  return {
    transport,
    sentLog: createMemorySentLog(),
    senderLimit: createSenderLimiter(),
    base: BASE,
    findWatchPage: async (handle) => {
      const page = await samplePage()
      return page.watch.handle === handle ? page : null
    },
    log: () => {},
    ...over,
  } as CardDeps & { transport: ReturnType<typeof createFakeTransport> }
}

describe('the switch (AP-40)', () => {
  it('is off unless ZI_WHATSAPP_API is exactly on', () => {
    expect(readWhatsAppSettings({})).toBeNull()
    expect(readWhatsAppSettings({ ...ON_ENV, ZI_WHATSAPP_API: 'off' })).toBeNull()
    expect(readWhatsAppSettings({ ...ON_ENV, ZI_WHATSAPP_API: 'true' })).toBeNull()
  })
  it('reads the settings when on', () => {
    expect(readWhatsAppSettings(ON_ENV)).toEqual(SETTINGS)
  })
  it('refuses to start when on without its key, naming the setting and never a value', () => {
    expect(() => readWhatsAppSettings({ ...ON_ENV, WHATSAPP_ACCESS_TOKEN: '' })).toThrow(/WHATSAPP_ACCESS_TOKEN/)
    for (const name of ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN']) {
      expect(() => readWhatsAppSettings({ ...ON_ENV, [name]: '  ' })).toThrow(new RegExp(name))
    }
    let message = ''
    try {
      readWhatsAppSettings({ ...ON_ENV, WHATSAPP_PHONE_NUMBER_ID: 'abc', WHATSAPP_ACCESS_TOKEN: '' })
    } catch (error) {
      message = String(error)
    }
    expect(message).toMatch(/WHATSAPP_ACCESS_TOKEN/)
    expect(message).not.toContain(SETTINGS.appSecret)
    expect(message).not.toContain('abc')
  })
  it('refuses a phone number id that is not digits', () => {
    expect(() => readWhatsAppSettings({ ...ON_ENV, WHATSAPP_PHONE_NUMBER_ID: '123/../me' })).toThrow(/WHATSAPP_PHONE_NUMBER_ID/)
  })
})

describe('the watch card (from page data, wording from src/domain/whatsapp)', () => {
  it('names the watch as the enquiry link does, carries the code and the page address', async () => {
    const page = await samplePage()
    const card = buildWatchCard(page, BASE, 'ZI-' + page.watch.handle)
    const name = `${page.watch.brandName} ${page.watch.reference?.trim() || page.watch.title}`
    expect(card.caption).toContain(name)
    expect(card.caption).toContain(`ZI-${page.watch.handle}`)
    expect(card.link).toBe(`${BASE}/brands/${page.brand.handle}/${page.watch.handle}`)
    expect(card.caption).toContain(card.link)
  })
  it('uses the first permitted photo, and none when the page has none', async () => {
    const page = await samplePage()
    const withPhoto: WatchPage = {
      ...page,
      photos: [
        { url: 'https://cdn.example.com/b.jpg', alt: 'b', credit: 'c', sourceUrl: 'https://example.com/s', position: 2, fillFrame: false },
        { url: 'https://cdn.example.com/a.jpg', alt: 'a', credit: 'c', sourceUrl: 'https://example.com/s', position: 1, fillFrame: false },
      ],
    }
    expect(buildWatchCard(withPhoto, BASE, 'ZI-x').imageUrl).toBe('https://cdn.example.com/a.jpg')
    expect(buildWatchCard({ ...page, photos: [] }, BASE, 'ZI-x').imageUrl).toBeNull()
  })
  it('never attaches a photo that is not https', async () => {
    const page = await samplePage()
    const photo = { url: 'http://cdn.example.com/a.jpg', alt: 'a', credit: 'c', sourceUrl: 'https://example.com/s', position: 1, fillFrame: false }
    expect(buildWatchCard({ ...page, photos: [photo] }, BASE, 'ZI-x').imageUrl).toBeNull()
  })
  it('shows no price (prices stay blank until the owner approves them)', async () => {
    const page = await samplePage()
    const card = buildWatchCard({ ...page, watch: { ...page.watch, retailPriceUsd: 12345 } }, BASE, 'ZI-x')
    expect(card.caption).not.toMatch(/12345|12,345|\$|USD|price/i)
  })
})

describe('finding the code in a message', () => {
  it('finds the code the enquiry and sell links write', () => {
    expect(findCode("Hi Zeus Kicks, I'm interested in F.P. Journe CB (ZI-fpj-cb)")).toEqual({ kind: 'enquiry', handle: 'fpj-cb' })
    expect(findCode("I'd like to sell or trade my F.P. Journe CB (ZI-SELL-fpj-cb)")).toEqual({ kind: 'sell', handle: 'fpj-cb' })
  })
  it('reads a long handle whole, never a shorter prefix of it', () => {
    const handle = 'a'.repeat(110)
    expect(findCode(`(ZI-${handle})`)).toEqual({ kind: 'enquiry', handle })
  })
  it('returns null for a message with no code', () => {
    expect(findCode('hello, are you open today?')).toBeNull()
    expect(findCode('')).toBeNull()
  })
})

describe('attachWatchCard', () => {
  it('replies in the conversation with the watch card through the transport', async () => {
    const page = await samplePage()
    const d = deps()
    const outcome = await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.TEST1', text: `Hi (ZI-${page.watch.handle})` }, d)
    expect(outcome).toBe('sent')
    expect(d.transport.sent).toHaveLength(1)
    expect(d.transport.sent[0]).toMatchObject({ to: CUSTOMER, replyTo: 'wamid.TEST1', key: 'card:wamid.TEST1' })
    expect(d.transport.sent[0]!.card.link).toContain(page.watch.handle)
  })
  it('sends one card for one message, however often the message is delivered again (idempotency)', async () => {
    const page = await samplePage()
    const d = deps()
    const message = { from: CUSTOMER, messageId: 'wamid.TEST2', text: `(ZI-${page.watch.handle})` }
    expect(await attachWatchCard(message, d)).toBe('sent')
    expect(await attachWatchCard(message, d)).toBe('duplicate')
    expect(await Promise.all([attachWatchCard(message, d), attachWatchCard(message, d)])).toEqual(['duplicate', 'duplicate'])
    expect(d.transport.sent).toHaveLength(1)
  })
  it('lets a card Meta refused be sent again on a later delivery of the same message', async () => {
    const page = await samplePage()
    const d = deps()
    const send = vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new SendRefused(503, 'busy'))
    const message = { from: CUSTOMER, messageId: 'wamid.TEST3', text: `(ZI-${page.watch.handle})` }
    expect(await attachWatchCard(message, d)).toBe('failed')
    expect(await attachWatchCard(message, d)).toBe('sent')
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('keeps the key after a timeout or network error (Meta may have sent it), so no second card goes out', async () => {
    const page = await samplePage()
    const d = deps()
    const send = vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    const message = { from: CUSTOMER, messageId: 'wamid.TEST3b', text: `(ZI-${page.watch.handle})` }
    expect(await attachWatchCard(message, d)).toBe('unconfirmed')
    expect(await attachWatchCard(message, d)).toBe('duplicate')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('does not try again after a lasting refusal (a 4xx such as a bad number)', async () => {
    const page = await samplePage()
    const d = deps()
    const send = vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new SendRefused(400, 'bad number'))
    const message = { from: CUSTOMER, messageId: 'wamid.TEST3c', text: `(ZI-${page.watch.handle})` }
    expect(await attachWatchCard(message, d)).toBe('refused')
    expect(await attachWatchCard(message, d)).toBe('duplicate')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('gives the key back when the watch could not be read (a database error), so the next delivery sends the card', async () => {
    const page = await samplePage()
    const finder = vi.fn().mockRejectedValueOnce(new Error('database down')).mockResolvedValue(page)
    const d = deps({ findWatchPage: finder })
    const message = { from: CUSTOMER, messageId: 'wamid.DB1', text: `(ZI-${page.watch.handle})` }
    expect(await attachWatchCard(message, d)).toBe('failed')
    expect(await attachWatchCard(message, d)).toBe('sent')
    expect(d.transport.sent).toHaveLength(1)
  })
  it('counts only cards that may have gone out against the sender limit, so retries never use it up', async () => {
    const page = await samplePage()
    const d = deps()
    for (let i = 0; i < 4; i++) expect(await attachWatchCard({ from: CUSTOMER, messageId: `wamid.R${i}`, text: `ZI-${page.watch.handle}` }, d)).toBe('sent')
    const send = vi.spyOn(d.transport, 'send')
    for (let i = 0; i < MAX_ATTEMPTS; i++) send.mockRejectedValueOnce(new SendRefused(503, 'busy'))
    const fifth = { from: CUSTOMER, messageId: 'wamid.R4', text: `ZI-${page.watch.handle}` }
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await attachWatchCard(fifth, d)).toBe('failed')
    expect(await attachWatchCard(fifth, d)).toBe('sent')
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.R5', text: `ZI-${page.watch.handle}` }, d)).toBe('limited')
  })
  it('a send that never started (bad recipient) is refused, not unconfirmed, and nothing was sent', async () => {
    const page = await samplePage()
    const d = deps()
    vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new NotSent('the recipient is not a phone number', false))
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.N1', text: `ZI-${page.watch.handle}` }, d)).toBe('refused')
  })
  it('a connection that was never made (retryable NotSent) gives the key back', async () => {
    const page = await samplePage()
    const d = deps()
    vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new NotSent('connection refused', true))
    const message = { from: CUSTOMER, messageId: 'wamid.N2', text: `ZI-${page.watch.handle}` }
    expect(await attachWatchCard(message, d)).toBe('failed')
    expect(await attachWatchCard(message, d)).toBe('sent')
  })
  it('gives up on one message after MAX_ATTEMPTS failed tries, so Meta is not answered 503 for days', async () => {
    const page = await samplePage()
    const d = deps({ findWatchPage: async () => { throw new Error('broken record') } })
    const message = { from: CUSTOMER, messageId: 'wamid.G1', text: `ZI-${page.watch.handle}` }
    const outcomes = []
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) outcomes.push(await attachWatchCard(message, d))
    expect(outcomes.slice(0, MAX_ATTEMPTS)).toEqual(Array(MAX_ATTEMPTS).fill('failed'))
    expect(outcomes.slice(MAX_ATTEMPTS)).toEqual(['refused', 'duplicate'])
  })
  it('a sell code gets the card with the sell code', async () => {
    const page = await samplePage()
    const d = deps()
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.S1', text: `(ZI-SELL-${page.watch.handle})` }, d)).toBe('sent')
    expect(d.transport.sent[0]!.card.caption).toContain(`Code: ZI-SELL-${page.watch.handle}`)
  })
  it('sends at most a few cards to one sender in an hour', async () => {
    const page = await samplePage()
    const d = deps()
    const outcomes = []
    for (let i = 0; i < 8; i++) outcomes.push(await attachWatchCard({ from: CUSTOMER, messageId: `wamid.L${i}`, text: `ZI-${page.watch.handle}` }, d))
    expect(outcomes.filter((o) => o === 'sent')).toHaveLength(5)
    expect(outcomes.slice(5)).toEqual(['limited', 'limited', 'limited'])
    expect(await attachWatchCard({ from: '15550000002', messageId: 'wamid.L9', text: `ZI-${page.watch.handle}` }, d)).toBe('sent')
  })
  it('sends nothing for a message without a code, a photo-removal code, ZI-SELL or an unknown watch', async () => {
    const d = deps()
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'a', text: 'hello' }, d)).toBe('no-code')
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'b', text: 'ZI-PHOTO-fpj-cb' }, d)).toBe('no-card')
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'c', text: 'ZI-SELL' }, d)).toBe('no-card')
    expect(await attachWatchCard({ from: CUSTOMER, messageId: 'd', text: 'ZI-no-such-watch' }, d)).toBe('unknown-watch')
    expect(d.transport.sent).toHaveLength(0)
  })
  it('never logs the customer number or the message text', async () => {
    const page = await samplePage()
    const lines: string[] = []
    const d = deps({ log: (line) => lines.push(line) })
    await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.TEST4', text: `secret words (ZI-${page.watch.handle})` }, d)
    vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new Error(`refused for ${CUSTOMER}`))
    await attachWatchCard({ from: CUSTOMER, messageId: 'wamid.TEST5', text: `(ZI-${page.watch.handle})` }, d)
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join('\n')).not.toContain(CUSTOMER)
    expect(lines.join('\n')).not.toContain('secret words')
  })
  it('never logs Meta\'s message id either (a wamid carries the sender\'s number), only a short hash of it', async () => {
    const page = await samplePage()
    const lines: string[] = []
    const wamid = 'wamid.HBgLMTU1NTAwMDAwMDEVAgASGBQzQUVCNTRDRjk2NTlBRkI5RTlGNgA='
    await attachWatchCard({ from: CUSTOMER, messageId: wamid, text: `ZI-${page.watch.handle}` }, deps({ log: (line) => lines.push(line) }))
    expect(lines.join('\n')).not.toContain(wamid)
    expect(lines.join('\n')).not.toContain('HBgL')
    expect(JSON.parse(lines[0]!).message).toMatch(/^[0-9a-f]{16}$/)
  })
})

describe('the sent log', () => {
  it('forgets the oldest key past its size, so it cannot fill memory', async () => {
    const log = createMemorySentLog(2)
    expect(await log.claim('a')).toBe(true)
    expect(await log.claim('b')).toBe(true)
    expect(await log.claim('c')).toBe(true)
    expect(await log.claim('a')).toBe(true)
    expect(await log.claim('c')).toBe(false)
  })
})

describe('the real transport (Meta Cloud API, off until AP-40)', () => {
  const card = { code: 'ZI-x', caption: 'Brand X (ZI-x)', link: `${BASE}/brands/b/x`, imageUrl: 'https://cdn.example.com/a.jpg' }

  it('posts one image message with the caption, threaded to the customer message', async () => {
    const send = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT1' }] }), { status: 200 }))
    const transport = createCloudApiTransport(SETTINGS, send as unknown as typeof fetch)
    expect(await transport.send({ to: CUSTOMER, replyTo: 'wamid.IN1', key: 'card:wamid.IN1', card })).toEqual({ id: 'wamid.OUT1' })
    const [url, init] = send.mock.calls[0]!
    expect(String(url)).toBe(`${WHATSAPP_GRAPH_ORIGIN}/v21.0/${SETTINGS.phoneNumberId}/messages`)
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${SETTINGS.accessToken}`)
    expect(init!.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(String(init!.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: CUSTOMER,
      context: { message_id: 'wamid.IN1' },
      type: 'image',
      image: { link: card.imageUrl, caption: card.caption },
    })
  })
  it('sends a text message with a link preview when the card has no photo', async () => {
    const send = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT2' }] }), { status: 200 }))
    await createCloudApiTransport(SETTINGS, send as unknown as typeof fetch).send({ to: CUSTOMER, key: 'k', card: { ...card, imageUrl: null } })
    expect(JSON.parse(String(send.mock.calls[0]![1]!.body))).toMatchObject({ type: 'text', text: { body: card.caption, preview_url: true } })
  })
  it('turns a connection that was never made into a retryable NotSent', async () => {
    const send = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) })
    const error = await createCloudApiTransport(SETTINGS, send as unknown as typeof fetch).send({ to: CUSTOMER, key: 'k', card }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotSent)
    expect((error as NotSent).retryable).toBe(true)
  })
  it('leaves a timeout as it is (the card may have gone out)', async () => {
    const send = vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') })
    const error = await createCloudApiTransport(SETTINGS, send as unknown as typeof fetch).send({ to: CUSTOMER, key: 'k', card }).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(NotSent)
  })
  it('throws on a refusal without the token or the customer number in the message', async () => {
    const send = vi.fn(async () => new Response(JSON.stringify({ error: { message: `bad number ${CUSTOMER}` } }), { status: 400 }))
    const transport = createCloudApiTransport(SETTINGS, send as unknown as typeof fetch)
    const error = await transport.send({ to: CUSTOMER, key: 'k', card }).catch((e: unknown) => e)
    expect(String(error)).toMatch(/HTTP 400/)
    expect(String(error)).not.toContain(SETTINGS.accessToken)
    expect(String(error)).not.toContain(CUSTOMER)
  })
  it('refuses to send to anything that is not a phone number', async () => {
    const send = vi.fn()
    const transport = createCloudApiTransport(SETTINGS, send as unknown as typeof fetch)
    await expect(transport.send({ to: '+1 555/../x', key: 'k', card })).rejects.toBeInstanceOf(NotSent)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('the webhook (handler only; the route is held until AP-40)', () => {
  const sign = (body: string, secret = SETTINGS.appSecret) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
  const inbound = (id: string, text: string) =>
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: { messages: [{ id, from: CUSTOMER, type: 'text', text: { body: text } }] } }] }],
    })

  it('accepts only Meta\'s signature over the exact body', () => {
    const body = inbound('wamid.W1', 'hi')
    expect(verifyWebhookSignature(body, sign(body), SETTINGS.appSecret)).toBe(true)
    expect(verifyWebhookSignature(body + ' ', sign(body), SETTINGS.appSecret)).toBe(false)
    expect(verifyWebhookSignature(body, sign(body, 'other-secret'), SETTINGS.appSecret)).toBe(false)
    expect(verifyWebhookSignature(body, null, SETTINGS.appSecret)).toBe(false)
    expect(verifyWebhookSignature(body, 'sha256=zz', SETTINGS.appSecret)).toBe(false)
  })
  it('answers the subscription check only with the right verify token', () => {
    const ok = verifyChallenge(new URL(`https://x.test/w?hub.mode=subscribe&hub.verify_token=${SETTINGS.verifyToken}&hub.challenge=12345`), SETTINGS.verifyToken)
    expect(ok.status).toBe(200)
    const wrong = verifyChallenge(new URL('https://x.test/w?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345'), SETTINGS.verifyToken)
    expect(wrong.status).toBe(403)
    const sameLength = 'x'.repeat(SETTINGS.verifyToken.length)
    expect(verifyChallenge(new URL(`https://x.test/w?hub.mode=subscribe&hub.verify_token=${sameLength}&hub.challenge=1`), SETTINGS.verifyToken).status).toBe(403)
  })
  it('reads text messages and ignores delivery statuses and other kinds', () => {
    const body = {
      entry: [
        { changes: [{ value: { statuses: [{ id: 'wamid.S', status: 'delivered' }] } }] },
        { changes: [{ value: { messages: [{ id: 'm1', from: CUSTOMER, type: 'text', text: { body: 'ZI-a' } }, { id: 'm2', from: CUSTOMER, type: 'image' }] } }] },
      ],
    }
    expect(readInboundMessages(body)).toEqual([{ messageId: 'm1', from: CUSTOMER, text: 'ZI-a' }])
    expect(readInboundMessages(null)).toEqual([])
    expect(readInboundMessages({ entry: 'x' })).toEqual([])
  })
  it('reads only messages to our own number when the app has more than one', () => {
    const change = (id: string, msgId: string) => ({ changes: [{ value: { metadata: { phone_number_id: id }, messages: [{ id: msgId, from: CUSTOMER, type: 'text', text: { body: 'ZI-a' } }] } }] })
    const body = { entry: [change(SETTINGS.phoneNumberId, 'ours'), change('999999999999', 'theirs')] }
    expect(readInboundMessages(body, SETTINGS.phoneNumberId).map((m) => m.messageId)).toEqual(['ours'])
  })
  it('reads at most MAX_MESSAGES_PER_BODY messages from one body', () => {
    const messages = Array.from({ length: MAX_MESSAGES_PER_BODY + 5 }, (_, i) => ({ id: `m${i}`, from: CUSTOMER, type: 'text', text: { body: 'x' } }))
    expect(readInboundMessages({ entry: [{ changes: [{ value: { messages } }] }] })).toHaveLength(MAX_MESSAGES_PER_BODY)
    expect(readInboundMessages({ entry: 'x' })).toEqual([])
  })
  it('refuses with 403 a post without a valid signature and sends nothing', async () => {
    const page = await samplePage()
    const d = deps()
    const body = inbound('wamid.W2', `ZI-${page.watch.handle}`)
    const response = await handleWebhookPost(new Request('https://x.test/w', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body, 'wrong') } }), SETTINGS, d)
    expect(response.status).toBe(403)
    expect(d.transport.sent).toHaveLength(0)
  })
  it('sends the card for a signed enquiry and answers 200', async () => {
    const page = await samplePage()
    const d = deps()
    const body = inbound('wamid.W3', `ZI-${page.watch.handle}`)
    const response = await handleWebhookPost(new Request('https://x.test/w', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), SETTINGS, d)
    expect(response.status).toBe(200)
    expect(d.transport.sent).toHaveLength(1)
  })
  it('answers 503 when Meta refused a card for now, so Meta delivers again and the card then goes out', async () => {
    const page = await samplePage()
    const d = deps()
    vi.spyOn(d.transport, 'send').mockRejectedValueOnce(new SendRefused(503, 'busy'))
    const body = inbound('wamid.W4', `ZI-${page.watch.handle}`)
    const post = () => handleWebhookPost(new Request('https://x.test/w', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), SETTINGS, d)
    expect((await post()).status).toBe(503)
    expect((await post()).status).toBe(200)
    expect(d.transport.sent).toHaveLength(1)
  })
  it('refuses a declared length over the limit without reading the body', async () => {
    const d = deps()
    const request = new Request('https://x.test/w', { method: 'POST', body: '{}', headers: { 'content-length': '999999' } })
    expect((await handleWebhookPost(request, SETTINGS, d)).status).toBe(413)
    expect(request.bodyUsed).toBe(false)
  })
  it('refuses a body that is too large before checking anything else', async () => {
    const d = deps()
    const body = 'x'.repeat(70_000)
    const response = await handleWebhookPost(new Request('https://x.test/w', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), SETTINGS, d)
    expect(response.status).toBe(413)
  })
  it('stops reading a body without a length once it passes the limit', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 1_000) return controller.close()
        controller.enqueue(new Uint8Array(16 * 1024))
      },
    })
    const request = new Request('https://x.test/w', { method: 'POST', body: stream, duplex: 'half' } as RequestInit)
    expect(request.headers.get('content-length')).toBeNull()
    expect((await handleWebhookPost(request, SETTINGS, deps())).status).toBe(413)
    expect(pulled).toBeLessThan(10)
  })
  it('answers 400 to signed text that is not JSON', async () => {
    const body = 'not json'
    const response = await handleWebhookPost(new Request('https://x.test/w', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), SETTINGS, deps())
    expect(response.status).toBe(400)
  })
})

describe('pageDataFinder (the watch card comes from the page-data functions)', () => {
  it('finds the brand of an active watch by its handle and returns its watch page', async () => {
    const page = await samplePage()
    const find = vi.fn(async () => ({ docs: [{ brand: { handle: page.brand.handle } }] }))
    const finder = pageDataFinder({ find } as never)
    expect((await finder(page.watch.handle))?.watch.handle).toBe(page.watch.handle)
    // Like the page-data reads: only an active watch, the public fields only (the brand's handle).
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'watches',
        select: { brand: true },
        populate: { brands: { handle: true } },
        where: { and: [{ handle: { equals: page.watch.handle } }, { status: { equals: 'active' } }] },
        limit: 1,
      }),
    )
  })
  it('returns null for an unknown handle or a handle that is not valid, without a query for the latter', async () => {
    const find = vi.fn(async () => ({ docs: [] }))
    const finder = pageDataFinder({ find } as never)
    expect(await finder('no-such-watch')).toBeNull()
    expect(await finder('../x')).toBeNull()
    expect(find).toHaveBeenCalledTimes(1)
  })
})
