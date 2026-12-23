import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { assertNoLink, parseOptions, reportPath } from '../../scripts/propose-model-groups'
import { OWNER_PRESENT_SWITCH } from '@/lib/source-database'

// B-2.13: the proposal script takes no --apply and writes its report only inside the git-ignored data/reports/.
const root = path.resolve('/zi-root')
const now = new Date('2026-12-22T10:00:00.000Z')

describe('parseOptions', () => {
  it('has no --apply, and refuses anything it does not know', () => {
    expect(() => parseOptions(['--apply'])).toThrow(/argument 1 \(--apply\) is unknown.*there is no --apply/)
    expect(() => parseOptions(['--write'])).toThrow(/argument 1 is unknown/)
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

describe('the report folder', () => {
  it('refuses a : in the report name (a hidden Windows data stream)', () => {
    expect(() => reportPath('data/reports/evil:x.md', root, now)).toThrow(/directly inside data\/reports/)
  })

  it('names an unknown argument by its position only, never by its text', () => {
    const pasted = 'postgres://zi_app@db.example.com/zi_dev'
    expect(() => parseOptions(['--out', 'data/reports/x.md', pasted])).toThrow(/argument 3 is unknown/)
    try {
      parseOptions([pasted])
    } catch (error) {
      expect((error as Error).message).not.toContain('db.example.com')
    }
  })

  it('refuses data/reports when it is a link to another folder', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'zi-report-link-'))
    try {
      const target = path.join(base, 'elsewhere')
      mkdirSync(target)
      mkdirSync(path.join(base, 'root', 'data'), { recursive: true })
      symlinkSync(target, path.join(base, 'root', 'data', 'reports'), 'junction')
      expect(() => assertNoLink(path.join(base, 'root'))).toThrow(/data\/reports is a link/)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('accepts real folders', () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'zi-report-plain-'))
    try {
      mkdirSync(path.join(base, 'data', 'reports'), { recursive: true })
      expect(() => assertNoLink(base)).not.toThrow()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
