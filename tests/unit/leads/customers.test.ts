import { describe, expect, it } from 'vitest'

import {
  CustomerStoreError,
  LEAD_TAG,
  createShopifyCustomerStore,
  parseLead,
  readLeadStoreSettings,
  saveLeadAsCustomer,
  type CustomerFetch,
} from '@/server/leads/customers'

import { createFakeCustomerStore } from './fake-customer-store'

// B-5.8 (LEAD-3, AP-36): a lead is saved as a Shopify customer tagged zi-lead, with the time and wording of the
// visitor's consent. Made-up test contacts only (example.test addresses, +1 555 numbers).
const NOW = new Date('2027-03-01T10:00:00.000Z')
const WORDING = 'placeholder-v0'
const lead = { name: 'Test Visitor', country: 'AE', whatsapp: '+447700900123', email: 'visitor@example.test', consent: true }

describe('parseLead', () => {
  it('accepts exactly the five fields and tidies them', () => {
    expect(parseLead({ ...lead, name: '  Test Visitor ', country: 'ae', whatsapp: '+44 (7700) 900-123', email: 'Visitor@Example.test' })).toEqual({
      ok: true,
      lead: { name: 'Test Visitor', country: 'AE', whatsapp: '+447700900123', email: 'visitor@example.test' },
    })
  })

  it('refuses hidden and invisible characters in a name, but keeps the joiners some scripts need', () => {
    const hidden = ['\u0000', '\u061C', '\u00AD', '\u2060', '\uFE0F', '\u3164', '\u{E0041}', '\u202E', '\uFEFF', '\u200B']
    for (const mark of hidden) expect(parseLead({ ...lead, name: `Test${mark}Visitor` })).toEqual({ ok: false, error: 'name has characters that are not allowed' })
    expect(parseLead({ ...lead, name: 'Test\u200C' })).toEqual({ ok: false, error: 'name has characters that are not allowed' })
    expect(parseLead({ ...lead, name: 'می\u200Cخواهم' })).toMatchObject({ ok: true })
  })

  it('accepts only real country codes and plausible email addresses', () => {
    for (const country of ['XX', 'UK', 'EU']) expect(parseLead({ ...lead, country })).toEqual({ ok: false, error: 'country must be a two-letter country code' })
    // Shopify's own CountryCode list (API 2026-10): a US territory is sent as US, and Kosovo has its own code.
    for (const country of ['AS', 'PR', 'VI', 'AQ', 'ZZ']) expect(parseLead({ ...lead, country })).toMatchObject({ ok: false })
    for (const country of ['XK', 'AC', 'TA', 'US', 'IN', 'GB']) expect(parseLead({ ...lead, country })).toMatchObject({ ok: true })
    for (const email of ['.a@example.test', 'a.@example.test', 'a..b@example.test', 'a@-x.test'])
      expect(parseLead({ ...lead, email })).toEqual({ ok: false, error: 'email is not an email address' })
    expect(parseLead({ ...lead, email: 'visitor@example.xn--p1ai' })).toMatchObject({ ok: true })
  })

  it('refuses a lead without the consent box ticked', () => {
    expect(parseLead({ ...lead, consent: false })).toEqual({ ok: false, error: 'consent is required' })
    expect(parseLead({ ...lead, consent: 'yes' })).toEqual({ ok: false, error: 'consent is required' })
    const { consent: _consent, ...withoutConsent } = lead
    expect(parseLead(withoutConsent)).toEqual({ ok: false, error: 'consent is required' })
  })

  it('refuses any extra field, so nothing else can be stored', () => {
    expect(parseLead({ ...lead, tags: ['vip'] })).toEqual({ ok: false, error: 'field not accepted: tags' })
    expect(parseLead({ ...lead, consentAt: '2020-01-01' })).toEqual({ ok: false, error: 'field not accepted: consentAt' })
  })

  it('needs a name and a way to answer', () => {
    expect(parseLead({ ...lead, name: '   ' })).toEqual({ ok: false, error: 'name is required' })
    expect(parseLead({ ...lead, name: 'x'.repeat(101) })).toEqual({ ok: false, error: 'name is too long' })
    expect(parseLead({ ...lead, name: 'Test\u0000Visitor' })).toEqual({ ok: false, error: 'name has characters that are not allowed' })
    expect(parseLead({ name: 'Test Visitor', consent: true })).toEqual({ ok: false, error: 'a WhatsApp number or an email is needed' })
  })

  it('refuses a malformed number, email or country', () => {
    expect(parseLead({ ...lead, whatsapp: '0555 0100' })).toEqual({
      ok: false,
      error: 'WhatsApp must be a full international number with its country code, starting with +',
    })
    expect(parseLead({ ...lead, email: 'not-an-email' })).toEqual({ ok: false, error: 'email is not an email address' })
    expect(parseLead({ ...lead, email: `${'a'.repeat(250)}@example.test` })).toEqual({ ok: false, error: 'email is not an email address' })
    expect(parseLead({ ...lead, country: 'UAE' })).toEqual({ ok: false, error: 'country must be a two-letter country code' })
    expect(parseLead(['not', 'an', 'object'])).toEqual({ ok: false, error: 'the lead must be an object' })
  })
})

describe('saveLeadAsCustomer', () => {
  it('creates one customer tagged zi-lead with the consent time and wording', async () => {
    const { store, calls } = createFakeCustomerStore()
    const result = await saveLeadAsCustomer(lead, { store, now: () => NOW, wording: WORDING })
    expect(result).toEqual({ ok: true, id: 'gid://shopify/Customer/9001' })
    expect(calls).toEqual([
      {
        method: 'create',
        argument: {
          firstName: 'Test Visitor',
          email: 'visitor@example.test',
          phone: '+447700900123',
          countryCode: 'AE',
          tags: [LEAD_TAG],
          consentAt: '2027-03-01T10:00:00.000Z',
          note: 'Zeus Independent lead. Contact consent given 2027-03-01T10:00:00.000Z (wording placeholder-v0).',
        },
      },
    ])
  })

  it('saves nothing without consent', async () => {
    const { store, calls } = createFakeCustomerStore()
    expect(await saveLeadAsCustomer({ ...lead, consent: false }, { store, now: () => NOW, wording: WORDING })).toEqual({
      ok: false,
      error: 'consent is required',
    })
    expect(calls).toEqual([])
  })

  it('answers "already a customer" when Shopify already has the email or number, without saying more', async () => {
    const { store } = createFakeCustomerStore([], { takenEmails: new Set(['visitor@example.test']) })
    expect(await saveLeadAsCustomer(lead, { store, now: () => NOW, wording: WORDING })).toEqual({ ok: false, error: 'already a customer' })
  })

  it('lets any other store failure throw, for the caller to answer with one generic message', async () => {
    const { store } = createFakeCustomerStore()
    store.create = async () => {
      throw new CustomerStoreError('Shopify could not be reached: timeout')
    }
    await expect(saveLeadAsCustomer(lead, { store, now: () => NOW, wording: WORDING })).rejects.toThrow(CustomerStoreError)
  })
})

describe('readLeadStoreSettings', () => {
  const base = {
    SHOPIFY_LEADS_SHOP: 'zi-dev.myshopify.com',
    SHOPIFY_LEADS_CUSTOMER_TOKEN: 'test-token-not-real',
    SHOPIFY_DEV_SHOP: 'zi-dev.myshopify.com',
    SHOPIFY_SHOP: 'zi-live.myshopify.com',
  }

  it('is off unless the owner switched it on (AP-36)', () => {
    expect(readLeadStoreSettings({ ...base })).toEqual({ on: false, reason: 'lead storage in Shopify is switched off (ZI_LEADS_SHOPIFY)' })
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'yes' })).toEqual({ on: false, reason: 'ZI_LEADS_SHOPIFY must be off, dev or live' })
  })

  it('refuses to start without its token', () => {
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'dev', SHOPIFY_LEADS_CUSTOMER_TOKEN: ' ' })).toEqual({
      on: false,
      reason: 'SHOPIFY_LEADS_CUSTOMER_TOKEN is missing',
    })
  })

  it('never repeats the token in a refusal', () => {
    const refusal = readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'dev', SHOPIFY_LEADS_SHOP: 'zeuskicks.com' })
    expect(refusal).toEqual({ on: false, reason: 'SHOPIFY_LEADS_SHOP must be a .myshopify.com name' })
    expect(JSON.stringify(refusal)).not.toContain('test-token-not-real')
  })

  it('in dev mode reaches only the named dev store, and fails closed when it is not named', () => {
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'dev' })).toEqual({ on: true, shop: 'zi-dev.myshopify.com', token: 'test-token-not-real' })
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'dev', SHOPIFY_LEADS_SHOP: 'zi-live.myshopify.com' })).toEqual({
      on: false,
      reason: 'ZI_LEADS_SHOPIFY is dev, so SHOPIFY_LEADS_SHOP must be the dev store SHOPIFY_DEV_SHOP',
    })
    const { SHOPIFY_DEV_SHOP: _dev, ...noDev } = base
    expect(readLeadStoreSettings({ ...noDev, ZI_LEADS_SHOPIFY: 'dev' })).toMatchObject({ on: false })
    const { SHOPIFY_SHOP: _live, ...noLive } = base
    expect(readLeadStoreSettings({ ...noLive, ZI_LEADS_SHOPIFY: 'dev' })).toEqual({
      on: false,
      reason: 'SHOPIFY_SHOP (the live store) must be named, so that dev mode can refuse it',
    })
    expect(
      readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'dev', SHOPIFY_DEV_SHOP: 'ZI-LIVE.myshopify.com', SHOPIFY_LEADS_SHOP: 'zi-live.myshopify.com' }),
    ).toMatchObject({ on: false })
  })

  it('in live mode reaches only the live store', () => {
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'live' })).toEqual({
      on: false,
      reason: 'ZI_LEADS_SHOPIFY is live, so SHOPIFY_LEADS_SHOP must be the live store SHOPIFY_SHOP',
    })
    expect(readLeadStoreSettings({ ...base, ZI_LEADS_SHOPIFY: 'live', SHOPIFY_LEADS_SHOP: 'zi-live.myshopify.com' })).toEqual({
      on: true,
      shop: 'zi-live.myshopify.com',
      token: 'test-token-not-real',
    })
  })
})

type Sent = { url: string; init: Parameters<CustomerFetch>[1] }
function fakeFetch(answers: { status?: number; body: unknown }[]) {
  const sent: Sent[] = []
  const fetch: CustomerFetch = async (url, init) => {
    sent.push({ url, init })
    const answer = answers.shift() ?? { status: 500, body: {} }
    return { status: answer.status ?? 200, text: async () => JSON.stringify(answer.body) }
  }
  return { fetch, sent }
}

describe('createShopifyCustomerStore', () => {
  const token = 'test-token-not-real'

  it('refuses to start without a token or with a shop that is not a myshopify name', () => {
    expect(() => createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token: '', fetch: fakeFetch([]).fetch })).toThrow(
      'The customer token is missing.',
    )
    expect(() => createShopifyCustomerStore({ shop: 'zeuskicks.com', token, fetch: fakeFetch([]).fetch })).toThrow(
      'The shop must be a .myshopify.com name.',
    )
  })

  it('creates the customer through the Admin API with the tag and the consent field', async () => {
    const { fetch, sent } = fakeFetch([{ body: { data: { customerCreate: { customer: { id: 'gid://shopify/Customer/1' }, userErrors: [] } } } }])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    await expect(
      store.create({
        firstName: 'Test Visitor',
        email: 'visitor@example.test',
        phone: '+447700900123',
        countryCode: 'AE',
        tags: [LEAD_TAG],
        consentAt: NOW.toISOString(),
        note: 'note',
      }),
    ).resolves.toEqual({ id: 'gid://shopify/Customer/1' })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://zi-dev.myshopify.com/admin/api/2026-10/graphql.json')
    expect(sent[0].init.redirect).toBe('manual')
    expect(sent[0].init.headers['X-Shopify-Access-Token']).toBe(token)
    const body = JSON.parse(sent[0].init.body)
    expect(body.query).toContain('customerCreate')
    expect(body.variables.input).toEqual({
      firstName: 'Test Visitor',
      email: 'visitor@example.test',
      phone: '+447700900123',
      addresses: [{ countryCode: 'AE' }],
      tags: ['zi-lead'],
      note: 'note',
      metafields: [{ namespace: 'zi', key: 'lead_consent_at', type: 'date_time', value: '2027-03-01T10:00:00.000Z' }],
    })
  })

  it('lists one page of zi-lead customers without orders created before the cut-off, with the next page’s cursor', async () => {
    const { fetch, sent } = fakeFetch([
      {
        body: {
          data: {
            customers: {
              nodes: [
                { id: 'gid://shopify/Customer/2', tags: ['zi-lead'], createdAt: '2026-01-01T00:00:00Z', numberOfOrders: '0', state: 'DISABLED' },
                { id: 'gid://shopify/Customer/5', tags: ['zi-lead'], createdAt: '2026-01-02T00:00:00Z', numberOfOrders: '0', state: 'ENABLED' },
              ],
              pageInfo: { hasNextPage: true, endCursor: 'cursor-2' },
            },
          },
        },
      },
      { body: { data: { customers: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } },
    ])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    await expect(store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 25 })).resolves.toEqual({
      customers: [
        { id: 'gid://shopify/Customer/2', tags: ['zi-lead'], createdAt: '2026-01-01T00:00:00Z', numberOfOrders: 0, hasAccount: false },
        { id: 'gid://shopify/Customer/5', tags: ['zi-lead'], createdAt: '2026-01-02T00:00:00Z', numberOfOrders: 0, hasAccount: true },
      ],
      nextCursor: 'cursor-2',
    })
    expect(JSON.parse(sent[0].init.body).variables).toEqual({
      first: 25,
      query: "tag:'zi-lead' AND orders_count:0 AND customer_date:<'2027-03-01T10:00:00.000Z'",
    })
    await expect(store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 25, after: 'cursor-2' })).resolves.toEqual({ customers: [], nextCursor: null })
    expect(JSON.parse(sent[1].init.body).variables.after).toBe('cursor-2')
  })

  it('reads an unreadable order count as "has orders", so the customer is left alone', async () => {
    const node = (numberOfOrders: unknown) => ({ id: 'gid://shopify/Customer/4', tags: ['zi-lead'], createdAt: '2026-01-01T00:00:00Z', numberOfOrders })
    const { fetch } = fakeFetch([{ body: { data: { customers: { nodes: [node(null), node(''), node('-1'), node('3')] } } } }])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    const listed = await store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 10 })
    expect(listed.customers.map((customer) => customer.numberOfOrders)).toEqual([Infinity, Infinity, Infinity, 3])
  })

  it('reports a delete Shopify refuses instead of throwing', async () => {
    const { fetch } = fakeFetch([
      { body: { data: { customerDelete: { deletedCustomerId: null, userErrors: [{ field: ['id'], message: 'Customer has orders' }] } } } },
      { body: { data: { customerDelete: { deletedCustomerId: 'gid://shopify/Customer/3', userErrors: [] } } } },
    ])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    await expect(store.delete('gid://shopify/Customer/3')).resolves.toEqual({ deleted: false, reason: 'Customer has orders' })
    await expect(store.delete('gid://shopify/Customer/3')).resolves.toEqual({ deleted: true })
  })

  it('refuses an id that is not a Shopify customer id, before sending anything', async () => {
    const { fetch, sent } = fakeFetch([])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    await expect(store.delete('gid://shopify/Order/3')).rejects.toThrow(CustomerStoreError)
    expect(sent).toHaveLength(0)
  })

  it('answers "taken" for an email or number Shopify already has, and cuts the token out of its words', async () => {
    const { fetch } = fakeFetch([
      { body: { data: { customerCreate: { customer: null, userErrors: [{ field: ['email'], message: 'Email has already been taken' }] } } } },
      { body: { data: { customerCreate: { customer: null, userErrors: [{ field: ['note'], message: `bad note ${token}` }] } } } },
    ])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch })
    const customer = { firstName: 'Test Visitor', email: 'visitor@example.test', tags: [LEAD_TAG], consentAt: NOW.toISOString(), note: 'n' }
    const taken = await store.create(customer).catch((e: unknown) => e)
    expect(taken).toBeInstanceOf(CustomerStoreError)
    expect((taken as CustomerStoreError).code).toBe('taken')
    const other = await store.create(customer).catch((e: unknown) => e)
    expect((other as CustomerStoreError).code).toBeUndefined()
    expect((other as Error).message).not.toContain(token)
  })

  it('cuts the token out of a network error and reads THROTTLED as "slow down"', async () => {
    const throwing: CustomerFetch = async () => {
      throw new Error(`connect failed with header ${token}`)
    }
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch: throwing })
    const error = await store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 1 }).catch((e: unknown) => e)
    expect((error as Error).message).not.toContain(token)
    const throttled = fakeFetch([{ body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] } }])
    const slow = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch: throttled.fetch })
    await expect(slow.listTagged(LEAD_TAG, { createdBefore: NOW, first: 1 })).rejects.toThrow('slow down')
  })

  it('never follows a redirect and never puts the token in an error', async () => {
    const leaky = fakeFetch([{ status: 302, body: {} }, { body: { errors: [{ message: `bad token ${token}` }] } }])
    const store = createShopifyCustomerStore({ shop: 'zi-dev.myshopify.com', token, fetch: leaky.fetch })
    await expect(store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 1 })).rejects.toThrow('redirect')
    const error = await store.listTagged(LEAD_TAG, { createdBefore: NOW, first: 1 }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CustomerStoreError)
    expect((error as Error).message).not.toContain(token)
    expect((error as Error).message).toContain('[token]')
  })
})
