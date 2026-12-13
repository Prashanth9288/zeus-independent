import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// src/payload.config.ts holds three lines that keep a database from being erased or created by accident. This test
// reads the file as text only (parsed, never run): it never loads the config, never reads .env and never opens a
// connection.
const config = readFileSync('src/payload.config.ts', 'utf8')

/** The text of each guard line, used to find it and to make broken copies of the file. */
const LINES = {
  // The check that refuses a reset unless the tests have proven the database is the disposable one.
  assertResetAllowed: /^assertResetAllowed\(\s*process\.env\s*,\s*process\.argv\s*\)/m,
  // A misspelled database name stops the app instead of creating an empty database.
  disableCreateDatabase: /^\s*disableCreateDatabase:\s*true\s*,?\s*$/m,
  // Automatic table creation only when the integration tests ask for it.
  push: /^\s*push:\s*process\.env\.ZI_DB_PUSH\s*===\s*'true'\s*,?\s*$/m,
} as const

type Guard = keyof typeof LINES

const isProcess = (node: ts.Node, name: 'env' | 'argv') =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'process' &&
  node.name.text === name

/** True when the statement, anywhere inside it, calls buildConfig or is the export default. */
function buildsConfig(statement: ts.Statement): boolean {
  if (ts.isExportAssignment(statement)) return true
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'buildConfig') {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(statement)
  return found
}

/**
 * The reset check counts only as a top-level statement of its own, assertResetAllowed(process.env, process.argv),
 * placed before the config is built (inside a function or behind an if it might never run), and only when
 * assertResetAllowed is the real one imported from ./lib/test-database (not a look-alike of the same name).
 */
function resetGuardHolds(source: string): boolean {
  const file = ts.createSourceFile('payload.config.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const statements = [...file.statements]

  const imported = statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === './lib/test-database' &&
      !!s.importClause &&
      !s.importClause.isTypeOnly &&
      !!s.importClause.namedBindings &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some(
        (e) =>
          !e.isTypeOnly &&
          e.name.text === 'assertResetAllowed' &&
          (e.propertyName === undefined || e.propertyName.text === 'assertResetAllowed'),
      ),
  )

  const reset = statements.findIndex(
    (s) =>
      ts.isExpressionStatement(s) &&
      ts.isCallExpression(s.expression) &&
      ts.isIdentifier(s.expression.expression) &&
      s.expression.expression.text === 'assertResetAllowed' &&
      s.expression.arguments.length === 2 &&
      isProcess(s.expression.arguments[0], 'env') &&
      isProcess(s.expression.arguments[1], 'argv'),
  )
  const build = statements.findIndex(buildsConfig)

  return imported && reset !== -1 && build !== -1 && reset < build
}

/** Lists the guard lines that are missing (or commented out, or moved where they might not run). */
function missingGuards(source: string): Guard[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const missing: Guard[] = []
  if (!resetGuardHolds(source)) missing.push('assertResetAllowed')
  if (!LINES.disableCreateDatabase.test(code)) missing.push('disableCreateDatabase')
  if (!LINES.push.test(code)) missing.push('push')
  return missing
}

describe('the database guard lines in src/payload.config.ts', () => {
  it('are all present in the real file', () => {
    expect(missingGuards(config)).toEqual([])
  })

  const remove = (pattern: RegExp) => config.replace(pattern, '')
  it.each([
    ['assertResetAllowed', LINES.assertResetAllowed],
    ['disableCreateDatabase', LINES.disableCreateDatabase],
    ['push', LINES.push],
  ] as const)('a copy without the %s line lists exactly that guard', (guard, pattern) => {
    const copy = remove(pattern)
    expect(copy).not.toBe(config)
    expect(missingGuards(copy)).toEqual([guard])
  })

  it('a copy with the push line commented out lists it', () => {
    expect(missingGuards(config.replace(LINES.push, (line) => `// ${line.trim()}`))).toEqual(['push'])
  })

  it('a copy where push is always on lists it', () => {
    expect(missingGuards(config.replace(LINES.push, '    push: true,'))).toEqual(['push'])
  })

  // Ways to switch the reset check off that keep its text in the file (found by the independent check, 13 Dec 2026).
  const call = LINES.assertResetAllowed
  const withCall = (wrap: (line: string) => string) => {
    const copy = config.replace(call, (line) => wrap(line.trim()))
    expect(copy).not.toBe(config)
    return missingGuards(copy)
  }
  it('a copy with the reset check inside a /* */ comment lists it', () => {
    expect(withCall((line) => `/*\n${line}\n*/`)).toEqual(['assertResetAllowed'])
  })
  it('a copy with the reset check inside a function nobody calls lists it', () => {
    expect(withCall((line) => `const later = () => {\n  ${line}\n}`)).toEqual(['assertResetAllowed'])
  })
  it('a copy with the reset check behind an if lists it', () => {
    expect(withCall((line) => `if (process.env.SKIP)\n  ${line}`)).toEqual(['assertResetAllowed'])
  })
  it('a copy that takes assertResetAllowed from anywhere but ./lib/test-database lists it', () => {
    const copy = config.replace("from './lib/test-database'", "from './lib/no-op'")
    expect(copy).not.toBe(config)
    expect(missingGuards(copy)).toEqual(['assertResetAllowed'])
  })

  // The same tricks with the call left at the start of its line, so no indentation gives them away.
  it('a copy with the un-indented reset check inside an if { } block lists it', () => {
    expect(withCall((line) => `if (process.env.SKIP) {\n${line}\n}`)).toEqual(['assertResetAllowed'])
  })
  it('a copy with the un-indented reset check inside a function lists it', () => {
    expect(withCall((line) => `function later() {\n${line}\n}`)).toEqual(['assertResetAllowed'])
  })
  it('a copy with the un-indented reset check behind a brace-less if lists it', () => {
    expect(withCall((line) => `if (process.env.SKIP)\n${line}`)).toEqual(['assertResetAllowed'])
  })
  it('a copy with the reset check moved below the export default lists it', () => {
    const copy = config.replace(call, '') + '\nassertResetAllowed(process.env, process.argv)\n'
    expect(missingGuards(copy)).toEqual(['assertResetAllowed'])
  })
  it('a copy that imports something else under the name assertResetAllowed lists it', () => {
    const copy = config.replace('import { assertResetAllowed }', 'import { LIVE_TARGET_SQL as assertResetAllowed }')
    expect(copy).not.toBe(config)
    expect(missingGuards(copy)).toEqual(['assertResetAllowed'])
  })
})
