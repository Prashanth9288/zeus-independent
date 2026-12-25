/**
 * Collaboration tools (scripts/collab-status.mjs, scripts/collab-radar.mjs, scripts/collab-lib.mjs),
 * branch b/collab-status.
 *
 * Every test works in its own small git repository in the OS temp folder, copied from one template
 * whose main branch and fake origin/phase-1/data-foundation ref hold a small ownership table.
 * Nothing here touches the git state of this clone. The tests run one at a time: each spawns many
 * git processes, and running them concurrently starves the other test files' 5-second budgets.
 */
import { execFile, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const run = promisify(execFile)

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const STATUS = join(ROOT, 'scripts', 'collab-status.mjs')
const RADAR = join(ROOT, 'scripts', 'collab-radar.mjs')
const PHASE = 'phase-1/data-foundation'
const TIMEOUT = 120_000

const TABLE = [
  '# Ownership table (test copy)',
  '',
  '| Path | Owner | What it is |',
  '|---|---|---|',
  '| `src/a-stuff/` | A | test area of Person A |',
  '| `src/b-stuff/` | B | test area of Person B |',
  '| `shared-note.md` | B | a file of Person B |',
  '| `team/OWNERSHIP.md` | B | this table |',
  '| `package.json` | shared | dependency file |',
  '',
].join('\n')

const noteWith = (first: string) =>
  `${[first, 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9'].join('\n')}\n`

const created: string[] = []
let template = ''

/** The environment of the test run, without anything that would point git somewhere else. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(GIT_|ZI_|GITHUB_)/i.test(key)) env[key] = value
  }
  return {
    ...env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    NODE_ENV: 'test',
    ...extra,
  }
}

type Result = { status: number | null; out: string }

/** Runs a program to the end and keeps its exit code and both outputs. */
function exec(
  program: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Result> {
  return new Promise((done, failed) => {
    const child = spawn(program, args, { cwd, env })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (out += chunk))
    child.on('error', failed)
    child.on('close', (status) => done({ status, out }))
    child.stdin.end()
  })
}

/** A disposable folder whose name must never carry the zi-collab- worktree prefix. */
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zi-tools-test-'))
  created.push(dir)
  return dir
}

class Repo {
  constructor(readonly dir: string) {}

  async git(...args: string[]): Promise<string> {
    const { stdout } = await run('git', args, { cwd: this.dir, env: cleanEnv() })
    return stdout.trim()
  }

  write(path: string, content = `${path}\n`): this {
    const full = join(this.dir, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
    return this
  }

  async commit(message = 'change'): Promise<string> {
    await this.git('add', '-A')
    await this.git('commit', '-q', '-m', message)
    return this.git('rev-parse', 'HEAD')
  }

  /** Points a fake remote-tracking branch origin/<name> at a commit, as git fetch would. */
  async origin(name: string, rev = 'HEAD'): Promise<void> {
    await this.git('update-ref', `refs/remotes/origin/${name}`, rev)
  }

  async branch(name: string): Promise<void> {
    await this.git('checkout', '-q', '-b', name)
  }

  status(args: string[] = [PHASE, '--no-fetch'], env: Record<string, string> = {}): Promise<Result> {
    return exec(process.execPath, [STATUS, ...args], this.dir, cleanEnv(env))
  }

  radar(args: string[], env: Record<string, string> = {}): Promise<Result> {
    return exec(process.execPath, [RADAR, ...args], this.dir, cleanEnv(env))
  }
}

function makeRepo(): Repo {
  const dir = tempDir()
  cpSync(template, dir, { recursive: true })
  return new Repo(dir)
}

/** Commits files on main (the phase branch), moves origin/<phase> there, returns to a branch. */
async function advancePhase(
  repo: Repo,
  files: Record<string, string>,
  backTo: string,
): Promise<void> {
  await repo.git('checkout', '-q', 'main')
  for (const [path, content] of Object.entries(files)) repo.write(path, content)
  await repo.commit('phase moved on')
  await repo.origin(PHASE)
  await repo.git('checkout', '-q', backTo)
}

/** A b/ branch and the phase branch editing the same line of the same file. */
async function conflictRepo(): Promise<Repo> {
  const repo = makeRepo()
  await repo.branch('b/1.1-x')
  repo.write('shared-note.md', noteWith('mine'))
  await repo.commit('b edit')
  await advancePhase(repo, { 'shared-note.md': noteWith('theirs') }, 'b/1.1-x')
  return repo
}

const worktrees = async (repo: Repo) =>
  (await repo.git('worktree', 'list', '--porcelain'))
    .split('\n')
    .filter((line) => line.startsWith('worktree ')).length

beforeAll(async () => {
  template = tempDir()
  await run('git', ['init', '-q', '-b', 'main'], { cwd: template, env: cleanEnv() })
  const repo = new Repo(template)
  repo
    .write('team/OWNERSHIP.md', TABLE)
    .write('src/a-stuff/one.ts')
    .write('src/b-stuff/one.ts')
    .write('shared-note.md', noteWith('l1'))
    .write('pnpm-lock.yaml', 'lockfileVersion: 1\n')
  await repo.commit('baseline')
  await repo.origin(PHASE)
  await repo.origin('main')
}, TIMEOUT)

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}, TIMEOUT)

describe('collab-status', () => {
  it(
    'reports a clean merge when both people changed only their own files',
    async () => {
      const repo = makeRepo()
      await repo.branch('b/1.1-x')
      repo.write('src/b-stuff/two.ts', 'mine\n')
      await repo.commit('b work')
      await advancePhase(repo, { 'src/a-stuff/two.ts': 'theirs\n' }, 'b/1.1-x')
      const result = await repo.status()
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/ahead 1/)
      expect(result.out).toMatch(/behind 1/)
      expect(result.out).toMatch(/would merge cleanly/)
      expect(result.out).toMatch(/git merge origin\/phase-1\/data-foundation/)
    },
    TIMEOUT,
  )

  it(
    'merges cleanly when the same file changed in places far apart',
    async () => {
      const repo = makeRepo()
      await repo.branch('b/1.1-x')
      repo.write('shared-note.md', noteWith('mine'))
      await repo.commit('b edit at the top')
      await advancePhase(
        repo,
        { 'shared-note.md': `${noteWith('l1').trimEnd().replace(/l9$/, 'theirs')}\n` },
        'b/1.1-x',
      )
      const result = await repo.status()
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/would merge cleanly/)
    },
    TIMEOUT,
  )

  it(
    'predicts a same-line conflict, names the owner, and resolves nothing',
    async () => {
      const repo = await conflictRepo()
      // Byte-for-byte snapshot before the run: git's own checkout may have used CRLF on Windows.
      const before = readFileSync(join(repo.dir, 'shared-note.md'), 'utf8')
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/shared-note\.md/)
      expect(result.out).toMatch(/class: owned \(Person B\)/)
      // The exact conflicting lines, with both sides and git's own markers.
      expect(result.out).toMatch(/conflicting lines:/)
      expect(result.out).toMatch(/<<<<<<</)
      expect(result.out).toMatch(/1: <<<<<<<[\s\S]*mine[\s\S]*theirs[\s\S]*>>>>>>>/)
      expect(result.out).toMatch(/nothing was resolved/)
      expect(readFileSync(join(repo.dir, 'shared-note.md'), 'utf8')).toBe(before)
      expect(before.replace(/\r\n/g, '\n')).toBe(noteWith('mine'))
    },
    TIMEOUT,
  )

  it(
    'classifies a generated-file conflict with its regenerate command',
    async () => {
      const repo = makeRepo()
      await repo.branch('b/1.1-x')
      repo.write('pnpm-lock.yaml', 'lockfileVersion: 1\nmine\n')
      await repo.commit('b lock change')
      await advancePhase(repo, { 'pnpm-lock.yaml': 'lockfileVersion: 1\ntheirs\n' }, 'b/1.1-x')
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/class: generated/)
      expect(result.out).toMatch(/pnpm install/)
    },
    TIMEOUT,
  )

  it(
    'classifies a migration conflict as stop-and-ask',
    async () => {
      const repo = makeRepo()
      await repo.branch('b/1.1-x')
      repo.write('src/migrations/0001_x.ts', 'mine\n')
      await repo.commit('b migration')
      await advancePhase(repo, { 'src/migrations/0001_x.ts': 'theirs\n' }, 'b/1.1-x')
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/class: migration/)
      expect(result.out).toMatch(/stop and ask the owner/)
    },
    TIMEOUT,
  )

  it(
    "lists the other person's branches that carry unmerged work",
    async () => {
      const repo = makeRepo()
      await repo.branch('a/2.0-y')
      repo.write('src/a-stuff/three.ts')
      await repo.commit('a work in flight')
      await repo.origin('a/2.0-y')
      await repo.git('checkout', '-q', 'main')
      await repo.branch('b/1.1-x')
      const result = await repo.status()
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/a\/2\.0-y\s+\+1/)
      expect(result.out).toMatch(/already up to date/)
    },
    TIMEOUT,
  )

  it(
    'leaves uncommitted changes and untracked files exactly alone',
    async () => {
      const repo = await conflictRepo()
      repo.write('src/b-stuff/one.ts', 'dirty uncommitted edit\n')
      repo.write('junk.txt', 'untracked\n')
      const before = await repo.git('status', '--porcelain')
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/left exactly as they are/)
      expect(await repo.git('status', '--porcelain')).toBe(before)
      expect(readFileSync(join(repo.dir, 'src/b-stuff/one.ts'), 'utf8')).toBe(
        'dirty uncommitted edit\n',
      )
      expect(readFileSync(join(repo.dir, 'junk.txt'), 'utf8')).toBe('untracked\n')
    },
    TIMEOUT,
  )

  it(
    'modifies no refs anywhere',
    async () => {
      const repo = await conflictRepo()
      const before = await repo.git('for-each-ref')
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(await repo.git('for-each-ref')).toBe(before)
    },
    TIMEOUT,
  )

  it(
    'exits 2 with recovery steps when the phase branch is unknown',
    async () => {
      const repo = makeRepo()
      const result = await repo.status(['phase-9/nope', '--no-fetch'])
      expect(result.status, result.out).toBe(2)
      expect(result.out).toMatch(/could not check/)
      expect(result.out).toMatch(/git fetch origin/)
    },
    TIMEOUT,
  )

  it(
    'warns and carries on with the last fetched state when fetching fails',
    async () => {
      const repo = makeRepo()
      const result = await repo.status([PHASE])
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/reporting from the last fetched state/)
    },
    TIMEOUT,
  )

  it(
    'fetches real incoming commits from an origin remote',
    async () => {
      const bare = join(tempDir(), 'origin.git')
      await run('git', ['clone', '--bare', '--quiet', template, bare], { env: cleanEnv() })
      const workDir = join(tempDir(), 'work')
      await run('git', ['clone', '--quiet', bare, workDir], { env: cleanEnv() })
      const work = new Repo(workDir)
      await work.branch('b/1.1-x')
      const otherDir = join(tempDir(), 'other')
      await run('git', ['clone', '--quiet', bare, otherDir], { env: cleanEnv() })
      const other = new Repo(otherDir)
      await other.branch(PHASE)
      other.write('src/a-stuff/new.ts')
      await other.commit('phase advance by the other person')
      await other.git('push', '-q', 'origin', PHASE)
      const result = await work.status([PHASE])
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/behind 1/)
      expect(result.out).toMatch(/phase advance by the other person/)
    },
    TIMEOUT,
  )

  it(
    'runs twice in a row without leaving worktrees behind',
    async () => {
      const repo = await conflictRepo()
      const first = await repo.status()
      const second = await repo.status()
      expect(first.status, first.out).toBe(1)
      expect(second.status, second.out).toBe(1)
      expect(await worktrees(repo)).toBe(1)
    },
    TIMEOUT,
  )

  it(
    'removes only its own leftover worktrees from an interrupted run',
    async () => {
      const repo = await conflictRepo()
      const parent = mkdtempSync(join(tmpdir(), 'zi-collab-'))
      created.push(parent)
      const leftover = join(parent, 'zi-collab-wt')
      await repo.git('worktree', 'add', '-q', '--detach', leftover)
      const userWorktree = join(tempDir(), 'user-wt')
      await repo.git('worktree', 'add', '-q', '--detach', userWorktree)
      const result = await repo.status()
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/left by an interrupted run/)
      expect(existsSync(leftover)).toBe(false)
      expect(existsSync(userWorktree)).toBe(true)
      const list = await repo.git('worktree', 'list', '--porcelain')
      expect(list).not.toMatch(/zi-collab-wt/)
      expect(list).toMatch(/user-wt/)
    },
    TIMEOUT,
  )

  it(
    'resolves the phase branch from origin refs when none is named',
    async () => {
      const repo = makeRepo()
      await repo.origin('phase-2/next')
      const result = await repo.status(['--no-fetch'])
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/phase branch: phase-2\/next/)
    },
    TIMEOUT,
  )
})

describe('collab-radar', () => {
  it(
    'integration mode writes the summary, outputs and a warning on conflicts',
    async () => {
      const repo = await conflictRepo()
      const summary = join(tempDir(), 'summary.md')
      const outputs = join(tempDir(), 'outputs.txt')
      const result = await repo.radar(['integration'], {
        GITHUB_REF_NAME: 'b/1.1-x',
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: outputs,
      })
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/::warning::b\/1\.1-x/)
      const report = readFileSync(summary, 'utf8')
      expect(report).toMatch(/Integration radar/)
      expect(report).toMatch(/shared-note\.md/)
      expect(report).toMatch(/owned \(Person B\)/)
      const written = readFileSync(outputs, 'utf8')
      expect(written).toMatch(/phase=phase-1\/data-foundation/)
      expect(written).toMatch(/clean=false/)
      expect(written).toMatch(/conflicts=1/)
    },
    TIMEOUT,
  )

  it(
    'integration mode reports clean=true and no warning on a clean branch',
    async () => {
      const repo = makeRepo()
      await repo.branch('b/1.1-x')
      repo.write('src/b-stuff/two.ts')
      await repo.commit('b work')
      await advancePhase(repo, { 'src/a-stuff/two.ts': 'theirs\n' }, 'b/1.1-x')
      const outputs = join(tempDir(), 'outputs.txt')
      const result = await repo.radar(['integration'], {
        GITHUB_REF_NAME: 'b/1.1-x',
        GITHUB_OUTPUT: outputs,
      })
      expect(result.status, result.out).toBe(0)
      expect(result.out).not.toMatch(/::warning::/)
      expect(readFileSync(outputs, 'utf8')).toMatch(/clean=true/)
    },
    TIMEOUT,
  )

  it(
    'sync mode lists branches behind the phase branch with a simulated verdict',
    async () => {
      const repo = makeRepo()
      await repo.branch('a/2.0-y')
      repo.write('src/a-stuff/three.ts')
      await repo.commit('a work in flight')
      await repo.origin('a/2.0-y')
      await advancePhase(repo, { 'src/b-stuff/two.ts': 'theirs\n' }, 'main')
      const summary = join(tempDir(), 'summary.md')
      const result = await repo.radar(['sync'], {
        GITHUB_REF_NAME: PHASE,
        GITHUB_STEP_SUMMARY: summary,
      })
      expect(result.status, result.out).toBe(0)
      const report = readFileSync(summary, 'utf8')
      expect(report).toMatch(/Sync radar/)
      expect(report).toMatch(/`a\/2\.0-y` \| 1 \| 1 \| clean/)
      expect(report).toMatch(/git merge origin\/phase-1\/data-foundation/)
    },
    TIMEOUT,
  )
})
