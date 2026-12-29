/**
 * B-1.15: a listing of every field except updatedAt of every brand, watch and photo, for the repeat-import proof
 * (ops/checks/repeat-import.md): one before the second import, one after it, and the two must be the same.
 *
 *   pnpm tsx scripts/list-records.ts --out data/listings/before
 *   pnpm tsx scripts/list-records.ts --compare data/listings/before data/listings/after
 *
 * It reads whole rows, with the rows of their lists, so a column added later is in it without a change here. Reading
 * works as in scripts/extract-loaded-rows.ts: one READ ONLY transaction, a database on this computer only unless the
 * owner-only switch is typed (AP-6), and files only in data/, which git ignores. --compare opens no database; it names
 * the records and fields that differ, never a value, and ends with exit code 1 when anything differs.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { OWNER_PRESENT_SWITCH } from '../src/lib/source-database'
import { readDatabase, runMain, writeRows, type SqlClient } from './extract-loaded-rows'

type Row = Record<string, unknown>
export type Listing = Record<string, Row[]>
export type Options = { out: string | null; compare: [string, string] | null }

const LISTINGS = 'data/listings'
const TABLES = ['brands', 'watches', 'images'] as const
const MAX_LINES = 50

/** Every row of the three tables, each with the rows of its own lists (hasMany fields and arrays) in their order. */
export async function readListing(client: SqlClient): Promise<Listing> {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const listing: Listing = {}
    for (const table of TABLES) {
      // Payload keeps a list in a table named after its own, tied to it by parent_id or _parent_id.
      const { rows: lists } = await client.query(
        `SELECT child.relname AS name, a.attname AS parent,
                (SELECT o.attname FROM pg_attribute o WHERE o.attrelid = child.oid AND o.attname IN ('order', '_order') AND NOT o.attisdropped) AS position
         FROM pg_constraint k JOIN pg_class child ON child.oid = k.conrelid
         JOIN pg_attribute a ON a.attrelid = child.oid AND a.attnum = k.conkey[1]
         WHERE k.contype = 'f' AND k.confrelid = '${table}'::regclass AND a.attname IN ('parent_id', '_parent_id')
           AND starts_with(child.relname, '${table}_') ORDER BY child.relname`,
      )
      const columns = lists.map(({ name, parent, position }) => {
        const order = position ? `c."${position}", c.id` : 'c.id'
        // A list row gets a new id whenever its record is saved, so the id says nothing about the value.
        return `, COALESCE((SELECT json_agg(to_jsonb(c) - 'id' ORDER BY ${order}) FROM "${name}" c WHERE c."${parent}" = t.id), '[]'::json) AS "${name}"`
      })
      const { rows } = await client.query(`SELECT to_jsonb(t) - 'updated_at' AS fields${columns.join('')} FROM ${table} t ORDER BY t.id`)
      listing[`${table}.jsonl`] = rows.map(({ fields, ...rest }) => ({ ...(fields as Row), ...rest }))
    }
    return listing
  } finally {
    await client.query('ROLLBACK').catch(() => {})
  }
}

export function readFolder(folder: string): Listing {
  return Object.fromEntries(
    TABLES.map((table) => {
      const file = `${table}.jsonl`
      try {
        const lines = readFileSync(path.join(folder, file), 'utf8').split('\n').filter(Boolean)
        return [file, lines.map((line) => JSON.parse(line) as Row)]
      } catch {
        throw new Error(`refused: ${file} cannot be read in ${path.basename(folder)}`)
      }
    }),
  )
}

/** One line for each record that differs: which one, and which of its fields. */
export function compareListings(before: Listing, after: Listing): string[] {
  return TABLES.flatMap((table) => {
    const [first, second] = [before, after].map((listing) => new Map(listing[`${table}.jsonl`]!.map((row) => [row.id, row])))
    return [...new Set([...first!.keys(), ...second!.keys()])].flatMap((id) => {
      const [a, b] = [first!.get(id), second!.get(id)]
      const handle = (a ?? b)!.handle
      const name = `${table} ${id}${handle ? ` (${handle})` : ''}`
      if (!a || !b) return [`${name}: only in the ${a ? 'first' : 'second'}`]
      const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !isDeepStrictEqual(a[key], b[key])).sort()
      return fields.length > 0 ? [`${name}: ${fields.join(', ')} differ`] : []
    })
  })
}

export function parseOptions(args: readonly string[]): Options {
  const rest = args.filter((arg) => arg !== OWNER_PRESENT_SWITCH)
  const values = rest.slice(1)
  const named = values.every((value) => value !== '' && !value.startsWith('--'))
  if (rest.length === 0) return { out: null, compare: null }
  if (rest[0] === '--out' && values.length === 1 && named) return { out: values[0]!, compare: null }
  if (rest[0] === '--compare' && values.length === 2 && named) return { out: null, compare: [values[0]!, values[1]!] }
  throw new Error(`refused: use --out <folder inside ${LISTINGS}/>, or --compare <folder> <folder>`)
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const { out, compare } = parseOptions(args)
  if (compare) {
    const [before, after] = [readFolder(compare[0]), readFolder(compare[1])]
    const lines = compareListings(before, after)
    const size = TABLES.map((table) => `${after[`${table}.jsonl`]!.length} ${table}`).join(', ')
    console.log(lines.length === 0 ? `Identical: ${size}.` : `${lines.length} records differ:`)
    for (const line of lines.slice(0, MAX_LINES)) console.log(`  ${line}`)
    if (lines.length > MAX_LINES) console.log(`  and ${lines.length - MAX_LINES} more`)
    if (lines.length > 0) process.exitCode = 1
    return
  }
  const { rows: listing, folder } = await readDatabase(args, out, readListing, LISTINGS)
  writeRows(folder, listing)
  console.log(`Listed ${TABLES.map((table) => `${listing[`${table}.jsonl`]!.length} ${table}`).join(', ')} in ${path.relative(process.cwd(), folder)}. Nothing was written to the database.`)
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/list-records.ts')) runMain(main)
