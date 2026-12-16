/**
 * B-1.9: remove the role-check test data from a database, once the editor/sales check in the browser is done.
 *
 *   pnpm tsx scripts/remove-role-check-data.ts            (dry run: prints what it would remove, removes nothing)
 *   pnpm tsx scripts/remove-role-check-data.ts --apply    (removes it; on the real database only with the owner present)
 *
 * Only these rows can ever match: the watch and the brand whose handle is exactly ROLE_CHECK_HANDLE, and the two users
 * whose email is exactly one of ROLE_CHECK_EMAILS. No other id, handle or address can be given: any argument other
 * than --apply is refused. Every row the database returns is checked again against those values before anything is
 * removed, a test brand that any other watch uses is refused, a watch or brand that any photo points at is refused,
 * and an owner account is never removed. The counts of
 * watches, brands and users are printed before and after, and the run stops if they did not drop by exactly the
 * removed rows. Each removal goes through Payload, so the audit log records it.
 */

export const ROLE_CHECK_HANDLE = 'zi-role-check'
export const ROLE_CHECK_EMAILS = ['role-check-editor@example.test', 'role-check-sales@example.test'] as const

type Table = 'watches' | 'brands' | 'users'
type Row = Record<string, unknown> & { id: number | string }
type Where = Record<string, unknown>

/** The part of Payload's local API the script uses (payload itself fits). */
export type Store = {
  find(args: { collection: Table; where: Where; limit?: number; depth?: number; pagination?: boolean }): Promise<{ docs: Row[] }>
  count(args: { collection: Table | 'images'; where?: Where }): Promise<{ totalDocs: number }>
  delete(args: { collection: Table; id: number | string }): Promise<unknown>
}

export type Counts = Record<Table, number>
export type Removal = { watches: (number | string)[]; brands: (number | string)[]; users: (number | string)[] }

export function parseOptions(args: readonly string[]): { apply: boolean } {
  if (args.length === 0) return { apply: false }
  if (args.length === 1 && args[0] === '--apply') return { apply: true }
  throw new Error(`refused: only --apply may be given (got ${JSON.stringify(args)}); the rows are fixed in the script`)
}

const refuse = (why: string): never => {
  throw new Error(`refused, nothing removed: ${why}`)
}

async function counts(store: Store): Promise<Counts> {
  const total = async (collection: Table) => (await store.count({ collection })).totalDocs
  return { watches: await total('watches'), brands: await total('brands'), users: await total('users') }
}

const show = (c: Counts) => `watches ${c.watches}, brands ${c.brands}, users ${c.users}`

/** The rows to remove, each checked again against the hard-coded values. */
async function findTestRows(store: Store): Promise<{ watches: Row[]; brands: Row[]; users: Row[] }> {
  const byHandle = { handle: { equals: ROLE_CHECK_HANDLE } }
  const watches = (await store.find({ collection: 'watches', where: byHandle, depth: 0, pagination: false })).docs
  const brands = (await store.find({ collection: 'brands', where: byHandle, depth: 0, pagination: false })).docs
  const users = (
    await store.find({ collection: 'users', where: { email: { in: [...ROLE_CHECK_EMAILS] } }, depth: 0, pagination: false })
  ).docs

  for (const row of [...watches, ...brands])
    if (row.handle !== ROLE_CHECK_HANDLE) refuse(`the database returned a row with handle ${JSON.stringify(row.handle)}`)
  for (const user of users) {
    if (!(ROLE_CHECK_EMAILS as readonly unknown[]).includes(user.email))
      refuse(`the database returned a user with another address (id ${user.id})`)
    if (user.role === 'owner') refuse(`${String(user.email)} is an owner account`)
  }
  for (const brand of brands) {
    const others = await store.count({
      collection: 'watches',
      where: { and: [{ brand: { equals: brand.id } }, { handle: { not_equals: ROLE_CHECK_HANDLE } }] },
    })
    if (others.totalDocs > 0) refuse(`the test brand ${brand.id} has ${others.totalDocs} other watch(es)`)
  }
  // A photo is never deleted (A-1.7 keeps every photo record), and removing the watch or brand it points at would
  // leave it pointing at nothing. The role check makes no photo; if one exists, a person decides what to do first.
  for (const [field, rows] of [['watch', watches], ['brand', brands]] as const) {
    for (const row of rows) {
      const photos = await store.count({ collection: 'images', where: { [field]: { equals: row.id } } })
      if (photos.totalDocs > 0) refuse(`${photos.totalDocs} photo(s) point at the test ${field} ${row.id}`)
    }
  }
  return { watches, brands, users }
}

export async function removeRoleCheckData(
  store: Store,
  { apply }: { apply: boolean },
  log: (line: string) => void = console.log,
): Promise<{ before: Counts; after: Counts; removed: Removal }> {
  const before = await counts(store)
  log(`before: ${show(before)}`)
  const rows = await findTestRows(store)
  const removed: Removal = {
    watches: rows.watches.map((r) => r.id),
    brands: rows.brands.map((r) => r.id),
    users: rows.users.map((r) => r.id),
  }
  const total = removed.watches.length + removed.brands.length + removed.users.length
  if (total === 0) {
    log('nothing to remove')
    return { before, after: before, removed }
  }
  for (const row of rows.watches) log(`watch ${row.id} (${String(row.handle)})`)
  for (const row of rows.brands) log(`brand ${row.id} (${String(row.handle)})`)
  for (const row of rows.users) log(`user ${row.id} (${String(row.email)}, ${String(row.role)})`)

  if (!apply) {
    log(`dry run: would remove ${total} row(s); run again with --apply to remove them`)
    return { before, after: before, removed }
  }

  // Watches first: a brand is removed only after the watch that uses it.
  for (const id of removed.watches) await store.delete({ collection: 'watches', id })
  for (const id of removed.brands) await store.delete({ collection: 'brands', id })
  for (const id of removed.users) await store.delete({ collection: 'users', id })

  const after = await counts(store)
  log(`after: ${show(after)}`)
  for (const table of ['watches', 'brands', 'users'] as const) {
    if (before[table] - after[table] !== removed[table].length)
      throw new Error(`the counts do not match: ${table} went from ${before[table]} to ${after[table]}, expected ${removed[table].length} fewer`)
  }
  log(`removed ${total} row(s)`)
  return { before, after, removed }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2))
  await import('dotenv/config')
  const { getPayload } = await import('payload')
  const { default: config } = await import('../src/payload.config')
  const payload = await getPayload({ config })
  try {
    await removeRoleCheckData(payload as unknown as Store, options)
  } finally {
    await payload.destroy()
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/remove-role-check-data.ts')
if (runDirectly) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    },
  )
}
