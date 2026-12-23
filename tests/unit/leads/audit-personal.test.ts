import type { Field, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { Leads } from '@/collections/Leads'
import { auditAfterChange, auditAfterDelete, maskPersonal } from '@/hooks/audit'

// B-6.12 (LEAD-4): nobody can delete an audit-events row, so a visitor's name, WhatsApp number and email must never
// be copied into one; otherwise the retention job could remove the lead but never its copy in the log. A field marked
// custom.personal is recorded as changed, with '[personal]' in place of each value that is not empty.
const fields: Field[] = [
  { name: 'code', type: 'text' },
  { name: 'name', type: 'text', custom: { personal: true } },
  { name: 'email', type: 'text', custom: { personal: true } },
]

describe('maskPersonal', () => {
  it('replaces the values of personal fields, keeps empty sides empty and leaves other fields alone', () => {
    expect(
      maskPersonal(fields, {
        code: { from: null, to: 'ZI-1' },
        name: { from: null, to: 'Test Visitor' },
        email: { from: 'old@example.test', to: null },
      }),
    ).toEqual({
      code: { from: null, to: 'ZI-1' },
      name: { from: null, to: '[personal]' },
      email: { from: '[personal]', to: null },
    })
  })
})

describe('the audit hooks on a personal table', () => {
  const collection = { slug: 'leads', fields, auth: false } as never
  const reqWith = () => {
    const create = vi.fn(async () => ({}))
    return { create, req: { payload: { create }, user: null } as unknown as PayloadRequest }
  }
  const written = (create: ReturnType<typeof vi.fn>) => JSON.stringify((create.mock.calls[0] as unknown[])[0])

  it('a create, an update and a delete never write the personal values to the log', async () => {
    const doc = { id: 1, code: 'ZI-1', name: 'Test Visitor', email: 'visitor@example.test' }
    for (const run of [
      (req: PayloadRequest) => auditAfterChange({ collection, doc, previousDoc: {}, operation: 'create', req } as never),
      (req: PayloadRequest) =>
        auditAfterChange({ collection, doc: { ...doc, name: null }, previousDoc: doc, operation: 'update', req } as never),
      (req: PayloadRequest) => auditAfterDelete({ collection, doc, id: 1, req } as never),
    ]) {
      const { create, req } = reqWith()
      await run(req)
      const text = written(create)
      expect(text).not.toContain('Test Visitor')
      expect(text).not.toContain('visitor@example.test')
      expect(text).toContain('[personal]')
    }
  })
})

describe('the leads table', () => {
  it('marks every field that holds a visitor detail as personal', () => {
    const personal = Leads.fields
      .filter((f) => 'name' in f && (f as { custom?: { personal?: boolean } }).custom?.personal === true)
      .map((f) => (f as { name: string }).name)
      .sort()
    expect(personal).toEqual(['contact', 'email', 'name', 'whatsapp'])
  })

  it('has the quote type and the fields the quote form stores', () => {
    const type = Leads.fields.find((f) => 'name' in f && f.name === 'type') as { options: string[] }
    expect(type.options).toEqual(['enquiry', 'sell', 'quote'])
    const names = Leads.fields.map((f) => ('name' in f ? f.name : ''))
    for (const name of ['whatsapp', 'email', 'consentAt', 'consentWording']) expect(names).toContain(name)
  })
})

describe('the consent record of a lead', () => {
  it('is written only by the route (which skips the access rules): nobody can create or change it by hand', () => {
    for (const name of ['consentAt', 'consentWording']) {
      const field = Leads.fields.find((f) => 'name' in f && f.name === name) as
        | { access?: { create?: (args: never) => unknown; update?: (args: never) => unknown } }
        | undefined
      expect(field?.access?.create?.({ req: { user: { role: 'owner' } } } as never), `${name} create`).toBe(false)
      expect(field?.access?.update?.({ req: { user: { role: 'owner' } } } as never), `${name} update`).toBe(false)
    }
  })
})
