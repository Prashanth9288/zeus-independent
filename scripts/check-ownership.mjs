#!/usr/bin/env node
/**
 * Ownership guard (package B-1.1). Fails a branch that touches the other person's files.
 *
 *   node scripts/check-ownership.mjs [phase branch]      (later: pnpm check:ownership [phase branch])
 *
 * 1. The changed files are `git diff --name-only --no-renames origin/<phase>...<head>`; the table is
 *    team/OWNERSHIP.md read with `git show origin/<phase>:team/OWNERSHIP.md`, never from the working folder.
 *    The phase branch is the first argument, else ZI_PHASE_BRANCH, else GITHUB_BASE_REF, else the
 *    highest-numbered origin/phase-* branch that is an ancestor of <head>.
 * 2. The owner of a path is its longest matching row (a file row beats a folder row).
 * 3. A path that no row covers fails every branch.
 * 4. An a/ branch may not touch B's paths and a b/ branch may not touch A's. The branch name is ZI_GUARD_BRANCH
 *    (set by .githooks/pre-push to the remote branch being pushed), else GITHUB_HEAD_REF (the GitHub checks, which
 *    also compare the pull request's author with the CODEOWNERS name for the prefix), else the checked-out branch.
 *    owner/... branches and a sync from an earlier phase- branch are checked only against rule 3; any other name fails.
 * 5. Generated files are exempt from rule 4; package.json and pnpm-lock.yaml change only on their own;
 *    pnpm-workspace.yaml changes only alone; .env.example takes names only, under the branch's own heading;
 *    team/OWNERSHIP.md changes only in its own tiny pull request. The last two need the owner's yes.
 *
 * <head> is ZI_GUARD_HEAD (the commit the hook is pushing) or HEAD. Exit 0: pass, 1: fail, 2: could not check.
 * The guard never reads .env; it reads .env.example only through git, and never prints its values.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const TABLE = 'team/OWNERSHIP.md'
const GENERATED = new Set([
  'pnpm-lock.yaml',
  'src/app/(payload)/admin/importMap.js',
  'src/payload-types.ts',
])
const DEPENDENCY_FILES = new Set(['package.json', 'pnpm-lock.yaml'])
const CODEOWNERS_LINE = { A: '/src/app/(frontend)/', B: '/src/server/queries/' }
const NAME_IT =
  'name it: pnpm check:ownership <phase branch> (until package.json has that script: node scripts/check-ownership.mjs <phase branch>)'

class CannotCheck extends Error {}

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  })
}

function tryGit(args) {
  try {
    return git(args)
  } catch {
    return null
  }
}

const isAncestor = (ancestor, head) =>
  tryGit(['merge-base', '--is-ancestor', ancestor, head]) !== null
const phaseNumber = (name) => {
  const match = /^phase-(\d+)/.exec(name)
  return match ? Number(match[1]) : null
}
const setting = (value) => (value && value.trim() ? value.trim() : null)

/** Rows of the ownership table: `| \`path\` | owner | what |`. */
function parseTable(text) {
  const rows = new Map()
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    const path = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1]
    if (!path) continue
    const owner = cells[1]
    if (!['A', 'B', 'shared'].includes(owner))
      throw new CannotCheck(`${TABLE}: row ${path} has owner "${owner}", not A, B or shared`)
    if (rows.has(path)) throw new CannotCheck(`${TABLE}: row ${path} appears twice`)
    rows.set(path, owner)
  }
  if (rows.size === 0) throw new CannotCheck(`${TABLE} has no rows`)
  return rows
}

/** The owner of a path: the longest row that equals it (file) or contains it (folder ending in /). Plain text, no patterns. */
function ownerOf(path, rows) {
  let best = null
  for (const [row, owner] of rows) {
    const covers = row.endsWith('/') ? path.startsWith(row) : path === row
    if (covers && (best === null || row.length > best.row.length)) best = { row, owner }
  }
  return best
}

function resolvePhase(argument, env, head) {
  const named = setting(argument) ?? setting(env.ZI_PHASE_BRANCH) ?? setting(env.GITHUB_BASE_REF)
  if (named) {
    const name = named.replace(/^refs\/remotes\//, '').replace(/^origin\//, '')
    if (
      tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}^{commit}`]) === null
    ) {
      throw new CannotCheck(
        `origin/${name} does not exist in this clone (run git fetch origin first)`,
      )
    }
    return name
  }
  const candidates = git(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin/'])
    .split('\n')
    .map((ref) => ref.trim().replace(/^refs\/remotes\/origin\//, ''))
    .filter((name) => phaseNumber(name) !== null && isAncestor(`refs/remotes/origin/${name}`, head))
  if (candidates.length === 0)
    throw new CannotCheck(`no origin/phase-* branch is an ancestor of ${head}; ${NAME_IT}`)
  const highest = Math.max(...candidates.map(phaseNumber))
  const top = candidates.filter((name) => phaseNumber(name) === highest)
  if (top.length > 1)
    throw new CannotCheck(`more than one phase branch fits (${top.join(', ')}); ${NAME_IT}`)
  return top[0]
}

function branchKind(branch, phase) {
  if (branch.startsWith('a/')) return 'A'
  if (branch.startsWith('b/')) return 'B'
  if (branch.startsWith('owner/')) return 'owner'
  const own = phaseNumber(branch)
  if (own !== null && own < phaseNumber(phase)) return 'sync'
  return 'other'
}

/** The heading (# --- Owner/A/B ---) that line n (1-based) sits under, the line itself included. */
function sectionAt(lines, n) {
  for (let i = Math.min(n, lines.length) - 1; i >= 0; i--) {
    const match = /^#\s*---\s*(Owner|A|B)\s*---\s*$/.exec(lines[i].trim())
    if (match) return match[1]
  }
  return 'none'
}

function envExampleProblems(base, head, kind) {
  const problems = []
  const show = (rev) => (tryGit(['show', `${rev}:.env.example`]) ?? '').split(/\r?\n/)
  const oldLines = show(base)
  const newLines = show(head)
  const diff = git(['diff', '-U0', '--no-renames', base, head, '--', '.env.example'])
  let oldAt = 0
  let newAt = 0
  for (const line of diff.split(/\r?\n/)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      oldAt = Number(hunk[1])
      newAt = Number(hunk[2])
      continue
    }
    if (line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('-')) {
      const section = sectionAt(oldLines, oldAt)
      if (section !== kind)
        problems.push(
          `.env.example: removes line ${oldAt}, under the ${section} heading; edit only the '# --- ${kind} ---' block`,
        )
      oldAt++
    } else if (line.startsWith('+')) {
      const text = line.slice(1)
      const section = sectionAt(newLines, newAt)
      if (section !== kind)
        problems.push(
          `.env.example: adds line ${newAt} under the ${section} heading; edit only the '# --- ${kind} ---' block`,
        )
      const value = /^[^#=]*=(.*)$/.exec(text.trim())
      if (!text.trim().startsWith('#') && value && value[1].trim() !== '') {
        problems.push(`.env.example: line ${newAt} has text after the =; names only, never values`)
      }
      newAt++
    }
  }
  return problems
}

function prAuthor(env) {
  const named = setting(env.ZI_PR_AUTHOR)
  if (named) return named
  if (!setting(env.GITHUB_EVENT_PATH)) return null
  try {
    return (
      JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))?.pull_request?.user?.login ?? null
    )
  } catch {
    return null
  }
}

function codeownersProblem(phaseRef, kind, env) {
  const path = CODEOWNERS_LINE[kind]
  const text = tryGit(['show', `${phaseRef}:.github/CODEOWNERS`])
  if (text === null)
    return `.github/CODEOWNERS is missing on ${phaseRef}, so the pull request's author cannot be checked`
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .find((parts) => parts[0] === path)
  const name = line?.[1]?.replace(/^@/, '')
  if (!name || name.includes('<'))
    return `.github/CODEOWNERS has no GitHub name for ${path} yet (pending from the owner)`
  const author = prAuthor(env)
  if (!author)
    return `the pull request's author is unknown, so it cannot be compared with .github/CODEOWNERS`
  if (author.toLowerCase() !== name.toLowerCase()) {
    return `the pull request's author ${author} is not the name on the .github/CODEOWNERS line for ${path} (${name}), which a ${kind.toLowerCase()}/ branch needs`
  }
  return null
}

function check(argv, env) {
  const head = setting(env.ZI_GUARD_HEAD) ?? 'HEAD'
  if (tryGit(['rev-parse', '--verify', '--quiet', `${head}^{commit}`]) === null)
    throw new CannotCheck(`${head} is not a commit`)
  const fromHook = setting(env.ZI_GUARD_BRANCH)
  const fromGithub = fromHook ? null : setting(env.GITHUB_HEAD_REF)
  const branch =
    fromHook ?? fromGithub ?? setting(tryGit(['symbolic-ref', '--short', '-q', 'HEAD']))
  if (!branch)
    throw new CannotCheck('HEAD is not on a branch; check out your a/... or b/... branch')

  const phase = resolvePhase(argv[0], env, head)
  const phaseRef = `refs/remotes/origin/${phase}`
  const tableText = tryGit(['show', `${phaseRef}:${TABLE}`])
  if (tableText === null)
    throw new CannotCheck(`origin/${phase} holds no ${TABLE} yet; it arrives with B-1.1`)
  const rows = parseTable(tableText)

  const base = tryGit(['merge-base', phaseRef, head])?.trim()
  if (!base) throw new CannotCheck(`${head} shares no history with origin/${phase}`)
  const changed = git(['diff', '--name-only', '--no-renames', '-z', `${phaseRef}...${head}`])
    .split('\0')
    .filter(Boolean)

  const kind = branchKind(branch, phase)
  const lane = kind === 'A' || kind === 'B'
  const problems = []
  const notes = []
  const lines = []
  if (kind === 'other')
    problems.push(
      `branch ${branch}: name your branch a/... or b/... (the owner's branches are owner/...)`,
    )

  for (const path of changed) {
    const match = ownerOf(path, rows)
    const owner = match?.owner ?? '?'
    let verdict = 'ok'
    if (!match) {
      problems.push(
        `${path}: no row of ${TABLE} covers it; ask the owner ([for B] ownership row: ${path})`,
      )
      verdict = 'FAIL'
    } else if (lane && owner !== 'shared' && owner !== kind && !GENERATED.has(path)) {
      problems.push(
        `${path}: Person ${owner}'s file; a ${kind.toLowerCase()}/ branch may not touch it (ask with an issue [for ${owner}] ...)`,
      )
      verdict = 'FAIL'
    }
    lines.push(`  ${verdict.padEnd(5)} ${owner.padEnd(7)} ${path}`)
  }

  if (lane) {
    const has = (path) => changed.includes(path)
    if (
      changed.some((path) => DEPENDENCY_FILES.has(path)) &&
      changed.some((path) => !DEPENDENCY_FILES.has(path))
    ) {
      problems.push(
        'package.json and pnpm-lock.yaml change only in their own tiny pull request (deps: add <library> for <package id>)',
      )
    }
    if (has('pnpm-workspace.yaml')) {
      notes.push("pnpm-workspace.yaml: needs the owner's yes")
      if (changed.length > 1)
        problems.push(
          'pnpm-workspace.yaml changes only in a pull request that changes nothing else',
        )
    }
    if (has('.env.example')) problems.push(...envExampleProblems(base, head, kind))
    if (has(TABLE)) {
      notes.push(`${TABLE}: needs the owner's yes`)
      if (changed.length > 1) problems.push(`${TABLE} changes only in its own tiny pull request`)
    }
    if (fromGithub) {
      const problem = codeownersProblem(phaseRef, kind, env)
      if (problem) problems.push(problem)
    }
  } else if (changed.includes(TABLE) && kind === 'owner') {
    notes.push(`${TABLE}: needs the owner's yes`)
  }

  const out = [
    `check:ownership: branch ${branch}, phase branch origin/${phase}, ${changed.length} changed file(s)`,
    ...lines,
  ]
  for (const note of notes) out.push(`  note  ${note}`)
  for (const problem of problems) out.push(`  FAIL  ${problem}`)
  out.push(
    problems.length === 0
      ? 'check:ownership: PASS'
      : `check:ownership: FAIL (${problems.length} problem(s))`,
  )
  return { ok: problems.length === 0, out }
}

function main() {
  try {
    const { ok, out } = check(process.argv.slice(2), process.env)
    const write = ok ? console.log : console.error
    for (const line of out) write(line)
    process.exitCode = ok ? 0 : 1
  } catch (error) {
    if (!(error instanceof CannotCheck)) throw error
    console.error(`check:ownership: could not check: ${error.message}`)
    process.exitCode = 2
  }
}

main()
