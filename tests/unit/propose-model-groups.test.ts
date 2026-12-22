import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseOptions, reportPath } from '../../scripts/propose-model-groups'
import { OWNER_PRESENT_SWITCH } from '@/lib/source-database'

// B-2.13: the proposal script takes no --apply and writes its report only inside the git-ignored data/reports/.
const root = path.resolve('/zi-root')
const now = new Date('2026-12-22T10:00:00.000Z')

describe('parseOptions', () => {
  it('has no --apply, and refuses anything it does not know', () => {
    expect(() => parseOptions(['--apply'])).toThrow(/unknown argument "--apply".*there is no --apply/)
    expect(() => parseOptions(['--write'])).toThrow(/unknown argument/)
  })

  it('reads --out and the owner-only switch, each once', () => {
    expect(parseOptions([])).toEqual({ out: null, ownerPresent: false })
    expect(parseOptions(['--out', 'data/reports/x.md', OWNER_PRESENT_SWITCH])).toEqual({ out: 'data/reports/x.md', ownerPresent: true })
    expect(() => parseOptions(['--out'])).toThrow(/needs a file name/)
    expect(() => parseOptions(['--out', 'a.md', '--out', 'b.md'])).toThrow(/only once/)
  })
})

describe('reportPath', () => {
  it('names a dated report inside data/reports/ by default', () => {
    expect(reportPath(null, root, now)).toBe(path.join(root, 'data', 'reports', 'model-groups-2026-12-22T10-00-00-000Z.md'))
  })

  it('refuses a report outside data/reports/ or not ending in .md', () => {
    for (const out of ['report.md', 'data/reports/../x.md', 'data/reports/sub/x.md', path.resolve('/elsewhere/x.md'), 'data/reports/x.txt', 'src/x.md']) {
      expect(() => reportPath(out, root, now)).toThrow(/directly inside data\/reports/)
    }
  })
})
