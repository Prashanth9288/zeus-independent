import config from '@payload-config'
import { getPayload } from 'payload'
import { expect, it } from 'vitest'

type Rows = { rows: Record<string, string>[] }
type Client = { query(sql: string, values?: unknown[]): Promise<Rows>; release(): void }
type Pool = { query(sql: string): Promise<Rows>; connect(): Promise<Client> }

const payload = await getPayload({ config })
const pool = (payload.db as unknown as { pool: Pool }).pool
const ask = async (sql: string) => (await pool.query(sql)).rows[0]

it('runs in the designated test database', async () => {
  expect((await ask('select current_database() as db')).db).toBe(process.env.ZI_TEST_DB_NAME)
})
it('starts from an empty database every run, and keeps the marker', async () => {
  // Created here and left behind: if the next run finds it, the database was not erased. It is a
  // function because rebuilding the tables would drop a leftover table even without the erase.
  expect((await ask("select to_regprocedure('public.left_by_last_run()')::text as f")).f).toBeNull()
  await pool.query("create function public.left_by_last_run() returns int language sql as 'select 1'")
  expect((await ask('select count(*)::text as n from public.users')).n).toBe('0')
  expect((await ask('select count(*)::text as n from zi_guard.test_database')).n).toBe('1')
})
it('keeps a date on the day it was typed', async () => {
  const sql = "select to_char('2026-12-02'::timestamptz at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as d"
  expect((await ask(sql)).d).toBe('2026-12-02 00:00')
})
it('can store every character in the catalogue', async () => {
  expect((await ask('show server_encoding')).server_encoding).toBe('UTF8')
})
it('reads back titles and dates exactly as written', async () => {
  // None of Ō, ₹ or 時 can be stored by a WIN1252 server.
  const title = 'Ōtsuka Lōtec · Grönefeld “Remontoire” — ₹ 時計'
  const client = await pool.connect()
  try {
    await client.query('create temporary table round_trip (title text, day date, moment timestamptz)')
    await client.query('insert into round_trip values ($1, $2, $3)', [title, '2026-12-02', '2026-12-02'])
    const { rows } = await client.query(
      "select title, day::text as day, to_char(moment at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as moment from round_trip",
    )
    expect(rows[0]).toEqual({ title, day: '2026-12-02', moment: '2026-12-02 00:00' })
  } finally {
    client.release()
  }
})
