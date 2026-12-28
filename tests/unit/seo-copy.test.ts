// B-2.11 (PUB-12): the brands' own search title and description, kept in ops/seo-copy/ and applied to the brands by
// scripts/load-seo-copy.ts (a dry run unless --apply). Done when: every live brand has a unique title and description
// inside the length limits, and a test proves no two are equal. The words are ours: a line that repeats eight words in
// a row from the brand's stored text, or names a price or a currency, is refused. Everything here is made up.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { withSiteName } from '@/lib/seo/copy'

import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  HEADER,
  TITLE_MAX,
  TITLE_MIN,
  type SeoBrand,
  type SeoStore,
  loadSeoCopy,
  parseCsv,
  parseLoadOptions,
  parseSeoCopy,
  reportLines,
} from '../../scripts/load-seo-copy'

const TITLE = 'Sample Atelier: hand-finished independent watches'.slice(0, 41)
const DESCRIPTION =
  'Explore Sample Atelier, a made-up independent watchmaker used only in tests, with every reference, its key facts and a WhatsApp enquiry.'
const line = (handle: string, title: string, description: string, approved = '') =>
  [handle, title, description, approved].map((v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')
const file = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'

function brand(over: Partial<SeoBrand> = {}): SeoBrand {
  return { id: 1, handle: 'sample-atelier', name: 'Sample Atelier', status: 'draft', seoTitle: null, seoDescription: null, story: null, whyCollectible: null, productionNote: null, ...over }
}
function fakeStore(brands: SeoBrand[]): SeoStore & { updates: { id: number | string; data: Record<string, string> }[] } {
  const updates: { id: number | string; data: Record<string, string> }[] = []
  return { updates, listBrands: async () => brands, update: async (id, data) => void updates.push({ id, data }) }
}

describe('the limits', () => {
  it("fit Person A's page title: our words plus the site name never get cut", () => {
    const longest = 'x'.repeat(TITLE_MAX)
    expect(withSiteName(longest)).toBe(`${longest} | Zeus Independent`)
    expect(withSiteName(`${longest}y`)).not.toContain(`${longest}y`)
    expect(TITLE_MIN).toBeLessThan(TITLE_MAX)
    expect([DESCRIPTION_MIN, DESCRIPTION_MAX]).toEqual([70, 155])
  })
})

describe('reading the file', () => {
  it('reads quoted fields with commas, doubled quotes and Windows line ends', () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\nd,e,f\r\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['d', 'e', 'f'],
    ])
  })

  it('refuses a wrong header or a line with the wrong number of fields', () => {
    expect(parseSeoCopy('handle,title\nx,y\n').problems[0]).toMatch(/header/)
    expect(parseSeoCopy(file('sample-atelier,only two')).problems[0]).toMatch(/line 2: 4 fields/)
    expect(parseSeoCopy(file(line('sample-atelier', TITLE, DESCRIPTION)) + '"open quote\n').problems.join(' ')).toMatch(/quote/)
  })

  it('accepts a good line, tidying the white space', () => {
    const parsed = parseSeoCopy(file(line('sample-atelier', `  ${TITLE} `, DESCRIPTION.replace(' ', '   '), 'yes')))
    expect(parsed.problems).toEqual([])
    expect(parsed.rows).toEqual([{ line: 2, handle: 'sample-atelier', seoTitle: TITLE, seoDescription: DESCRIPTION, ownerApproved: true }])
  })

  it('checks the handle, the lengths and the approval word', () => {
    const problems = parseSeoCopy(
      file(
        line('Sample Atelier', TITLE, DESCRIPTION),
        line('short-title', 'Too short', DESCRIPTION),
        line('long-title', 'y'.repeat(TITLE_MAX + 1), DESCRIPTION),
        line('short-text', TITLE.replace('Sample', 'Other'), 'Far too short to say anything.'),
        line('long-text', TITLE.replace('Sample', 'Third'), `${DESCRIPTION} ${'z'.repeat(40)}`),
        line('odd-approval', TITLE.replace('Sample', 'Fourth'), DESCRIPTION.replace('Explore', 'See'), 'maybe'),
      ),
    ).problems.join('\n')
    expect(problems).toMatch(/line 2: .*handle/)
    expect(problems).toMatch(/line 3: .*title.*at least/)
    expect(problems).toMatch(/line 4: .*title.*at most/)
    expect(problems).toMatch(/line 5: .*description.*at least/)
    expect(problems).toMatch(/line 6: .*description.*at most/)
    expect(problems).toMatch(/line 7: .*owner_approved/)
  })

  it('proves no two titles and no two descriptions are equal, whatever the case or spacing', () => {
    const problems = parseSeoCopy(
      file(
        line('first-brand', TITLE, DESCRIPTION),
        line('second-brand', TITLE.toUpperCase(), DESCRIPTION.replace('Explore', 'Browse')),
        line('third-brand', `${TITLE}!`, ` ${DESCRIPTION}  `),
        line('first-brand', `${TITLE}?`, DESCRIPTION.replace('Explore', 'Find')),
      ),
    ).problems.join('\n')
    expect(problems).toMatch(/line 3: the title is the same as line 2/)
    expect(problems).toMatch(/line 4: the description is the same as line 2/)
    expect(problems).toMatch(/line 5: .*first-brand.*twice/)
  })

  it("takes the project's real handles, with _ or a dash at the end (src/domain/rules/handle.ts)", () => {
    const parsed = parseSeoCopy(file(line('h_moser', TITLE, DESCRIPTION), line('trailing-', TITLE.replace('Sample', 'Other'), DESCRIPTION.replace('Explore', 'Meet'))))
    expect(parsed.problems).toEqual([])
    expect(parseSeoCopy(file(line('-starts-with-dash', TITLE, DESCRIPTION))).problems.join(' ')).toMatch(/handle/)
  })

  it('reads a file saved with a byte-order mark and old Mac line ends, keeping the line numbers right', () => {
    const text = '\uFEFF' + [HEADER, line('sample-atelier', TITLE, `${DESCRIPTION.slice(0, 60)}\r${DESCRIPTION.slice(60)}`), line('BAD', TITLE.replace('Sample', 'Other'), DESCRIPTION.replace('Explore', 'Meet'))].join('\r') + '\r'
    const problems = parseSeoCopy(text).problems
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^line 4: .*handle/)
  })

  it('refuses invisible and control characters, which would slip past the duplicate check', () => {
    for (const odd of ['\u200B', '\u202E', '\u0007']) {
      const problems = parseSeoCopy(file(line('sample-atelier', `Sample${odd} Atelier watches`, DESCRIPTION))).problems
      expect(problems.join(' '), JSON.stringify(odd)).toMatch(/line 2: .*invisible or control character/)
    }
  })

  it('refuses a price or a currency in the words (prices stay blank)', () => {
    for (const words of [
      'From $12,000', 'about 9 lakh INR', 'priced in USD', 'Best price', 'Rs. 50,000', '€ 40,000',
      'Rs1500 only', 'INR50000 only', 'MRP on request', '＄ 900', '₩ 900', 'a fair cost', 'from 2,50,000', 'paid in AUD',
      'about 40% under retail', 'a big discount', 'below retail',
    ]) {
      const problems = parseSeoCopy(file(line('sample-atelier', TITLE, `${DESCRIPTION.slice(0, 100)} ${words}.`))).problems
      expect(problems.join(' '), words).toMatch(/price or a currency/)
    }
  })
})

describe('applying it', () => {
  const rows = () => parseSeoCopy(file(line('sample-atelier', TITLE, DESCRIPTION))).rows

  it('a dry run writes nothing and says what it would set', async () => {
    const store = fakeStore([brand()])
    const report = await loadSeoCopy(store, rows(), { apply: false })
    expect(store.updates).toEqual([])
    expect(report.set.map((e) => e.handle)).toEqual(['sample-atelier'])
    expect(reportLines(report).join('\n')).toMatch(/^Dry run: nothing was written/)
  })

  it('--apply writes only the two search fields, to drafts and archived brands alike', async () => {
    const store = fakeStore([brand(), brand({ id: 2, handle: 'other-house', status: 'archived' })])
    const both = parseSeoCopy(
      file(line('sample-atelier', TITLE, DESCRIPTION), line('other-house', 'Other House: independent watches', DESCRIPTION.replace('Sample Atelier', 'Other House'))),
    ).rows
    const report = await loadSeoCopy(store, both, { apply: true })
    expect(store.updates).toEqual([
      { id: 1, data: { seoTitle: TITLE, seoDescription: DESCRIPTION } },
      { id: 2, data: { seoTitle: 'Other House: independent watches', seoDescription: DESCRIPTION.replace('Sample Atelier', 'Other House') } },
    ])
    expect(reportLines(report)[0]).toBe('Applied.')
  })

  it('leaves a brand that already has these words alone', async () => {
    const store = fakeStore([brand({ seoTitle: TITLE, seoDescription: DESCRIPTION })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(store.updates).toEqual([])
    expect(report.unchanged).toEqual(['sample-atelier'])
  })

  it('never writes unapproved words to an active brand (the owner reviews them first)', async () => {
    const store = fakeStore([brand({ status: 'active' })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(store.updates).toEqual([])
    expect(report.refused[0]).toMatchObject({ handle: 'sample-atelier', reason: expect.stringMatching(/active.*owner_approved/) })
    const approved = parseSeoCopy(file(line('sample-atelier', TITLE, DESCRIPTION, 'yes'))).rows
    await loadSeoCopy(store, approved, { apply: true })
    expect(store.updates).toHaveLength(1)
  })

  it("refuses words that repeat eight words in a row from the brand's stored text", async () => {
    const story = 'Founded long ago, the house makes every reference, its key facts and a WhatsApp enquiry by hand in a small workshop.'
    const store = fakeStore([brand({ story })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(store.updates).toEqual([])
    expect(report.refused[0].reason).toMatch(/eight words in a row.*story/)
  })

  it('refuses words another brand in the database already has (no two brands share a title or a description)', async () => {
    const store = fakeStore([brand(), brand({ id: 7, handle: 'older-house', seoTitle: TITLE.toUpperCase(), seoDescription: 'Older words that stay as they are, long enough to pass the length check here.' })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(store.updates).toEqual([])
    expect(report.refused[0]).toMatchObject({ handle: 'sample-atelier', reason: expect.stringMatching(/title is the same as older-house/) })
    const other = fakeStore([brand(), brand({ id: 8, handle: 'older-house', seoTitle: 'Older House: something else', seoDescription: `  ${DESCRIPTION} ` })])
    expect((await loadSeoCopy(other, rows(), { apply: true })).refused[0].reason).toMatch(/description is the same as older-house/)
  })

  it('counts a refused brand with the words it keeps, so no two brands end up sharing a title', async () => {
    const store = fakeStore([
      brand({ id: 1, handle: 'kept-house', status: 'active', seoTitle: TITLE, seoDescription: 'Older words that stay as they are, long enough to pass the length check here.' }),
      brand({ id: 2, handle: 'sample-atelier' }),
    ])
    const both = parseSeoCopy(
      file(line('kept-house', 'Kept House: new words not approved', DESCRIPTION.replace('Explore', 'Meet')), line('sample-atelier', TITLE.toLowerCase(), DESCRIPTION)),
    ).rows
    const report = await loadSeoCopy(store, both, { apply: false })
    expect(report.refused.map((e) => e.handle)).toEqual(['kept-house', 'sample-atelier'])
    expect(report.refused[1].reason).toMatch(/title is the same as kept-house/)
  })

  it('writes nothing at all when any line is refused or names an unknown handle (never half-loaded)', async () => {
    const store = fakeStore([brand(), brand({ id: 2, handle: 'other-house', status: 'active' })])
    const both = parseSeoCopy(
      file(line('sample-atelier', TITLE, DESCRIPTION), line('other-house', 'Other House: independent watches', DESCRIPTION.replace('Sample Atelier', 'Other House'))),
    ).rows
    const report = await loadSeoCopy(store, both, { apply: true })
    expect(store.updates).toEqual([])
    expect(report.applied).toBe(false)
    expect(reportLines(report)[0]).toMatch(/^Nothing was written: 1 line refused/)
    const unknown = await loadSeoCopy(fakeStore([brand()]), parseSeoCopy(file(line('sample-atelier', TITLE, DESCRIPTION), line('no-such-brand', 'No Such Brand: watches', DESCRIPTION.replace('Explore', 'Meet')))).rows, { apply: true })
    expect(unknown.set).toEqual([])
  })

  it('saves every line in one transaction: a failed save undoes the others', async () => {
    const events: string[] = []
    const store: SeoStore = {
      listBrands: async () => [brand(), brand({ id: 2, handle: 'other-house' })],
      update: async (id) => {
        events.push(`update ${id}`)
        if (id === 2) throw new Error('the database said no')
      },
      transaction: async (work) => {
        events.push('begin')
        try {
          const result = await work()
          events.push('commit')
          return result
        } catch (error) {
          events.push('rollback')
          throw error
        }
      },
    }
    const both = parseSeoCopy(
      file(line('sample-atelier', TITLE, DESCRIPTION), line('other-house', 'Other House: independent watches', DESCRIPTION.replace('Sample Atelier', 'Other House'))),
    ).rows
    const report = await loadSeoCopy(store, both, { apply: true })
    expect(events).toEqual(['begin', 'update 1', 'update 2', 'rollback'])
    expect(report.applied).toBe(false)
    expect(report.set).toEqual([])
    expect(report.failed).toEqual([{ handle: 'other-house', reason: 'the database said no' }])
    expect(reportLines(report)[0]).toMatch(/^Nothing was written: a save failed/)
  })

  it('catches a copied run whatever the apostrophe, and lets a seven-word overlap pass', async () => {
    const curly = 'Explore the maker\u2019s own long story of every reference here.'
    const store = fakeStore([brand({ story: curly })])
    const ours = parseSeoCopy(file(line('sample-atelier', TITLE, `Read the maker's own long story of every reference, its facts and a WhatsApp enquiry today.`))).rows
    expect((await loadSeoCopy(store, ours, { apply: false })).refused[0]?.reason).toMatch(/eight words in a row.*story/)
    const seven = fakeStore([brand({ story: 'Long ago the house made with every reference its key facts here by hand.' })])
    const sevenRows = parseSeoCopy(file(line('sample-atelier', TITLE, `${DESCRIPTION.replace('every reference, its key facts and', 'every reference its key facts here, and')}`))).rows
    expect((await loadSeoCopy(seven, sevenRows, { apply: false })).set.map((e) => e.handle)).toEqual(['sample-atelier'])
  })

  it('reports an active brand that already has these words as unchanged, approved or not', async () => {
    const store = fakeStore([brand({ status: 'active', seoTitle: TITLE, seoDescription: DESCRIPTION })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(report.unchanged).toEqual(['sample-atelier'])
    expect(report.refused).toEqual([])
  })

  it('names the handles it does not know and the brands that have no line yet', async () => {
    const store = fakeStore([brand({ handle: 'no-line-yet', id: 5 })])
    const report = await loadSeoCopy(store, rows(), { apply: true })
    expect(store.updates).toEqual([])
    expect(report.unknown).toEqual(['sample-atelier'])
    expect(report.missing).toEqual(['no-line-yet'])
    const text = reportLines(report).join('\n')
    expect(text).toMatch(/Handles not in the database: 1\n  sample-atelier/)
    expect(text).toMatch(/Brands without a line: 1\n  no-line-yet/)
  })
})

describe('the command line', () => {
  it('needs --file, takes --apply, and refuses anything else', () => {
    expect(parseLoadOptions(['--file', 'a.csv'])).toEqual({ file: 'a.csv', apply: false })
    expect(parseLoadOptions(['--file', 'a.csv', '--apply'])).toEqual({ file: 'a.csv', apply: true })
    expect(() => parseLoadOptions([])).toThrow(/--file/)
    expect(() => parseLoadOptions(['--file', 'a.csv', '--force'])).toThrow(/unknown argument/)
  })
})

describe('the files in ops/seo-copy', () => {
  const folder = join(process.cwd(), 'ops', 'seo-copy')
  const csvs = readdirSync(folder).filter((name) => name.endsWith('.csv'))

  it('has the made-up example and its format notes', () => {
    expect(csvs).toContain('brand-seo.example.csv')
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toContain(HEADER)
  })

  it('every copy file in the folder is clean: limits kept, no two titles or descriptions equal', () => {
    for (const name of csvs) {
      const parsed = parseSeoCopy(readFileSync(join(folder, name), 'utf8'))
      expect(parsed.problems, name).toEqual([])
      expect(parsed.rows.length, name).toBeGreaterThan(0)
      const titles = parsed.rows.map((r) => r.seoTitle.toLowerCase())
      const descriptions = parsed.rows.map((r) => r.seoDescription.toLowerCase())
      expect(new Set(titles).size, name).toBe(titles.length)
      expect(new Set(descriptions).size, name).toBe(descriptions.length)
    }
  })

  it('no title or description repeats across the real copy files either (the example aside)', () => {
    const real = csvs.filter((name) => name !== 'brand-seo.example.csv')
    const rowsOf = real.flatMap((name) => parseSeoCopy(readFileSync(join(folder, name), 'utf8')).rows)
    const titles = rowsOf.map((r) => r.seoTitle.toLowerCase())
    const descriptions = rowsOf.map((r) => r.seoDescription.toLowerCase())
    const handles = rowsOf.map((r) => r.handle)
    expect(new Set(titles).size).toBe(titles.length)
    expect(new Set(descriptions).size).toBe(descriptions.length)
    expect(new Set(handles).size).toBe(handles.length)
  })

  it('the example holds only the made-up brand, unapproved', () => {
    const parsed = parseSeoCopy(readFileSync(join(folder, 'brand-seo.example.csv'), 'utf8'))
    expect(parsed.rows.map((r) => [r.handle, r.ownerApproved])).toEqual([['sample-atelier', false]])
  })
})
