/**
 * Two-person integration acceptance (branch b/collab-status, owner's requirement of 2026-12-24
 * §7): disposable repositories with two simulated developers, overlapping files, a stale target,
 * an owner-approved conflict resolution, combined regression checks, safe synchronization, and
 * the release to the disposable main.
 *
 * Everything lives in the OS temp folder: the "origin" is a bare repository created here, and
 * every push in this file goes only to that throw-away origin — never to any real remote. The
 * reviewer's GitHub merges and the owner's release authorization are simulated by the
 * "maintainer" clone. The steps run in order and share state; later steps assert evidence
 * produced by earlier ones (no lost commits, surviving features, intact working trees).
 */
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const run = promisify(execFile)

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const STATUS = join(ROOT, 'scripts', 'collab-status.mjs')
const PHASE = 'phase-1/data-foundation'
const TIMEOUT = 120_000

// The baseline application: two existing features, a shared registry, and a check script that
// proves behaviour (a passing build is never taken as proof — these run the features).
const PKG = '{ "type": "module" }\n'
const GREET_V1 = 'export const greet = (name) => `hello ${name}`\n'
const GREET_V2 = 'export const greet = (name) => `hello ${String(name).trim()}`\n'
const COUNT_V1 = 'export const count = (items) => items.length\n'
const COUNT_V2 = 'export const count = (items) => (items ?? []).length\n'
const REGISTRY_BASE = "export const features = ['greet', 'count']\n"
const REGISTRY_A = "export const features = ['greet', 'count', 'shout']\n"
const REGISTRY_B = "export const features = ['greet', 'count', 'upper']\n"
const REGISTRY_BOTH = "export const features = ['greet', 'count', 'shout', 'upper']\n"
const SHOUT = 'export const shout = (text) => `${String(text).toUpperCase()}!`\n'
// B's new feature depends on the existing greet feature, so the dependency must survive too.
const UPPER = [
  "import { greet } from './greet.js'",
  'export const upperGreet = (name) => greet(name).toUpperCase()',
  '',
].join('\n')
const CHECKS_BASE = [
  "import { greet } from './features/greet.js'",
  "import { count } from './features/count.js'",
  "import { features } from './registry.js'",
  "if (greet('ada') !== 'hello ada') throw new Error('existing feature greet broke')",
  "if (count([1, 2]) !== 2) throw new Error('existing feature count broke')",
  "if (!features.includes('greet') || !features.includes('count')) throw new Error('registry broke')",
  "console.log('baseline checks pass')",
  '',
].join('\n')
const CHECKS_SHOUT = [
  "import { shout } from './features/shout.js'",
  "import { features } from './registry.js'",
  "if (shout('hi') !== 'HI!') throw new Error('new feature shout broke')",
  "if (!features.includes('shout')) throw new Error('shout missing from the registry')",
  "console.log('shout checks pass')",
  '',
].join('\n')
const CHECKS_UPPER = [
  "import { upperGreet } from './features/upper.js'",
  "import { features } from './registry.js'",
  "if (upperGreet('ada') !== 'HELLO ADA') throw new Error('new feature upperGreet broke')",
  "if (!features.includes('upper')) throw new Error('upper missing from the registry')",
  "console.log('upper checks pass')",
  '',
].join('\n')
const ALL_CHECKS = ['checks.mjs', 'checks-shout.mjs', 'checks-upper.mjs']

const A_UNTRACKED = 'A untracked scratch, must survive\n'
const B_UNTRACKED = 'B untracked scratch, must survive\n'

const created: string[] = []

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

function exec(
  program: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = cleanEnv(),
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

/** A disposable folder; the name must never carry the zi-collab- worktree prefix. */
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zi-accept-'))
  created.push(dir)
  return dir
}

class Repo {
  constructor(readonly dir: string) {}

  async git(...args: string[]): Promise<string> {
    const { stdout } = await run('git', args, { cwd: this.dir, env: cleanEnv() })
    return stdout.trim()
  }

  write(path: string, content: string): this {
    const full = join(this.dir, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
    return this
  }

  read(path: string): string {
    return readFileSync(join(this.dir, path), 'utf8')
  }

  async commit(message: string): Promise<string> {
    await this.git('add', '-A')
    await this.git('commit', '-q', '-m', message)
    return this.git('rev-parse', 'HEAD')
  }
}

async function clone(from: string, name: string): Promise<Repo> {
  const dir = join(tempDir(), name)
  await run('git', ['clone', '--quiet', from, dir], { env: cleanEnv() })
  return new Repo(dir)
}

async function isAncestor(repo: Repo, ancestor: string, head: string): Promise<boolean> {
  try {
    await repo.git('merge-base', '--is-ancestor', ancestor, head)
    return true
  } catch {
    return false
  }
}

/** Runs a feature-check script with node; the features themselves prove their behaviour. */
const check = (repo: Repo, file: string) => exec(process.execPath, [file], repo.dir)

async function allChecksPass(repo: Repo, files: string[]): Promise<void> {
  for (const file of files) {
    const result = await check(repo, file)
    expect(result.status, `${file} in ${repo.dir}: ${result.out}`).toBe(0)
  }
}

let origin = ''
let maintainer: Repo
let devA: Repo
let devB: Repo
let basePhaseSha = ''
let shaA = ''
let shaB = ''
let phaseFinal = ''
let dirtyCount = ''

beforeAll(async () => {
  origin = join(tempDir(), 'origin.git')
  await run('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: cleanEnv() })
  maintainer = await clone(origin, 'maintainer')
  maintainer
    .write('package.json', PKG)
    .write('features/greet.js', GREET_V1)
    .write('features/count.js', COUNT_V1)
    .write('registry.js', REGISTRY_BASE)
    .write('checks.mjs', CHECKS_BASE)
  await maintainer.commit('baseline application')
  await maintainer.git('push', '-q', 'origin', 'main')
  await maintainer.git('checkout', '-q', '-b', PHASE)
  await maintainer.git('push', '-q', 'origin', PHASE)
  basePhaseSha = await maintainer.git('rev-parse', 'HEAD')
  devA = await clone(origin, 'devA')
  devB = await clone(origin, 'devB')
}, TIMEOUT)

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}, TIMEOUT)

describe('two-person integration acceptance', () => {
  it(
    'the baseline passes before any integration',
    async () => {
      const result = await check(devA, 'checks.mjs')
      expect(result.status, result.out).toBe(0)
      expect(result.out).toMatch(/baseline checks pass/)
    },
    TIMEOUT,
  )

  it(
    'Person A lands an existing-feature change and a new feature on the phase branch',
    async () => {
      await devA.git('checkout', '-q', '-b', 'a/1.0-shout', `origin/${PHASE}`)
      devA
        .write('features/greet.js', GREET_V2)
        .write('features/shout.js', SHOUT)
        .write('checks-shout.mjs', CHECKS_SHOUT)
        .write('registry.js', REGISTRY_A)
      shaA = await devA.commit('A: shout feature, greet hardening')
      await devA.git('push', '-q', 'origin', 'a/1.0-shout')
      // The reviewer validates against the LATEST target: the phase tip must be the merge base.
      await maintainer.git('fetch', '-q', 'origin')
      expect(await maintainer.git('merge-base', 'origin/a/1.0-shout', `origin/${PHASE}`)).toBe(
        basePhaseSha,
      )
      await maintainer.git('checkout', '-q', PHASE)
      await maintainer.git('merge', '-q', '--no-ff', '-m', 'merge A PR', 'origin/a/1.0-shout')
      await allChecksPass(maintainer, ['checks.mjs', 'checks-shout.mjs'])
      await maintainer.git('push', '-q', 'origin', PHASE)
    },
    TIMEOUT,
  )

  it(
    "Person B's PR is caught as stale, with the exact conflict predicted by the shipped tool",
    async () => {
      // B branched from the OLD phase tip, before A's merge: the classic concurrent PR.
      await devB.git('checkout', '-q', '-b', 'b/1.0-upper', basePhaseSha)
      devB
        .write('features/count.js', COUNT_V2)
        .write('features/upper.js', UPPER)
        .write('checks-upper.mjs', CHECKS_UPPER)
        .write('registry.js', REGISTRY_B)
      shaB = await devB.commit('B: upperGreet feature, count hardening')
      await devB.git('push', '-q', 'origin', 'b/1.0-upper')
      // Serialization evidence: the target moved, so B's branch no longer contains the tip.
      const result = await exec(process.execPath, [STATUS, PHASE], devB.dir)
      expect(result.status, result.out).toBe(1)
      expect(result.out).toMatch(/behind 2/)
      expect(result.out).toMatch(/registry\.js/)
      expect(result.out).toMatch(/conflicting lines:/)
      // Both sides of the conflict, as exact lines with git's markers (HEAD is B's side here).
      expect(result.out).toMatch(/<<<<<<< HEAD/)
      expect(result.out).toMatch(/: export const features = \['greet', 'count', 'upper'\]/)
      expect(result.out).toMatch(/: export const features = \['greet', 'count', 'shout'\]/)
      expect(result.out).toMatch(/>>>>>>>/)
      await devB.git('fetch', '-q', 'origin')
      expect(await devB.git('merge-base', 'HEAD', `origin/${PHASE}`)).not.toBe(
        await devB.git('rev-parse', `origin/${PHASE}`),
      )
    },
    TIMEOUT,
  )

  it(
    'Person B synchronizes without losing uncommitted or untracked work, keeping both features',
    async () => {
      devB.write('notes.txt', B_UNTRACKED)
      dirtyCount = `${COUNT_V2.trimEnd()} // wip\n`
      devB.write('features/count.js', dirtyCount)
      const merge = await exec('git', ['merge', `origin/${PHASE}`], devB.dir)
      expect(merge.status, merge.out).not.toBe(0)
      expect(await devB.git('diff', '--name-only', '--diff-filter=U')).toBe('registry.js')
      // Mid-conflict, nothing of B's own work is touched.
      expect(devB.read('features/count.js')).toBe(dirtyCount)
      expect(devB.read('notes.txt')).toBe(B_UNTRACKED)
      // The owner-approved smallest fix: neither implementation is discarded.
      devB.write('registry.js', REGISTRY_BOTH)
      await devB.git('add', 'registry.js')
      await devB.git('commit', '-q', '-m', 'merge the phase branch; keep both (owner-approved)')
      await allChecksPass(devB, ALL_CHECKS)
      // The uncommitted edit is still uncommitted; the untracked file is still untracked.
      // (Repo.git trims stdout, so the first line may lose the leading space of " M".)
      expect(await devB.git('status', '--porcelain')).toMatch(/^\s?M features\/count\.js$/m)
      expect(await devB.git('status', '--porcelain')).toMatch(/^\?\? notes\.txt$/m)
      await devB.git('push', '-q', 'origin', 'b/1.0-upper')
    },
    TIMEOUT,
  )

  it(
    'Person B integrates once fresh; the combined checks pass on the phase tip',
    async () => {
      await maintainer.git('fetch', '-q', 'origin')
      // Now the target is fresh: the phase tip is the merge base of B's branch.
      expect(await maintainer.git('merge-base', 'origin/b/1.0-upper', `origin/${PHASE}`)).toBe(
        await maintainer.git('rev-parse', `origin/${PHASE}`),
      )
      await maintainer.git('merge', '-q', '--no-ff', '-m', 'merge B PR', 'origin/b/1.0-upper')
      // Combined regression: the unchanged baseline checks still pass next to both new features.
      await allChecksPass(maintainer, ALL_CHECKS)
      await maintainer.git('push', '-q', 'origin', PHASE)
      phaseFinal = await maintainer.git('rev-parse', 'HEAD')
    },
    TIMEOUT,
  )

  it(
    'both developers synchronize and hold the complete integrated code',
    async () => {
      devA.write('wip-notes.txt', A_UNTRACKED)
      await devA.git('fetch', '-q', 'origin')
      await devA.git('merge', '-q', '--no-edit', `origin/${PHASE}`)
      await allChecksPass(devA, ALL_CHECKS)
      expect(devA.read('wip-notes.txt')).toBe(A_UNTRACKED)
      expect(await isAncestor(devA, phaseFinal, 'HEAD')).toBe(true)
      await devB.git('fetch', '-q', 'origin')
      await devB.git('merge', '-q', '--no-edit', `origin/${PHASE}`)
      await allChecksPass(devB, ALL_CHECKS)
      expect(await isAncestor(devB, phaseFinal, 'HEAD')).toBe(true)
      // B's dirty file and untracked file survived the whole journey.
      expect(devB.read('features/count.js')).toBe(dirtyCount)
      expect(devB.read('notes.txt')).toBe(B_UNTRACKED)
    },
    TIMEOUT,
  )

  it(
    'the release lands on the disposable main with both implementations and nothing lost',
    async () => {
      await maintainer.git('checkout', '-q', 'main')
      await maintainer.git(
        'merge',
        '-q',
        '--no-ff',
        '-m',
        'release: phase integration to main (owner authorization simulated)',
        `origin/${PHASE}`,
      )
      await allChecksPass(maintainer, ALL_CHECKS)
      await maintainer.git('push', '-q', 'origin', 'main')
      // Evidence from a completely fresh clone of the disposable origin.
      const fresh = await clone(origin, 'fresh')
      await allChecksPass(fresh, ALL_CHECKS)
      expect(fresh.read('registry.js')).toContain('shout')
      expect(fresh.read('registry.js')).toContain('upper')
      // No commit was lost, no history rewritten: every recorded sha is an ancestor of main.
      for (const sha of [basePhaseSha, shaA, shaB, phaseFinal]) {
        expect(await isAncestor(fresh, sha, 'origin/main'), sha).toBe(true)
      }
      // The developers' own branches were never rewritten or deleted on the origin.
      expect(await fresh.git('rev-parse', 'origin/a/1.0-shout')).toBe(shaA)
      expect(await isAncestor(fresh, shaB, 'origin/b/1.0-upper')).toBe(true)
      // Their local scratch work is still exactly in place.
      expect(devA.read('wip-notes.txt')).toBe(A_UNTRACKED)
      expect(devB.read('notes.txt')).toBe(B_UNTRACKED)
      expect(devB.read('features/count.js')).toBe(dirtyCount)
    },
    TIMEOUT,
  )
})
