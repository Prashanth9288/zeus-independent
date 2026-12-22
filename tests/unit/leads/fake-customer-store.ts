import type { CustomerStore, NewCustomer, StoredCustomer } from '@/server/leads/customers'
import { CustomerStoreError } from '@/server/leads/customers'

// B-5.8: an in-memory stand-in for the Shopify customers of a dev store. Tests never reach Shopify. It records every
// call so a test can prove that a dry run changed nothing and that a customer without the zi-lead tag was never
// touched. It answers oldest first, one page at a time, like Shopify. `honest: false` makes it answer the way a wrong
// Shopify search would (every customer, tagged or not, buyer or not, of any age, and more than `first`), so the
// retention job's own checks are tested, not only the store's query.
export type FakeCustomer = StoredCustomer & { fields?: NewCustomer }

export function createFakeCustomerStore(
  customers: FakeCustomer[] = [],
  {
    honest = true,
    refuseDelete = new Set<string>(),
    takenEmails = new Set<string>(),
    pageSize,
  }: { honest?: boolean; refuseDelete?: Set<string>; takenEmails?: Set<string>; pageSize?: number } = {},
) {
  const rows = new Map(customers.map((customer) => [customer.id, { ...customer }]))
  const calls: { method: 'create' | 'listTagged' | 'delete'; argument: unknown }[] = []
  let next = 1

  const store: CustomerStore = {
    async create(customer) {
      calls.push({ method: 'create', argument: customer })
      if (customer.email !== undefined && takenEmails.has(customer.email))
        throw new CustomerStoreError('Shopify did not create the customer: Email has already been taken', 'taken')
      const id = `gid://shopify/Customer/${9000 + next++}`
      rows.set(id, { id, tags: [...customer.tags], createdAt: new Date().toISOString(), numberOfOrders: 0, hasAccount: false, fields: customer })
      return { id }
    },
    async listTagged(tag, options) {
      calls.push({ method: 'listTagged', argument: { tag, ...options } })
      const matching = [...rows.values()]
        .filter((row) => !honest || (row.tags.includes(tag) && row.numberOfOrders === 0))
        .filter((row) => !honest || Date.parse(row.createdAt) < options.createdBefore.getTime())
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const start = options.after === undefined ? 0 : Number(options.after)
      const size = pageSize ?? (honest ? options.first : options.first * 3)
      const page = matching.slice(start, start + size)
      const end = start + page.length
      return {
        customers: page.map(({ fields: _fields, ...row }) => ({ ...row, tags: [...row.tags] })),
        nextCursor: end < matching.length ? String(end) : null,
      }
    },
    async delete(id) {
      calls.push({ method: 'delete', argument: id })
      if (refuseDelete.has(id)) return { deleted: false, reason: 'Customer can’t be deleted because they have orders' }
      if (!rows.delete(id)) return { deleted: false, reason: 'Customer does not exist' }
      return { deleted: true }
    },
  }
  return { store, rows, calls }
}
