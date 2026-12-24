import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import type { Payload } from 'payload'

import { isValidHandle } from '@/domain/rules/handle'
import { watchName } from '@/domain/whatsapp/links'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import { watchPath } from '@/lib/seo/paths'
import { getWatchPage, type WatchPage } from '@/server/queries'

import { parseLeadCode, type ParsedLeadCode } from './lookup'

// B-6.1 (PRD LEAD-5, optional): the WhatsApp Business API, so an enquiry reaches the shared inbox with the watch card
// attached. A visitor's Enquire or Sell link (src/domain/whatsapp/links.ts) opens WhatsApp with a code such as
// ZI-{handle}; when that message reaches the business number, Meta calls our webhook, and this file replies in the
// same conversation (threaded to the visitor's message) with the watch card: the first permitted photo, the watch's
// name in the links' own words, its code and its page address. Whoever answers in the shared inbox (AP-16) then sees
// which watch the visitor means.
//
// SWITCHED OFF until the owner's yes (AP-40: the account costs money). readWhatsAppSettings() returns null unless
// ZI_WHATSAPP_API is exactly "on", and once it is on it refuses to start without its four settings. The webhook route
// that calls handleWebhookPost() is not created until AP-40 either (see the B-6.1 evidence file). Tests use the fake
// transport; no test reaches Meta.

export const WHATSAPP_GRAPH_ORIGIN = 'https://graph.facebook.com'
const DEFAULT_API_VERSION = 'v21.0'
export const SEND_TIMEOUT_MS = 10_000
export const MAX_WEBHOOK_BYTES = 64 * 1024
/** Messages read from one webhook body; Meta sends one or a few, so more is a flood. */
export const MAX_MESSAGES_PER_BODY = 20
/** Tries for one message whose card failed for now; after that it is given up (refused) and Meta is answered 200. */
export const MAX_ATTEMPTS = 5
/** Cards to one sender in one hour. */
export const CARDS_PER_SENDER_PER_HOUR = 5

type Env = Record<string, string | undefined>

export type WhatsAppSettings = {
  accessToken: string
  phoneNumberId: string
  appSecret: string
  verifyToken: string
  apiVersion: string
}

/**
 * The API settings, or null while the switch is off (anything but ZI_WHATSAPP_API=on). Switched on, a missing or
 * malformed setting stops the start; the message names the settings and never repeats a value.
 */
export function readWhatsAppSettings(env: Env): WhatsAppSettings | null {
  if (env.ZI_WHATSAPP_API !== 'on') return null
  const value = (name: string) => (env[name] ?? '').trim()
  const accessToken = value('WHATSAPP_ACCESS_TOKEN')
  const phoneNumberId = value('WHATSAPP_PHONE_NUMBER_ID')
  const appSecret = value('WHATSAPP_APP_SECRET')
  const verifyToken = value('WHATSAPP_VERIFY_TOKEN')
  const apiVersion = value('WHATSAPP_API_VERSION') || DEFAULT_API_VERSION
  const problems: string[] = []
  if (!accessToken) problems.push('WHATSAPP_ACCESS_TOKEN is missing')
  if (!/^\d{5,20}$/.test(phoneNumberId)) problems.push('WHATSAPP_PHONE_NUMBER_ID must be the digits of the number id')
  if (!appSecret) problems.push('WHATSAPP_APP_SECRET is missing')
  if (!verifyToken) problems.push('WHATSAPP_VERIFY_TOKEN is missing')
  if (!/^v\d{1,3}\.\d{1,2}$/.test(apiVersion)) problems.push('WHATSAPP_API_VERSION must look like v21.0')
  if (problems.length > 0) {
    throw new Error(`Cannot start the WhatsApp Business API (ZI_WHATSAPP_API=on): ${problems.join('; ')}.`)
  }
  return { accessToken, phoneNumberId, appSecret, verifyToken, apiVersion }
}

// ---------------------------------------------------------------------------------------------------------------
// The watch card

export type WatchCardMessage = {
  /** The code the visitor's message carried, for example ZI-{handle}. */
  code: string
  /** The text under the photo (or the whole message when there is no photo). */
  caption: string
  /** The watch page, on the public address (ZI_PUBLIC_URL, readPublicBase()). */
  link: string
  /** The first photo the page may show (rule R9 is applied by the page data), https only; null for none. */
  imageUrl: string | null
}

const isHttps = (url: string): boolean => {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/** The card for one watch page. No price is ever shown: prices stay blank until the owner approves them. */
export function buildWatchCard(page: WatchPage, base: string, code: string): WatchCardMessage {
  const link = `${base}${watchPath(page.brand.handle, page.watch.handle)}`
  const first = [...page.photos].sort((a, b) => a.position - b.position)[0]
  // watchName() is "Brand Reference", or "Brand Title" when there is no reference; the title then needs no line of its own.
  const lines = [watchName(page.watch)]
  if (page.watch.reference?.trim() && page.watch.title) lines.push(page.watch.title)
  lines.push(`Code: ${code}`, link)
  return { code, caption: lines.join('\n'), link, imageUrl: first && isHttps(first.url) ? first.url : null }
}

// The code is written by the links as "(ZI-...)" at the end; a visitor may also type it anywhere. The match is
// open-ended so a long handle is read whole; parseLeadCode() refuses one that is too long.
const CODE_IN_TEXT = /\bZI-[A-Za-z0-9_-]+/i

/** The first enquiry code in a message, read with the code lookup's own parser (B-2.12); null for none. */
export function findCode(text: string): ParsedLeadCode | null {
  const match = typeof text === 'string' ? CODE_IN_TEXT.exec(text) : null
  return match ? parseLeadCode(match[0]) : null
}

// ---------------------------------------------------------------------------------------------------------------
// One interface, two transports

export type OutboundCard = {
  /** The visitor's WhatsApp number as Meta gives it (digits only). */
  to: string
  /** The visitor's message the card answers, so the inbox shows the two together. */
  replyTo?: string
  /** The idempotency key: one card per key. */
  key: string
  card: WatchCardMessage
}

export interface WhatsAppTransport {
  readonly name: 'fake' | 'cloud-api'
  send(message: OutboundCard): Promise<{ id: string }>
}

/** The transport for tests: it keeps what it was given and sends nothing. */
export function createFakeTransport(): WhatsAppTransport & { sent: OutboundCard[] } {
  const sent: OutboundCard[] = []
  return {
    name: 'fake',
    sent,
    async send(message) {
      sent.push(message)
      return { id: `fake-${sent.length}` }
    },
  }
}

/** Meta answered the send with an HTTP error. A 429 or 5xx is for now (try again); any other is lasting. */
export class SendRefused extends Error {
  constructor(
    readonly status: number,
    reason: string,
  ) {
    super(`Meta refused the card (HTTP ${status}): ${reason}`)
    this.name = 'SendRefused'
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500
  }
}

/** The card certainly did not leave: a check before the send, or a connection that was never made. */
export class NotSent extends Error {
  constructor(
    reason: string,
    readonly retryable: boolean,
  ) {
    super(`The card was not sent: ${reason}`)
    this.name = 'NotSent'
  }
}

// Errors of a connection that never reached Meta, so nothing was sent.
const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])

const PHONE = /^\d{6,15}$/
// A refusal from Meta can repeat the number it was sent to; the error keeps the reason and drops any long digit run.
const withoutNumbers = (text: string) => text.replace(/\+?\d[\d\s-]{5,}\d/g, '<number>')

/** Meta's Cloud API (messages endpoint). `send` is fetch; the tests pass a stand-in. */
export function createCloudApiTransport(settings: WhatsAppSettings, send: typeof fetch = fetch): WhatsAppTransport {
  const endpoint = `${WHATSAPP_GRAPH_ORIGIN}/${settings.apiVersion}/${settings.phoneNumberId}/messages`
  return {
    name: 'cloud-api',
    async send({ to, replyTo, card }) {
      if (!PHONE.test(to)) throw new NotSent('the recipient is not a phone number', false)
      const body: Record<string, unknown> = { messaging_product: 'whatsapp', recipient_type: 'individual', to }
      if (replyTo) body.context = { message_id: replyTo }
      if (card.imageUrl) {
        body.type = 'image'
        body.image = { link: card.imageUrl, caption: card.caption }
      } else {
        body.type = 'text'
        body.text = { body: card.caption, preview_url: true }
      }
      let response: Response
      try {
        response = await send(endpoint, {
          method: 'POST',
          headers: { authorization: `Bearer ${settings.accessToken}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        })
      } catch (error) {
        const code = (error as { cause?: { code?: unknown } }).cause?.code
        if (typeof code === 'string' && NEVER_CONNECTED.has(code)) throw new NotSent(`no connection to Meta (${code})`, true)
        throw error // a timeout or a broken connection: the card may have gone out
      }
      const answer = (await response.json().catch(() => ({}))) as {
        messages?: { id?: string }[]
        error?: { message?: string }
      }
      if (!response.ok) {
        throw new SendRefused(response.status, withoutNumbers(answer.error?.message ?? 'no reason given'))
      }
      return { id: String(answer.messages?.[0]?.id ?? '') }
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Idempotency: Meta delivers a webhook at least once, and again when we answer slowly, so one visitor message must
// never produce two cards. The key is the visitor's message id.

export interface SentLog {
  /** True the first time a key is seen (the caller sends); false after that. */
  claim(key: string): Promise<boolean>
  /**
   * Gives a key back after a card that failed for now (Meta's 429 or 5xx, no connection, or the watch could not be
   * read), so the next delivery of the same message can try again. Returns false, and keeps the key, once the key has
   * been given back MAX_ATTEMPTS times: the message is then given up.
   */
  release(key: string): Promise<boolean>
}

/**
 * A sent log in this server's memory, holding at most `max` keys (the oldest is forgotten first). It covers Meta's
 * re-deliveries to one running server; a log shared by every server needs a table (migration held, see the evidence).
 */
export function createMemorySentLog(max = 10_000): SentLog {
  const keys = new Set<string>()
  const released = new Map<string, number>()
  return {
    async claim(key) {
      if (keys.has(key)) return false
      keys.add(key)
      if (keys.size > max) keys.delete(keys.values().next().value as string)
      return true
    },
    async release(key) {
      const count = (released.get(key) ?? 0) + 1
      if (count > MAX_ATTEMPTS) return false
      released.set(key, count)
      if (released.size > max) released.delete(released.keys().next().value as string)
      keys.delete(key)
      return true
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Attach the card to one visitor message

export type InboundMessage = { from: string; messageId: string; text: string }
// failed: the card failed for now (Meta's 429 or 5xx, no connection to Meta, or the watch could not be read); the key
// is given back and the webhook answers 503, so Meta delivers the message again. refused: a lasting refusal (another
// 4xx, a bad recipient) or the MAX_ATTEMPTS-th failure. unconfirmed: a timeout or a connection broken during the send,
// after which Meta may still have sent the card. In refused and unconfirmed the key is kept, so a later delivery never
// sends a second card.
export type CardOutcome =
  | 'sent'
  | 'duplicate'
  | 'no-code'
  | 'no-card'
  | 'unknown-watch'
  | 'limited'
  | 'failed'
  | 'refused'
  | 'unconfirmed'

/** The per-sender limit the webhook route passes in CardDeps. */
export function createSenderLimiter(): RateLimiter {
  return createRateLimiter({ limit: CARDS_PER_SENDER_PER_HOUR, windowMs: 60 * 60 * 1000 })
}

export type CardDeps = {
  transport: WhatsAppTransport
  sentLog: SentLog
  /** At most CARDS_PER_SENDER_PER_HOUR cards to one sender (createSenderLimiter()). */
  senderLimit: RateLimiter
  /** The public address the card links to (readPublicBase()). */
  base: string
  /** The watch page for a watch handle, from the page-data functions (pageDataFinder()). */
  findWatchPage(handle: string): Promise<WatchPage | null>
  /** One line per outcome. It never receives the visitor's number or words. */
  log(line: string): void
}

/**
 * Replies to one visitor message with the watch card. Only a watch code (ZI-{handle} or ZI-SELL-{handle}) gets a
 * card: a photo-removal request (ZI-PHOTO-...) and the general ZI-SELL name no watch.
 */
export async function attachWatchCard(message: InboundMessage, deps: CardDeps): Promise<CardOutcome> {
  const code = findCode(message.text)
  if (!code) return done(deps, 'no-code', message.messageId)
  if ((code.kind !== 'enquiry' && code.kind !== 'sell') || !code.handle) return done(deps, 'no-card', message.messageId)

  const key = `card:${message.messageId}`
  if (!(await deps.sentLog.claim(key))) return done(deps, 'duplicate', message.messageId)
  // The limit is read here and counted only once a card may have gone out (sent or unconfirmed), so Meta's
  // re-deliveries of a refused card never use it up. Two messages of one sender at the same moment can both pass;
  // the limit is a flood brake, not an exact count.
  if (deps.senderLimit.waitS(message.from, Date.now()) > 0) return done(deps, 'limited', message.messageId)

  let card: WatchCardMessage
  try {
    const page = await deps.findWatchPage(code.handle)
    if (!page) return done(deps, 'unknown-watch', message.messageId)
    card = buildWatchCard(page, deps.base, code.kind === 'sell' ? `ZI-SELL-${code.handle}` : `ZI-${code.handle}`)
  } catch (error) {
    // Nothing was sent: give the key back, and the webhook answers 503 so Meta delivers the message again.
    return retryLater(deps, key, message.messageId, error)
  }

  try {
    await deps.transport.send({ to: message.from, replyTo: message.messageId, key, card })
    deps.senderLimit.allow(message.from, Date.now())
    return done(deps, 'sent', message.messageId)
  } catch (error) {
    if (error instanceof SendRefused || error instanceof NotSent) {
      if (!error.retryable) return done(deps, 'refused', message.messageId, reasonOf(error))
      return retryLater(deps, key, message.messageId, error)
    }
    // A timeout or a network error: Meta may have sent the card, so the key is kept and the card counted.
    deps.senderLimit.allow(message.from, Date.now())
    return done(deps, 'unconfirmed', message.messageId, reasonOf(error))
  }
}

// 'failed' (the key given back, the webhook answers 503), or 'refused' once the message has had MAX_ATTEMPTS tries.
async function retryLater(deps: CardDeps, key: string, messageId: string, error: unknown): Promise<CardOutcome> {
  const again = await deps.sentLog.release(key)
  return done(deps, again ? 'failed' : 'refused', messageId, reasonOf(error))
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? withoutNumbers(`${error.name}: ${error.message}`) : 'unknown error'

// Meta's message id (wamid.) is base64 that holds the sender's number, so the log keeps only a short hash of it: enough
// to match the lines of one message, never the number. The id ends in a random part, so the hash cannot be reversed.
const messageTag = (messageId: string): string => createHash('sha256').update(messageId).digest('hex').slice(0, 16)

function done(deps: CardDeps, outcome: CardOutcome, messageId: string, reason?: string): CardOutcome {
  // Structured, one line: the outcome and the message's hash only (never the number, the id or the text).
  deps.log(JSON.stringify({ event: 'whatsapp_card', outcome, message: messageTag(messageId), ...(reason ? { reason } : {}) }))
  return outcome
}

// ---------------------------------------------------------------------------------------------------------------
// The webhook (Meta's calls). The route file that uses these is created only after AP-40.

/** Meta signs every webhook body with the app secret: X-Hub-Signature-256: sha256=<hex HMAC-SHA256>. */
export function verifyWebhookSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith('sha256=')) return false
  const given = header.slice(7)
  if (!/^[0-9a-f]{64}$/i.test(given)) return false
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest()
  return timingSafeEqual(expected, Buffer.from(given, 'hex'))
}

const plain = (status: number, body: string | null = null) =>
  new Response(body, { status, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } })

// Digests of equal length, so the time taken never tells the token's length.
const same = (a: string, b: string): boolean =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

/** Meta's subscription check (GET): echo hub.challenge only for our verify token. */
export function verifyChallenge(url: URL, verifyToken: string): Response {
  const mode = url.searchParams.get('hub.mode')
  const token = url.searchParams.get('hub.verify_token') ?? ''
  const challenge = url.searchParams.get('hub.challenge') ?? ''
  if (mode !== 'subscribe' || !same(token, verifyToken) || !/^[\w-]{1,200}$/.test(challenge)) return plain(403)
  return plain(200, challenge)
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/**
 * The visitors' text messages in one webhook body. Delivery statuses (sent, delivered, read) and other kinds of
 * message are ignored: B-6.1 tracks no delivery status (Ruling in the evidence file).
 */
export function readInboundMessages(body: unknown, ourNumberId?: string): InboundMessage[] {
  const found: InboundMessage[] = []
  for (const entry of items(record(body)?.entry)) {
    for (const change of items(record(entry)?.changes)) {
      const value = record(record(change)?.value)
      // An app can serve several numbers; a message to another number is not ours to answer.
      const to = record(value?.metadata)?.phone_number_id
      if (ourNumberId !== undefined && to !== undefined && to !== ourNumberId) continue
      for (const m of items(value?.messages)) {
        if (found.length >= MAX_MESSAGES_PER_BODY) return found
        const msg = record(m)
        const text = record(msg?.text)?.body
        if (msg?.type === 'text' && typeof msg.id === 'string' && typeof msg.from === 'string' && typeof text === 'string') {
          found.push({ messageId: msg.id, from: msg.from, text })
        }
      }
    }
  }
  return found
}

/** The body as text, or null once it passes `max` bytes (it stops reading there, with or without a declared length). */
async function readLimited(request: Request, max: number): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done: finished, value } = await reader.read()
    if (finished) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * One webhook POST from Meta: refuse a body over 64 KB (413) or without a valid signature (403), then send a card for
 * every text message to our number in it. Answers 503 when a card failed for now ('failed': Meta's 429 or 5xx, no
 * connection, or the watch could not be read), so Meta delivers the body again: the sent log turns the cards that did
 * go out into 'duplicate' then, and the failed one is tried again, at most MAX_ATTEMPTS times. Otherwise 200, also
 * after a lasting refusal or a timeout, which a second delivery would not mend. The sent log lives in this server's
 * memory, so after a restart a re-delivered body can send a card a second time (the shared table is held).
 */
export async function handleWebhookPost(request: Request, settings: WhatsAppSettings, deps: CardDeps): Promise<Response> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (!(declared <= MAX_WEBHOOK_BYTES)) return plain(413)
  const raw = await readLimited(request, MAX_WEBHOOK_BYTES)
  if (raw === null) return plain(413)
  if (!verifyWebhookSignature(raw, request.headers.get('x-hub-signature-256'), settings.appSecret)) return plain(403)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return plain(400)
  }
  let retry = false
  for (const message of readInboundMessages(body, settings.phoneNumberId)) {
    if ((await attachWatchCard(message, deps)) === 'failed') retry = true
  }
  return plain(retry ? 503 : 200)
}

// ---------------------------------------------------------------------------------------------------------------
// The watch page for a handle, from the page-data functions

type FindPayload = Pick<Payload, 'find'>

/**
 * A code carries only the watch handle (handles are unique), and the page data reads a watch by brand and handle.
 * This finds the brand of an ACTIVE watch (as the page-data reads do: public catalogue fields only) and returns
 * getWatchPage(), so the card shows exactly what the public page shows.
 */
export function pageDataFinder(payload: FindPayload): (handle: string) => Promise<WatchPage | null> {
  return async (handle) => {
    if (!isValidHandle(handle)) return null
    const { docs } = await payload.find({
      collection: 'watches',
      where: { and: [{ handle: { equals: handle } }, { status: { equals: 'active' } }] },
      select: { brand: true },
      populate: { brands: { handle: true } },
      depth: 1,
      limit: 1,
      pagination: false,
      overrideAccess: true,
    })
    const brand = record(record(docs[0])?.brand)
    const brandHandle = typeof brand?.handle === 'string' ? brand.handle : null
    return brandHandle ? getWatchPage(brandHandle, handle) : null
  }
}
