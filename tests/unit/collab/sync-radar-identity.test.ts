/**
 * The sync radar on a runner without a git identity (branch b/collab-radar-fix).
 *
 * On 2026-12-25 every sync-radar run on GitHub failed with exit 2:
 * "collab-radar could not check: the merge of origin/phase-1/data-foundation failed for a
 * reason other than content conflicts". The runner has no user.name/user.email anywhere, and
 * `git merge --no-commit --no-ff` refuses to start without a committer identity (exit 128,
 * "Committer identity unknown") even though it would never commit. A simulation whose answer
 * is "Already up to date" never reaches that check, which is why the integration radar's
 * first runs passed. This test runs the radar exactly as the runner does: no GIT_* variables
 * and an empty global and system git configuration.
 */
import { spawn } from 'node:child_process'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { afterAll, expect, it } from 'vitest'

const run = promisify(execFile)

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const RADAR = join(ROOT, 'scripts', 'collab-radar.mjs')
const PHASE = 'phase-1/data-foundation'
const TIMEOUT = 120_000

const created: string[] = []

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}, TIMEOUT)

/**
 * The environment of a GitHub runner: no GIT_*, ZI_* or GITHUB_* variables of this machine,
 * no author or committer variables, and git pointed at an empty global and system
 * configuration so the developer machine's own user.name/user.email cannot leak in.
 */
function runnerEnv(emptyConfig: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(GIT_|ZI_|GITHUB_)/i.test(key)) env[key] = value
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_SYSTEM: emptyConfig,
    NODE_ENV: 'test',
    ...extra,
  }
}

/** Identity for the commits that BUILD the fixture; the radar itself never gets one. */
const fixtureIdentity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']

it(
  'sync mode simulates a real merge on a runner that has no git identity',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zi-radar-ident-'))
    created.push(dir)
    const emptyConfig = join(dir, 'empty-gitconfig')
    writeFileSync(emptyConfig, '')
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    const env = runnerEnv(emptyConfig, {})
    const git = (...args: string[]) =>
      run('git', [...fixtureIdentity, ...args], { cwd: repo, env })

    // A phase branch and one b/ branch, each one commit past their common base, touching
    // different files: the radar's next-merge simulation must do a REAL merge (not
    // "Already up to date"), which is the case that needs a committer identity.
    await run('git', ['init', '-q', '-b', 'main'], { cwd: repo, env })
    writeFileSync(join(repo, 'base.md'), 'base\n')
    await git('add', '-A')
    await git('commit', '-q', '-m', 'baseline')
    await git('checkout', '-q', '-b', 'b/1.1-x')
    writeFileSync(join(repo, 'b-file.md'), 'mine\n')
    await git('add', '-A')
    await git('commit', '-q', '-m', 'b work in flight')
    await git('update-ref', 'refs/remotes/origin/b/1.1-x', 'HEAD')
    await git('checkout', '-q', 'main')
    writeFileSync(join(repo, 'a-file.md'), 'theirs\n')
    await git('add', '-A')
    await git('commit', '-q', '-m', 'phase moved on')
    await git('update-ref', `refs/remotes/origin/${PHASE}`, 'HEAD')

    const summary = join(dir, 'summary.md')
    const result = await new Promise<{ status: number | null; out: string }>(
      (done, failed) => {
        const child = spawn(
          process.execPath,
          [RADAR, 'sync', PHASE],
          { cwd: repo, env: runnerEnv(emptyConfig, { GITHUB_STEP_SUMMARY: summary }) },
        )
        let out = ''
        child.stdout.on('data', (chunk) => (out += chunk))
        child.stderr.on('data', (chunk) => (out += chunk))
        child.on('error', failed)
        child.on('close', (status) => done({ status, out }))
        child.stdin.end()
      },
    )

    expect(result.status, result.out).toBe(0)
    expect(result.out).not.toMatch(/could not check/)
    const report = readFileSync(summary, 'utf8')
    expect(report).toMatch(/`b\/1\.1-x` \| 1 \| 1 \| clean/)
  },
  TIMEOUT,
)
