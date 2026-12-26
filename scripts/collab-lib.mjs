/**
 * Shared pieces of the two-person collaboration tools (scripts/collab-status.mjs and
 * scripts/collab-radar.mjs), branch b/collab-status.
 *
 * Everything here is read-only towards the repository it inspects. The one thing that writes
 * anywhere is simulateMerge, and it writes only a temporary git worktree inside the OS temp
 * folder (a folder named zi-collab-*), removed again on every path out. Nothing here touches
 * the real working tree, the index, any branch, any configuration, or the remote.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export const WORKTREE_PREFIX = 'zi-collab-'

/** Generated files (OWNERSHIP.md shared rows): in a conflict, take either side and regenerate. */
const GENERATED = new Map([
  ['pnpm-lock.yaml', 'pnpm install'],
  ['src/payload-types.ts', 'pnpm generate:types'],
  ['src/app/(payload)/admin/importMap.js', 'pnpm generate:importmap'],
])

const DEPENDENCY = new Set(['package.json', 'pnpm-workspace.yaml'])

/** Guard, hook, CI and test-database files: their conflicts are never resolved mechanically. */
const SECURITY = [
  '.githooks/',
  '.github/',
  'scripts/check-ownership.mjs',
  'scripts/check-secrets.mjs',
  'scripts/provision-test-database.ts',
  'scripts/test-database-setup.ts',
  'scripts/local-test-server.ts',
  'src/lib/test-database.ts',
  'tests/integration/setup.ts',
]

export class CannotCheck extends Error {}

export function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  }).replace(/\r\n/g, '\n')
}

export function tryGit(cwd, ...args) {
  try {
    return git(cwd, ...args)
  } catch {
    return null
  }
}

export const repoTop = (cwd) => tryGit(cwd, 'rev-parse', '--show-toplevel')?.trim() ?? null

/** The phase branch: the given name, else ZI_PHASE_BRANCH, else the highest origin/phase-*. */
export function phaseBranch(cwd, given) {
  const named = given?.trim() || process.env.ZI_PHASE_BRANCH?.trim()
  if (named) return named
  // Two patterns, as in ci.yml: a for-each-ref * does not cross a /, and phase branches may
  // be phase-<n> or phase-<n>/<name>.
  const refs =
    tryGit(
      cwd,
      'for-each-ref',
      'refs/remotes/origin/phase-*',
      'refs/remotes/origin/phase-*/**',
      '--format=%(refname:short)',
    ) ?? ''
  const known = refs
    .split('\n')
    .map((line) => line.trim().replace(/^origin\//, ''))
    .filter(Boolean)
    .map((branch) => ({ branch, number: Number(/^phase-(\d+)/.exec(branch)?.[1] ?? NaN) }))
    .filter((entry) => Number.isFinite(entry.number))
    .sort((left, right) => right.number - left.number)
  if (!known.length) {
    throw new CannotCheck(
      'no origin/phase-* branch is known here; run: git fetch origin, ' +
        'or name the phase branch as the first argument',
    )
  }
  return known[0].branch
}

/** How many commits head lacks from base (behind) and has beyond it (ahead); null if unknown. */
export function aheadBehind(cwd, base, head) {
  const counts = tryGit(cwd, 'rev-list', '--left-right', '--count', `${base}...${head}`)
  if (counts === null) return null
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number)
  return { behind, ahead }
}

/** Remote-tracking branches under the given origin/ prefixes, newest commit first. */
export function listBranches(cwd, prefixes) {
  const patterns = prefixes.map((prefix) => `refs/remotes/origin/${prefix}`)
  const out = tryGit(
    cwd,
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname:short)%09%(objectname)%09%(committerdate:short)%09%(subject)',
    ...patterns,
  )
  return (out ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, sha, date, ...subject] = line.split('\t')
      return { branch: ref.replace(/^origin\//, ''), sha, date, subject: subject.join('\t') }
    })
}

/** The ownership table read from origin/<phase>, as the guard reads it; null when unreadable. */
export function ownershipRows(cwd, phase) {
  const text = tryGit(cwd, 'show', `origin/${phase}:team/OWNERSHIP.md`)
  if (text === null) return null
  const rows = new Map()
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    const path = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1]
    const owner = cells[1]
    if (path && ['A', 'B', 'shared'].includes(owner)) rows.set(path, owner)
  }
  return rows.size ? rows : null
}

/** The longest matching row wins; a path ending in / covers everything inside it. */
export function ownerOf(path, rows) {
  let bestPath = ''
  let owner = null
  for (const [rowPath, rowOwner] of rows ?? []) {
    const matches = rowPath.endsWith('/') ? path.startsWith(rowPath) : path === rowPath
    if (matches && rowPath.length > bestPath.length) {
      bestPath = rowPath
      owner = rowOwner
    }
  }
  return owner
}

/**
 * One conflicted path, classified for a human: never a resolution, only who decides and how.
 * Classes: generated, dependency, shared-config, migration, security-sensitive, shared,
 * owned (with the person), unowned.
 */
export function classifyConflict(path, rows) {
  if (GENERATED.has(path)) {
    return {
      path,
      type: 'generated',
      advice: `take either side, run ${GENERATED.get(path)} and commit the regenerated file`,
    }
  }
  if (DEPENDENCY.has(path)) {
    return {
      path,
      type: 'dependency',
      advice: 'dependency files change only in their own tiny pull request; merge that first',
    }
  }
  if (path === '.env.example') {
    return {
      path,
      type: 'shared-config',
      advice: 'names only, each person under their own heading; keep both blocks',
    }
  }
  if (path.startsWith('src/migrations/')) {
    return {
      path,
      type: 'migration',
      advice:
        'never edit or delete a migration to end a conflict; stop and ask the owner ' +
        '(only Person B creates migrations, from the merged phase branch)',
    }
  }
  if (SECURITY.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p))) {
    return {
      path,
      type: 'security-sensitive',
      advice: 'a guard, hook or CI file: resolve it with the owner, never mechanically',
    }
  }
  const owner = rows ? ownerOf(path, rows) : null
  if (owner === 'shared') {
    return { path, type: 'shared', advice: 'shared file: follow its row in team/OWNERSHIP.md' }
  }
  if (owner) {
    return {
      path,
      type: 'owned',
      owner,
      advice: `Person ${owner} owns it; the owner resolves the conflict`,
    }
  }
  return {
    path,
    type: 'unowned',
    advice: rows
      ? 'no ownership row covers it; ask the owner for a row before merging'
      : 'the ownership table could not be read here; run git fetch origin and retry',
  }
}

/**
 * The first conflict blocks of a conflicted file in the throw-away worktree, with 1-based line
 * numbers, exactly as git wrote the markers. Capped so reports stay readable.
 */
function conflictLines(worktree, path, maxBlocks = 2, maxLines = 14) {
  let text
  try {
    const raw = readFileSync(join(worktree, path))
    if (raw.length > 200 * 1024 || raw.includes(0)) return ['(binary or too large to show)']
    text = raw.toString('utf8')
  } catch {
    return ['(no lines to show: a delete, rename or mode conflict)']
  }
  const lines = text.split(/\r?\n/)
  const blocks = []
  for (let i = 0; i < lines.length && blocks.length < maxBlocks; i++) {
    if (!lines[i].startsWith('<<<<<<<')) continue
    const block = []
    for (let j = i; j < lines.length; j++) {
      block.push(`${j + 1}: ${lines[j]}`)
      if (lines[j].startsWith('>>>>>>>')) {
        i = j
        break
      }
      if (block.length >= maxLines) {
        block.push('    ...')
        break
      }
    }
    blocks.push(block.join('\n'))
  }
  return blocks.length ? blocks : ['(no conflict markers: likely a delete or rename conflict)']
}

/**
 * Merges mergeRef onto baseRef in a throw-away worktree under the OS temp folder and reports
 * {clean, conflicts, details}: details maps each conflicted path (the first ten) to its exact
 * conflicting lines. The worktree is detached and removed again on every path out; the real
 * working tree, index and branches are never involved.
 */
export function simulateMerge(cwd, baseRef, mergeRef) {
  const baseSha = tryGit(cwd, 'rev-parse', '--verify', `${baseRef}^{commit}`)?.trim()
  const mergeSha = tryGit(cwd, 'rev-parse', '--verify', `${mergeRef}^{commit}`)?.trim()
  if (!baseSha) throw new CannotCheck(`cannot simulate: ${baseRef} is not a commit here`)
  if (!mergeSha) {
    throw new CannotCheck(`cannot simulate: ${mergeRef} is not a commit here (run: git fetch origin)`)
  }
  const parent = mkdtempSync(join(tmpdir(), WORKTREE_PREFIX))
  const worktree = join(parent, `${WORKTREE_PREFIX}wt`)
  try {
    git(cwd, 'worktree', 'add', '--detach', worktree, baseSha)
    // A one-shot identity for this command only: `git merge` refuses to start without a
    // committer identity even under --no-commit (where it never commits), and a CI runner
    // has none configured, which made every sync-radar run on GitHub fail with exit 2 on
    // 2026-12-25. Nothing is written to any configuration file.
    const merged = tryGit(
      worktree,
      '-c',
      'user.name=zi-collab-radar',
      '-c',
      'user.email=zi-collab-radar@users.noreply.github.com',
      'merge',
      '--no-commit',
      '--no-ff',
      mergeSha,
    )
    if (merged !== null) return { clean: true, conflicts: [] }
    const unmerged = tryGit(worktree, 'diff', '--name-only', '--diff-filter=U') ?? ''
    const conflicts = unmerged
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    if (!conflicts.length) {
      throw new CannotCheck(
        `the merge of ${mergeRef} failed for a reason other than content conflicts; ` +
          'nothing was changed',
      )
    }
    const details = new Map()
    for (const path of conflicts.slice(0, 10)) details.set(path, conflictLines(worktree, path))
    return { clean: false, conflicts, details }
  } finally {
    tryGit(cwd, 'worktree', 'remove', '--force', worktree)
    rmSync(parent, { recursive: true, force: true })
  }
}

/** On Windows the temp folder is often an 8.3 short name (PRASHA~1) while git prints the long
 * form, so paths are compared only after resolving them to their real spelling. */
const realPath = (path) => {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}
const normalize = (path) => realPath(resolve(path)).replace(/\\/g, '/').toLowerCase()

/**
 * Removes worktrees left behind by an interrupted earlier run: only those carrying the
 * zi-collab- prefix (on the folder or its parent) and lying inside the OS temp folder.
 * Anything else, including the user's own worktrees, is left exactly alone.
 */
export function cleanupStaleWorktrees(cwd) {
  const porcelain = tryGit(cwd, 'worktree', 'list', '--porcelain') ?? ''
  const temp = normalize(tmpdir())
  const removed = []
  for (const line of porcelain.split('\n')) {
    if (!line.startsWith('worktree ')) continue
    const path = line.slice('worktree '.length).trim()
    const ours =
      basename(path).startsWith(WORKTREE_PREFIX) ||
      basename(dirname(path)).startsWith(WORKTREE_PREFIX)
    if (!ours || !normalize(path).startsWith(`${temp}/`)) continue
    if (tryGit(cwd, 'worktree', 'remove', '--force', path) === null && existsSync(path)) continue
    const parent = dirname(path)
    if (basename(parent).startsWith(WORKTREE_PREFIX) && normalize(parent).startsWith(`${temp}/`)) {
      rmSync(parent, { recursive: true, force: true })
    } else {
      rmSync(path, { recursive: true, force: true })
    }
    removed.push(path)
  }
  return removed
}
