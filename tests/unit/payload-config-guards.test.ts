import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// src/payload.config.ts holds three lines that keep a database from being erased or created by accident. This test
// reads the file as plain text only: it never loads the config, never reads .env and never opens a connection.
const config = readFileSync('src/payload.config.ts', 'utf8')

const GUARDS = {
  // The check that refuses a reset unless the tests have proven the database is the disposable one. It must run
  // before the config is built, so before buildConfig( appears, as a statement of its own at the start of a line
  // (not indented: inside a function or behind an if it might never run).
  assertResetAllowed: /^assertResetAllowed\(\s*process\.env\s*,\s*process\.argv\s*\)/m,
  // A misspelled database name stops the app instead of creating an empty database.
  disableCreateDatabase: /^\s*disableCreateDatabase:\s*true\s*,?\s*$/m,
  // Automatic table creation only when the integration tests ask for it.
  push: /^\s*push:\s*process\.env\.ZI_DB_PUSH\s*===\s*'true'\s*,?\s*$/m,
} as const

type Guard = keyof typeof GUARDS

/** Lists the guard lines that are missing (or commented out, or moved below buildConfig for the reset check). */
function missingGuards(source: string): Guard[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const missing = (Object.keys(GUARDS) as Guard[]).filter((g) => !GUARDS[g].test(code))
  // The real check, not a look-alike of the same name.
  if (!/^import \{ assertResetAllowed \} from '\.\/lib\/test-database'$/m.test(code)) missing.unshift('assertResetAllowed')
  const reset = code.search(GUARDS.assertResetAllowed)
  if (reset !== -1 && reset > code.indexOf('buildConfig(')) missing.unshift('assertResetAllowed')
  return [...new Set(missing)]
}

describe('the database guard lines in src/payload.config.ts', () => {
  it('are all present in the real file', () => {
    expect(missingGuards(config)).toEqual([])
  })

  const remove = (pattern: RegExp) => config.replace(pattern, '')
  it.each([
    ['assertResetAllowed', GUARDS.assertResetAllowed],
    ['disableCreateDatabase', GUARDS.disableCreateDatabase],
    ['push', GUARDS.push],
  ] as const)('a copy without the %s line lists exactly that guard', (guard, pattern) => {
    const copy = remove(pattern)
    expect(copy).not.toBe(config)
    expect(missingGuards(copy)).toEqual([guard])
  })

  it('a copy with the push line commented out lists it', () => {
    expect(missingGuards(config.replace(GUARDS.push, (line) => `// ${line.trim()}`))).toEqual(['push'])
  })

  it('a copy where push is always on lists it', () => {
    expect(missingGuards(config.replace(GUARDS.push, '    push: true,'))).toEqual(['push'])
  })

  // Ways to switch the reset check off that keep its text in the file (found by the independent check, 13 Dec 2026).
  const call = GUARDS.assertResetAllowed
  it('a copy with the reset check inside a /* */ comment lists it', () => {
    expect(missingGuards(config.replace(call, (line) => `/*\n${line}\n*/`))).toEqual(['assertResetAllowed'])
  })
  it('a copy with the reset check inside a function nobody calls lists it', () => {
    expect(missingGuards(config.replace(call, (line) => `const later = () => {\n  ${line.trim()}\n}`))).toEqual([
      'assertResetAllowed',
    ])
  })
  it('a copy with the reset check behind an if lists it', () => {
    expect(missingGuards(config.replace(call, (line) => `if (process.env.SKIP)\n  ${line.trim()}`))).toEqual([
      'assertResetAllowed',
    ])
  })
  it('a copy that takes assertResetAllowed from anywhere but ./lib/test-database lists it', () => {
    const copy = config.replace("from './lib/test-database'", "from './lib/no-op'")
    expect(copy).not.toBe(config)
    expect(missingGuards(copy)).toEqual(['assertResetAllowed'])
  })
})
