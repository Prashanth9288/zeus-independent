// B-5.8 (PRD LEAD-3, AP-16, AP-36): a lead saved as a Shopify customer tagged zi-lead, with the time and the wording of
// the visitor's consent. Everything goes through the CustomerStore interface, so the tests use an in-memory store and
// never reach Shopify. The real store (createShopifyCustomerStore) is switched OFF until the owner says yes (AP-36):
// readLeadStoreSettings() answers "off" unless ZI_LEADS_SHOPIFY is dev or live and the customer-only token is set.
// That token is entered by the owner in the staging host's own settings page; it never lives in anyone's .env.
//
// The real store is built for a token that must never leak (the same rules as Person A's photo writer):
//  - the token goes only to the shop's own Admin API address, and no request follows a redirect;
//  - nothing is repeated on its own (a repeated customerCreate could make a second customer);
//  - every message that leaves this file has the token cut out of it, and no error keeps the original as its cause.

import { isCountryCode } from './countries'

/** The one tag that marks a customer as ours. The retention job (retention.ts) touches no customer without it. */
export const LEAD_TAG = 'zi-lead'
/** Where the consent time is kept on the customer, beside a readable note. */
export const CONSENT_METAFIELD = { namespace: 'zi', key: 'lead_consent_at', type: 'date_time' } as const
/** The Admin API version this client is written against (the same as src/server/shopify/files-api.ts). */
export const SHOPIFY_API_VERSION = '2026-10'

// ---------------------------------------------------------------------------------------------------------------
// The lead: exactly name, country, WhatsApp, email and the consent box (the quote form of B-6.12 sends the same).

export type Lead = { name: string; country?: string; whatsapp?: string; email?: string }
type Parsed = { ok: true; lead: Lead } | { ok: false; error: string }

const FIELDS = new Set(['name', 'country', 'whatsapp', 'email', 'consent'])
const NAME_MAX = 100
// Characters that can hide or reorder text: control and format characters (bidirectional marks, zero-width spaces,
// soft hyphens, tag characters), private-use and unassigned code points, line and paragraph separators, variation
// selectors and the Hangul fillers that draw as blanks. The two joiners (U+200C, U+200D) that Persian, Arabic-script
// and Indic names need are allowed between two letters only.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/u
const JOINER_BETWEEN_LETTERS = /(?<=[\p{L}\p{M}])[\u200C\u200D](?=\p{L})/gu
const PHONE = /^\+[1-9][0-9]{6,14}$/
// A local part with no dot at either end, and a domain of letter-digit labels ending in a letter top-level domain or an
// internationalised one (xn--...).
export const EMAIL =
  /^[A-Za-z0-9%+_-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9%+_-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/

const refuse = (error: string): Parsed => ({ ok: false, error })

export function parseLead(input: unknown): Parsed {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return refuse('the lead must be an object')
  const body = input as Record<string, unknown>
  const extra = Object.keys(body).filter((key) => !FIELDS.has(key))
  if (extra.length > 0) return refuse(`field not accepted: ${extra.join(', ')}`)
  if (body.consent !== true) return refuse('consent is required')

  if (typeof body.name !== 'string' || body.name.trim() === '') return refuse('name is required')
  const raw = body.name.normalize('NFC')
  // Checked before the spaces are tidied, so no hidden mark is quietly turned into a space.
  if (HIDDEN.test(raw.replace(JOINER_BETWEEN_LETTERS, ''))) return refuse('name has characters that are not allowed')
  const name = raw.trim().replace(/\s+/g, ' ')
  if (name.length > NAME_MAX) return refuse('name is too long')

  const lead: Lead = { name }
  if (body.country !== undefined && body.country !== '') {
    const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : ''
    if (!isCountryCode(country)) return refuse('country must be a two-letter country code')
    lead.country = country
  }
  if (body.whatsapp !== undefined && body.whatsapp !== '') {
    // Spaces, dashes, dots and brackets are how people type a number; anything else is refused.
    const typed = typeof body.whatsapp === 'string' ? body.whatsapp.trim() : ''
    const whatsapp = /^[+0-9 ().-]{1,40}$/.test(typed) ? typed.replace(/[ ().-]/g, '') : ''
    if (!PHONE.test(whatsapp)) return refuse('WhatsApp must be a full international number with its country code, starting with +')
    lead.whatsapp = whatsapp
  }
  if (body.email !== undefined && body.email !== '') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (email.length > 254 || !EMAIL.test(email) || email.includes('..')) return refuse('email is not an email address')
    lead.email = email
  }
  if (lead.whatsapp === undefined && lead.email === undefined) return refuse('a WhatsApp number or an email is needed')
  return { ok: true, lead }
}

// ---------------------------------------------------------------------------------------------------------------
// The store: create a customer, list our tagged ones, delete one. Nothing else.

export type NewCustomer = {
  firstName: string
  email?: string
  phone?: string
  countryCode?: string
  tags: string[]
  consentAt: string
  note: string
}
/** `hasAccount`: the customer opened a store account (Shopify state other than DISABLED): a real customer, not only a lead. */
export type StoredCustomer = { id: string; tags: string[]; createdAt: string; numberOfOrders: number; hasAccount: boolean }
export type CustomerPage = { customers: StoredCustomer[]; nextCursor: string | null }
export type DeleteResult = { deleted: true } | { deleted: false; reason: string }

export interface CustomerStore {
  /** Throws a CustomerStoreError; its code is 'taken' when the email or number already belongs to a customer. */
  create(customer: NewCustomer): Promise<{ id: string }>
  /** One page of at most `first` customers with the tag and no orders, created before the cut-off, oldest first. */
  listTagged(tag: string, options: { createdBefore: Date; first: number; after?: string }): Promise<CustomerPage>
  delete(id: string): Promise<DeleteResult>
}

/**
 * Saves one lead as a customer tagged zi-lead. Answers `{ ok: false }` for a lead it refuses and for one whose email or
 * number Shopify already has ('already a customer'); any other store failure throws, and the caller (a public route)
 * answers the visitor with one generic message, never Shopify's words.
 * The consent time is the server's clock, never the browser's, and
 * `wording` names the consent text the visitor saw (a placeholder until counsel approves it, AP-25 and AP-40).
 */
export async function saveLeadAsCustomer(
  input: unknown,
  { store, now = () => new Date(), wording }: { store: CustomerStore; now?: () => Date; wording: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const parsed = parseLead(input)
  if (!parsed.ok) return parsed
  const { lead } = parsed
  const consentAt = now().toISOString()
  const customer: NewCustomer = {
    firstName: lead.name,
    ...(lead.email !== undefined ? { email: lead.email } : {}),
    ...(lead.whatsapp !== undefined ? { phone: lead.whatsapp } : {}),
    ...(lead.country !== undefined ? { countryCode: lead.country } : {}),
    tags: [LEAD_TAG],
    consentAt,
    note: `Zeus Independent lead. Contact consent given ${consentAt} (wording ${wording}).`,
  }
  try {
    const { id } = await store.create(customer)
    return { ok: true, id }
  } catch (error) {
    // A repeat lead, or the email or number of someone who is already a customer. That customer is never tagged
    // zi-lead here: the retention job would then be allowed to delete a customer who was there before.
    if (error instanceof CustomerStoreError && error.code === 'taken') return { ok: false, error: 'already a customer' }
    throw error
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Settings: off unless the owner switched it on (AP-36). Messages name settings, never their values.

export type LeadStoreSettings = { on: true; shop: string; token: string } | { on: false; reason: string }

const SHOP = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/
const shopName = (value: string | undefined) => (value ?? '').trim().toLowerCase()

/**
 * Which store a switch may reach. Fails closed: dev reaches only the dev store named in SHOPIFY_DEV_SHOP, and only when
 * the live store SHOPIFY_SHOP is named too and differs from it; live reaches only SHOPIFY_SHOP. Shared by the lead
 * store and the retention job, which have their own switch, shop and token (`names`). Messages name settings only.
 */
export function readShopTarget(
  env: Record<string, string | undefined>,
  names: { mode: string; shop: string; token: string },
  offReason: string,
): LeadStoreSettings {
  const mode = (env[names.mode] ?? '').trim()
  if (mode === '' || mode === 'off') return { on: false, reason: offReason }
  if (mode !== 'dev' && mode !== 'live') return { on: false, reason: `${names.mode} must be off, dev or live` }
  const shop = shopName(env[names.shop])
  if (!SHOP.test(shop)) return { on: false, reason: `${names.shop} must be a .myshopify.com name` }
  const token = (env[names.token] ?? '').trim()
  if (token === '') return { on: false, reason: `${names.token} is missing` }
  const live = shopName(env.SHOPIFY_SHOP)
  if (!SHOP.test(live)) return { on: false, reason: 'SHOPIFY_SHOP (the live store) must be named, so that dev mode can refuse it' }
  if (mode === 'dev') {
    const dev = shopName(env.SHOPIFY_DEV_SHOP)
    if (!SHOP.test(dev) || dev === live || shop !== dev)
      return { on: false, reason: `${names.mode} is dev, so ${names.shop} must be the dev store SHOPIFY_DEV_SHOP` }
  } else if (shop !== live) {
    return { on: false, reason: `${names.mode} is live, so ${names.shop} must be the live store SHOPIFY_SHOP` }
  }
  return { on: true, shop, token }
}

export function readLeadStoreSettings(env: Record<string, string | undefined> = process.env): LeadStoreSettings {
  return readShopTarget(
    env,
    { mode: 'ZI_LEADS_SHOPIFY', shop: 'SHOPIFY_LEADS_SHOP', token: 'SHOPIFY_LEADS_CUSTOMER_TOKEN' },
    'lead storage in Shopify is switched off (ZI_LEADS_SHOPIFY)',
  )
}

// ---------------------------------------------------------------------------------------------------------------
// The real store: three Admin GraphQL calls.

export type CustomerFetchInit = {
  method: 'POST'
  headers: Record<string, string>
  body: string
  redirect: 'manual'
  signal: AbortSignal
}
export type CustomerFetch = (url: string, init: CustomerFetchInit) => Promise<{ status: number; text(): Promise<string> }>

export class CustomerStoreError extends Error {
  /** 'taken': Shopify already has a customer with this email or number. */
  readonly code?: 'taken'
  constructor(message: string, code?: 'taken') {
    super(message)
    this.name = 'CustomerStoreError'
    if (code) this.code = code
  }
}

const TIMEOUT_MS = 30_000
// A header value: visible ASCII only, so a token cannot carry a line break into the request.
const TOKEN_SHAPE = /^[\x21-\x7e]{1,512}$/
const CUSTOMER_ID = /^gid:\/\/shopify\/Customer\/[0-9]{1,20}$/

const CREATE = `mutation ZiLeadCreate($input: CustomerInput!) {
  customerCreate(input: $input) { customer { id } userErrors { field message } }
}`
const LIST = `query ZiLeadList($first: Int!, $after: String, $query: String!) {
  customers(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
    nodes { id tags createdAt numberOfOrders state }
    pageInfo { hasNextPage endCursor }
  }
}`
const DELETE = `mutation ZiLeadDelete($input: CustomerDeleteInput!) {
  customerDelete(input: $input) { deletedCustomerId userErrors { field message } }
}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function createShopifyCustomerStore({
  shop,
  token: rawToken,
  fetch,
}: {
  shop: string
  token: string
  fetch: CustomerFetch
}): CustomerStore {
  if (!SHOP.test(shop)) throw new CustomerStoreError('The shop must be a .myshopify.com name.')
  const token = rawToken.trim()
  if (token === '') throw new CustomerStoreError('The customer token is missing.')
  if (!TOKEN_SHAPE.test(token)) throw new CustomerStoreError('The customer token is not written the way a token is.')

  const clean = (text: string): string => {
    let out = text
    for (const secret of [token, rawToken]) if (secret) out = out.split(secret).join('[token]')
    return out
  }
  const messages = (errors: unknown): string =>
    clean(
      (Array.isArray(errors) ? errors : [])
        .map((error) => (isRecord(error) && typeof error.message === 'string' ? error.message : ''))
        .filter(Boolean)
        .join('; '),
    ).slice(0, 300)

  async function admin(query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    let response: Awaited<ReturnType<CustomerFetch>>
    try {
      response = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      throw new CustomerStoreError(`Shopify could not be reached: ${clean(error instanceof Error ? error.message : 'unknown error').slice(0, 200)}`)
    }
    const { status } = response
    if (status === 401 || status === 403)
      throw new CustomerStoreError('Shopify refused the customer token. It must belong to this shop and allow customers.')
    if (status === 429) throw new CustomerStoreError('Shopify asked us to slow down. Try again later.')
    if (status >= 300 && status < 400) throw new CustomerStoreError('Shopify answered with a redirect, which is never followed.')
    if (status !== 200) throw new CustomerStoreError(`Shopify answered with status ${status}.`)
    let body: unknown
    try {
      body = JSON.parse(await response.text())
    } catch {
      throw new CustomerStoreError("Shopify's answer was not JSON.")
    }
    if (!isRecord(body)) throw new CustomerStoreError("Shopify's answer could not be understood.")
    const throttled =
      Array.isArray(body.errors) && body.errors.some((e) => isRecord(e) && isRecord(e.extensions) && e.extensions.code === 'THROTTLED')
    if (throttled) throw new CustomerStoreError('Shopify asked us to slow down. Try again later.')
    if (body.errors !== undefined) throw new CustomerStoreError(`Shopify reported an error: ${messages(body.errors) || 'no details'}`)
    if (!isRecord(body.data)) throw new CustomerStoreError("Shopify's answer held no data.")
    return body.data
  }

  return {
    async create(customer) {
      const input: Record<string, unknown> = { firstName: customer.firstName }
      if (customer.email !== undefined) input.email = customer.email
      if (customer.phone !== undefined) input.phone = customer.phone
      if (customer.countryCode !== undefined) input.addresses = [{ countryCode: customer.countryCode }]
      input.tags = [...customer.tags]
      input.note = customer.note
      input.metafields = [{ ...CONSENT_METAFIELD, value: customer.consentAt }]
      const data = await admin(CREATE, { input })
      const result = data.customerCreate
      if (!isRecord(result)) throw new CustomerStoreError("Shopify's answer to customerCreate could not be understood.")
      const said = messages(result.userErrors)
      if (said) throw new CustomerStoreError(`Shopify did not create the customer: ${said}`, /has already been taken/i.test(said) ? 'taken' : undefined)
      const id = isRecord(result.customer) ? result.customer.id : undefined
      if (typeof id !== 'string' || !CUSTOMER_ID.test(id)) throw new CustomerStoreError('Shopify did not return a customer id.')
      return { id }
    },

    async listTagged(tag, { createdBefore, first, after }) {
      if (!/^[a-z0-9-]{1,40}$/.test(tag)) throw new CustomerStoreError('The tag must be lower-case letters, digits and dashes.')
      if (!Number.isInteger(first) || first < 1 || first > 250) throw new CustomerStoreError('A page holds 1 to 250 customers.')
      if (Number.isNaN(createdBefore.getTime())) throw new CustomerStoreError('The cut-off is not a date.')
      if (after !== undefined && (after === '' || after.length > 1000)) throw new CustomerStoreError('The page cursor is not one Shopify gave.')
      // Buyers are left out by the search too (orders_count:0); the job checks every answer again anyway.
      const query = `tag:'${tag}' AND orders_count:0 AND customer_date:<'${createdBefore.toISOString()}'`
      const data = await admin(LIST, after === undefined ? { first, query } : { first, after, query })
      const list = isRecord(data.customers) ? data.customers : undefined
      const nodes = list?.nodes
      if (!Array.isArray(nodes)) throw new CustomerStoreError("Shopify's customer list could not be understood.")
      const pageInfo = isRecord(list?.pageInfo) ? list.pageInfo : {}
      const nextCursor =
        pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string' && pageInfo.endCursor !== '' ? pageInfo.endCursor : null
      const customers = nodes.map((node) => {
        if (!isRecord(node) || typeof node.id !== 'string' || !CUSTOMER_ID.test(node.id))
          throw new CustomerStoreError("Shopify's customer list held an entry without an id.")
        // Shopify sends the count as text (UnsignedInt64). Anything unreadable counts as "has orders", so the
        // retention job leaves that customer alone.
        const orders = node.numberOfOrders
        const readable = (typeof orders === 'string' && /^[0-9]{1,19}$/.test(orders)) || (typeof orders === 'number' && Number.isInteger(orders) && orders >= 0)
        return {
          id: node.id,
          tags: Array.isArray(node.tags) ? node.tags.filter((t): t is string => typeof t === 'string') : [],
          createdAt: typeof node.createdAt === 'string' ? node.createdAt : '',
          numberOfOrders: readable ? Number(orders) : Number.POSITIVE_INFINITY,
          // Anything but a plain "no account" counts as an account, so the job leaves that customer alone.
          hasAccount: node.state !== 'DISABLED',
        }
      })
      return { customers, nextCursor }
    },

    async delete(id) {
      if (!CUSTOMER_ID.test(id)) throw new CustomerStoreError('Only a Shopify customer id can be deleted.')
      const data = await admin(DELETE, { input: { id } })
      const result = data.customerDelete
      if (!isRecord(result)) throw new CustomerStoreError("Shopify's answer to customerDelete could not be understood.")
      const said = messages(result.userErrors)
      if (said) return { deleted: false, reason: said }
      if (result.deletedCustomerId !== id) throw new CustomerStoreError('Shopify did not confirm the delete.')
      return { deleted: true }
    },
  }
}
