import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Documents audit of 2 January 2027 (B): five settings the code reads (ZI_SAVE_ALERTS, ZI_ALERT_SWEEP_MAX and the three
// ZI_ALERT_RETENTION names) were missing from .env.example, so the owner could not see them there. This test keeps
// that from happening again: every ZI_ name written anywhere in src/ is either a name in .env.example (names only, each
// person under their own heading) or in the short list below, with the reason it is not offered to the owner.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

// Names in src/ that are deliberately not in .env.example, each with its reason.
const NOT_OFFERED: Record<string, string> = {
  ZI_EVENTS: 'a TypeScript list of analytics event names (src/lib/analytics.ts), not a setting',
  ZI_DB_PUSH:
    'a schema-push switch only the test-database scripts may set; src/lib/test-database.ts refuses it everywhere else, so it is not offered to the owner',
}

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : []
  })
}

const namesIn = (text: string): string[] => [...new Set(text.match(/\bZI_[A-Z0-9_]+\b/g) ?? [])]

const used = new Map<string, string>() // name -> first file that writes it
for (const file of sourceFiles(join(ROOT, 'src'))) {
  for (const name of namesIn(readFileSync(file, 'utf8'))) if (!used.has(name)) used.set(name, file.slice(ROOT.length + 1).replace(/\\/g, '/'))
}
const listed = new Set([...readFileSync(join(ROOT, '.env.example'), 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]))

describe('.env.example names every ZI_ setting the code reads', () => {
  it('finds the settings the code is known to read, so the scan cannot pass by finding nothing', () => {
    for (const name of ['ZI_PAGE_GUARD', 'ZI_QUOTE_FORM', 'ZI_SAVE_ALERTS', 'ZI_ALERTS', 'ZI_TWO_FACTOR']) expect(used.has(name), name).toBe(true)
    expect(listed.has('PAYLOAD_SECRET')).toBe(true)
  })

  it('lists every name the code reads, except the ones written down above with their reason', () => {
    const missing = [...used.keys()].filter((name) => !listed.has(name) && !(name in NOT_OFFERED)).sort()
    expect(missing.map((name) => `${name} (first in ${used.get(name)})`)).toEqual([])
  })

  it('keeps the list of exceptions honest: each one is still written in src/ and is really not in .env.example', () => {
    for (const name of Object.keys(NOT_OFFERED)) {
      expect(used.has(name), `${name} is no longer in src/, remove it from the exceptions`).toBe(true)
      expect(listed.has(name), `${name} is in .env.example now, remove it from the exceptions`).toBe(false)
    }
  })

  it('holds names only: no value after an = sign', () => {
    const withValue = readFileSync(join(ROOT, '.env.example'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^[A-Z][A-Z0-9_]*=\S/.test(line))
    expect(withValue).toEqual([])
  })
})
