import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { compareListings, parseOptions, readFolder } from '../../scripts/list-records'

// B-1.15: two listings of every brand, watch and photo, taken before and after a repeat import, must be the same.
type Row = { id: number; watches_texts?: { path: string; text: string }[] } & Record<string, unknown>
const listing = (): Record<'brands.jsonl' | 'watches.jsonl' | 'images.jsonl', Row[]> => ({
  'brands.jsonl': [{ id: 1, handle: 'maison', name: 'Maison' }],
  'watches.jsonl': [
    { id: 1, handle: 'maison-one', title: 'One', hold_reasons: null, watches_texts: [{ path: 'holdReasons', text: 'a' }, { path: 'holdReasons', text: 'b' }] },
    { id: 2, handle: 'maison-two', title: 'Two', watches_texts: [] },
  ],
  'images.jsonl': [{ id: 7, url: 'https://cdn.shopify.com/s/files/1/1/files/a.jpg', permission: 'cleared' }],
})

describe('comparing two listings', () => {
  it('finds nothing between two equal ones, in whatever order the fields come', () => {
    const other = listing()
    other['brands.jsonl'] = [{ name: 'Maison', handle: 'maison', id: 1 }]
    expect(compareListings(listing(), other)).toEqual([])
  })

  it('names the record and each field that differs, and never the values', () => {
    const after = listing()
    after['watches.jsonl'][0] = { ...after['watches.jsonl'][0]!, title: 'Changed', hold_reasons: 'x' }
    expect(compareListings(listing(), after)).toEqual(['watches 1 (maison-one): hold_reasons, title differ'])
  })

  it('sees a list whose order or length changed', () => {
    const after = listing()
    after['watches.jsonl'][0]!.watches_texts!.reverse()
    after['watches.jsonl'][1]!.watches_texts!.push({ path: 'complications', text: 'c' })
    expect(compareListings(listing(), after)).toEqual(['watches 1 (maison-one): watches_texts differ', 'watches 2 (maison-two): watches_texts differ'])
  })

  it('sees a record that came or went, and a field that is only on one side', () => {
    const after = listing()
    after['watches.jsonl'].pop()
    after['images.jsonl'].push({ id: 8, url: 'https://cdn.shopify.com/s/files/1/1/files/b.jpg', permission: 'cleared' })
    after['brands.jsonl'][0] = { ...after['brands.jsonl'][0]!, tier: null }
    expect(compareListings(listing(), after)).toEqual(['brands 1 (maison): tier differ', 'watches 2 (maison-two): only in the first', 'images 8: only in the second'])
  })
})

describe('reading a listing back', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'zi-listing-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))
  const write = () => {
    for (const [file, rows] of Object.entries(listing())) writeFileSync(path.join(folder, file), rows.map((row) => `${JSON.stringify(row)}\n`).join(''))
  }

  it('gives the rows that were written, an empty table too', () => {
    write()
    writeFileSync(path.join(folder, 'images.jsonl'), '')
    expect(readFolder(folder)).toEqual({ ...listing(), 'images.jsonl': [] })
  })

  it('refuses a folder with a file missing, so half a listing never looks the same', () => {
    mkdirSync(path.join(folder, 'x'))
    expect(() => readFolder(path.join(folder, 'x'))).toThrow('refused: brands.jsonl cannot be read in x')
    write()
    rmSync(path.join(folder, 'watches.jsonl'))
    expect(() => readFolder(folder)).toThrow('refused: watches.jsonl cannot be read')
  })
})

describe('the command line', () => {
  it('takes one name, or two to compare', () => {
    expect(parseOptions(['--out', 'data/listings/before'])).toEqual({ out: 'data/listings/before', compare: null })
    expect(parseOptions([])).toEqual({ out: null, compare: null })
    expect(parseOptions(['--compare', 'a', 'b'])).toEqual({ out: null, compare: ['a', 'b'] })
    expect(parseOptions(['--real-database-owner-present'])).toEqual({ out: null, compare: null })
  })

  it.each([[['--compare', 'a']], [['--compare', 'a', 'b', 'c']], [['--compare', 'a', '--out']], [['--out']], [['--out', 'a', '--out', 'b']], [['postgres']]])(
    'refuses %j without repeating it',
    (args) => {
      expect(() => parseOptions(args)).toThrow(/^refused: (?!.*postgres)/)
    },
  )
})

it('the script itself never names a statement that writes', () => {
  expect(readFileSync('scripts/list-records.ts', 'utf8')).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/)
})
