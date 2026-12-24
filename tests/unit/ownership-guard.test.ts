/**
 * Ownership guard (scripts/check-ownership.mjs) and pre-push hook (.githooks/pre-push), package B-1.1.
 *
 * Every test works in its own small git repository in the OS temp folder, copied from one template whose main branch
 * and fake origin/phase-1/data-foundation ref hold the real team/OWNERSHIP.md. Nothing here touches the git state of
 * this clone. The tests run concurrently because each one waits mostly on git.
 */
import { execFile, spawn } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const run = promisify(execFile)

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARD = join(ROOT, 'scripts', 'check-ownership.mjs')
const HOOK = join(ROOT, '.githooks', 'pre-push')
// B-1.11: the hook also runs the secret scanner, so the clone needs it too.
const SECRETS = join(ROOT, 'scripts', 'check-secrets.mjs')
const PHASE = 'phase-1/data-foundation'
const ZERO = '0'.repeat(40)
const TIMEOUT = 120_000

const ENV_EXAMPLE = [
  '# Names only.',
  '',
  '# --- Owner ---',
  'PAYLOAD_SECRET=',
  '',
  '# --- A ---',
  '',
  '# --- B ---',
  '',
].join('\n')

const CODEOWNERS = [
  '# test copy',
  '/src/app/(frontend)/ @alice-a',
  '/src/server/queries/ @bob-b',
  '/team/OWNERSHIP.md @olivia-owner',
  '',
].join('\n')

const created: string[] = []
let template = ''

/** The environment of the test run, without anything that would point git or the guard somewhere else. */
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

/** Runs a program to the end, feeding it stdin, and keeps its exit code and both outputs. */
function exec(
  program: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  input = '',
): Promise<Result> {
  return new Promise((done, failed) => {
    const child = spawn(program, args, { cwd, env })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (out += chunk))
    child.on('error', failed)
    child.on('close', (status) => done({ status, out }))
    child.stdin.end(input)
  })
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zi-guard-'))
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

  guard(args: string[] = [], env: Record<string, string> = {}): Promise<Result> {
    return exec(process.execPath, [GUARD, ...args], this.dir, cleanEnv(env))
  }
}

/** A copy of the template: main and origin/phase-1/data-foundation hold the real ownership table. */
function makeRepo(): Repo {
  const dir = tempDir()
  cpSync(template, dir, { recursive: true })
  return new Repo(dir)
}

/** A repository with a branch cut from the phase branch that commits the given files. */
async function branchWith(name: string, files: Record<string, string>): Promise<Repo> {
  const repo = makeRepo()
  await repo.branch(name)
  for (const [path, content] of Object.entries(files)) repo.write(path, content)
  await repo.commit()
  return repo
}

/** A b/ branch whose phase branch gained a commit after the branch was cut, not yet merged into it. */
async function staleBranch(): Promise<Repo> {
  const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })
  await repo.git('checkout', '-q', 'main')
  repo.write('src/lib/other.ts')
  await repo.commit('other work on the phase branch')
  await repo.origin(PHASE)
  await repo.git('checkout', '-q', 'b/1.1-x')
  return repo
}

async function guardOn(
  name: string,
  files: Record<string, string>,
  args = [PHASE],
  env: Record<string, string> = {},
) {
  return (await branchWith(name, files)).guard(args, env)
}

const passes = (result: Result) => expect(result.status, result.out).toBe(0)
const fails = (result: Result) => expect(result.status, result.out).toBe(1)

beforeAll(async () => {
  template = tempDir()
  await run('git', ['init', '-q', '-b', 'main'], { cwd: template, env: cleanEnv() })
  const repo = new Repo(template)
  repo
    .write('team/OWNERSHIP.md', readFileSync(join(ROOT, 'team', 'OWNERSHIP.md'), 'utf8'))
    .write('.github/CODEOWNERS', CODEOWNERS)
    .write('.env.example', ENV_EXAMPLE)
    .write('package.json', '{}\n')
    .write('src/app/(frontend)/page.tsx')
    .write('src/server/queries/index.ts')
  await repo.commit('baseline')
  await repo.origin(PHASE)
}, TIMEOUT)

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true })
}, TIMEOUT)

describe.concurrent('ownership guard', () => {
  describe('rule 1: changed files come from the phase branch, the table too', () => {
    it(
      'reads team/OWNERSHIP.md from origin/<phase branch>, never from the working folder',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/app/(frontend)/page.tsx': 'changed\n' })
        // An uncommitted edit that would hand the route folder to B must change nothing.
        const table = readFileSync(join(repo.dir, 'team/OWNERSHIP.md'), 'utf8')
        const handedToB = table.replace(
          '| `src/app/(frontend)/` | A |',
          '| `src/app/(frontend)/` | B |',
        )
        expect(handedToB).not.toBe(table)
        repo.write('team/OWNERSHIP.md', handedToB)
        const result = await repo.guard([PHASE])
        fails(result)
        expect(result.out).toMatch(/src\/app\/\(frontend\)\/page\.tsx/)
      },
      TIMEOUT,
    )

    it(
      'counts a rename as a delete plus an add, so the old path is checked too',
      async () => {
        const repo = makeRepo()
        await repo.branch('b/1.1-x')
        mkdirSync(join(repo.dir, 'src/lib'), { recursive: true })
        await repo.git('mv', 'src/app/(frontend)/page.tsx', 'src/lib/page.tsx')
        await repo.commit('move')
        const result = await repo.guard([PHASE])
        fails(result)
        expect(result.out).toMatch(/A\s+src\/app\/\(frontend\)\/page\.tsx/)
        expect(result.out).toMatch(/B\s+src\/lib\/page\.tsx/)
      },
      TIMEOUT,
    )

    it(
      'passes a branch with no changes',
      async () => {
        const repo = makeRepo()
        await repo.branch('b/1.1-x')
        passes(await repo.guard([PHASE]))
      },
      TIMEOUT,
    )
  })

  describe('rule 2: the longest matching row wins', () => {
    it(
      "a file row inside B's folder (scripts/fx-fetch.ts is A's) beats the folder row",
      async () => {
        fails(await guardOn('b/1.1-x', { 'scripts/fx-fetch.ts': 'x\n' }))
        passes(await guardOn('b/1.1-x', { 'scripts/some-tool.ts': 'x\n' }))
      },
      TIMEOUT,
    )

    it(
      "B's file inside A's importers folder belongs to B",
      async () => {
        passes(
          await guardOn('b/1.13-reconcile', {
            'importers/zi_importers/migrate/reconcile.py': 'x\n',
          }),
        )
        fails(
          await guardOn('b/1.13-reconcile', { 'importers/zi_importers/migrate/clean.py': 'x\n' }),
        )
      },
      TIMEOUT,
    )
  })

  describe('rule 3: a path that no row covers fails every branch', () => {
    it(
      "fails with 'ask the owner', even on the owner's branch",
      async () => {
        for (const name of ['b/1.1-x', 'owner/tidy']) {
          const result = await guardOn(name, { 'notes-nobody-owns.txt': 'x\n' })
          fails(result)
          expect(result.out).toContain('ask the owner')
        }
      },
      TIMEOUT,
    )
  })

  describe('rule 4: a/ and b/ branches stay in their own lane', () => {
    it(
      "an a/ branch may not touch B's files, a b/ branch may not touch A's",
      async () => {
        fails(await guardOn('a/2.4-brand', { 'src/server/queries/index.ts': 'x\n' }))
        fails(await guardOn('b/2.6-watch', { 'src/features/hub/Hub.tsx': 'x\n' }))
        passes(await guardOn('a/2.4-brand', { 'src/features/brand-gallery/Card.tsx': 'x\n' }))
      },
      TIMEOUT,
    )

    it(
      "any other branch name fails with 'name your branch a/... or b/...'",
      async () => {
        const result = await guardOn('fix-login', { 'src/lib/x.ts': 'x\n' })
        fails(result)
        expect(result.out).toContain('name your branch a/... or b/...')
      },
      TIMEOUT,
    )

    it(
      "the owner's branch and a sync from an earlier phase branch are checked only against rule 3",
      async () => {
        const both = { 'src/server/queries/index.ts': 'x\n', 'src/features/hub/Hub.tsx': 'x\n' }
        passes(await guardOn('owner/fix', both))
        // A real earlier phase branch: origin/phase-0/old exists and holds the head commit.
        const real = await branchWith('phase-0/old', both)
        await real.origin('phase-0/old')
        passes(await real.guard([PHASE]))
      },
      TIMEOUT,
    )

    it(
      'a name that only looks like an earlier phase branch gets no sync trust',
      async () => {
        const both = { 'src/server/queries/index.ts': 'x\n', 'src/features/hub/Hub.tsx': 'x\n' }
        // Not phase-<n>/<name>.
        const fake = await guardOn('phase-0-x', both)
        fails(fake)
        expect(fake.out).toContain('name your branch a/... or b/...')
        // The right shape, but no origin/phase-0/old.
        const missing = await guardOn('phase-0/old', both)
        fails(missing)
        expect(missing.out).toContain('name your branch a/... or b/...')
        // origin/phase-0/old exists but does not hold the head commit.
        const ahead = await branchWith('phase-0/old', both)
        await ahead.origin('phase-0/old', 'HEAD~1')
        fails(await ahead.guard([PHASE]))
      },
      TIMEOUT,
    )

    it(
      'in GitHub Actions ZI_GUARD_BRANCH and ZI_PR_AUTHOR are ignored',
      async () => {
        const repo = await branchWith('whatever-is-checked-out', {
          'src/features/brand-gallery/Card.tsx': 'x\n',
        })
        const ci = {
          GITHUB_ACTIONS: 'true',
          GITHUB_HEAD_REF: 'a/2.4-brand',
          GITHUB_BASE_REF: PHASE,
        }
        const forged = await repo.guard([], { ...ci, ZI_PR_AUTHOR: 'alice-a' })
        fails(forged)
        expect(forged.out).toContain("the pull request's author is unknown")
        const event = join(tempDir(), 'event.json')
        writeFileSync(event, JSON.stringify({ pull_request: { user: { login: 'alice-a' } } }))
        passes(await repo.guard([], { ...ci, GITHUB_EVENT_PATH: event, ZI_PR_AUTHOR: 'bob-b' }))
        const lane = await repo.guard([], {
          ...ci,
          GITHUB_EVENT_PATH: event,
          ZI_GUARD_BRANCH: 'b/1.1-x',
        })
        passes(lane)
        expect(lane.out).toContain('branch a/2.4-brand')
      },
      TIMEOUT,
    )

    it(
      'uses the branch name the push hook hands over, not the checked-out branch',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/server/queries/index.ts': 'x\n' })
        passes(await repo.guard([PHASE]))
        fails(await repo.guard([PHASE], { ZI_GUARD_BRANCH: 'a/2.4-brand' }))
      },
      TIMEOUT,
    )

    it(
      "in the GitHub checks the pull request's author must be the CODEOWNERS name for the prefix",
      async () => {
        const repo = await branchWith('whatever-is-checked-out', {
          'src/features/brand-gallery/Card.tsx': 'x\n',
        })
        const ci = { GITHUB_HEAD_REF: 'a/2.4-brand', GITHUB_BASE_REF: PHASE }
        passes(await repo.guard([], { ...ci, ZI_PR_AUTHOR: 'alice-a' }))
        const wrong = await repo.guard([], { ...ci, ZI_PR_AUTHOR: 'bob-b' })
        fails(wrong)
        expect(wrong.out).toContain('CODEOWNERS')
      },
      TIMEOUT,
    )
  })

  describe('rule 5: generated and shared files', () => {
    it(
      'generated files are exempt from rule 4',
      async () => {
        passes(
          await guardOn('a/2.4-brand', {
            'src/payload-types.ts': 'x\n',
            'src/app/(payload)/admin/importMap.js': 'x\n',
            'src/features/brand-gallery/Card.tsx': 'x\n',
          }),
        )
        passes(await guardOn('a/2.4-deps', { 'pnpm-lock.yaml': 'x\n' }))
      },
      TIMEOUT,
    )

    it(
      'package.json and pnpm-lock.yaml change only on their own',
      async () => {
        passes(
          await guardOn('b/1.2-deps', { 'package.json': '{"a":1}\n', 'pnpm-lock.yaml': 'x\n' }),
        )
        fails(await guardOn('b/1.2-rules', { 'package.json': '{"a":1}\n', 'src/lib/x.ts': 'x\n' }))
        fails(await guardOn('b/1.2-rules', { 'pnpm-lock.yaml': 'x\n', 'src/lib/x.ts': 'x\n' }))
      },
      TIMEOUT,
    )

    it(
      "pnpm-workspace.yaml changes only alone and needs the owner's yes",
      async () => {
        const alone = await guardOn('b/1.2-workspace', { 'pnpm-workspace.yaml': 'x\n' })
        passes(alone)
        expect(alone.out).toContain("needs the owner's yes")
        fails(
          await guardOn('b/1.2-workspace', { 'pnpm-workspace.yaml': 'x\n', 'src/lib/x.ts': 'x\n' }),
        )
      },
      TIMEOUT,
    )

    it(
      ".env.example: names only, and only under the branch's own heading",
      async () => {
        const withLine = (heading: string, line: string) =>
          ENV_EXAMPLE.replace(`# --- ${heading} ---\n`, `# --- ${heading} ---\n${line}\n`)
        passes(await guardOn('a/2.8-fx', { '.env.example': withLine('A', 'FX_SOURCE=') }))
        passes(await guardOn('b/2.4-email', { '.env.example': withLine('B', 'EMAIL_FROM=') }))
        const value = await guardOn('a/2.8-fx', {
          '.env.example': withLine('A', 'FX_SOURCE=made-up-value'),
        })
        fails(value)
        expect(value.out).not.toContain('made-up-value')
        fails(await guardOn('b/2.4-email', { '.env.example': withLine('A', 'EMAIL_FROM=') }))
        fails(
          await guardOn('a/2.8-fx', {
            '.env.example': ENV_EXAMPLE.replace('PAYLOAD_SECRET=', 'PAYLOAD_KEY='),
          }),
        )
      },
      TIMEOUT,
    )

    it(
      '.env.example: a line starting with ++ or -- or an injected heading cannot shift the lane',
      async () => {
        const withLine = (heading: string, line: string) =>
          ENV_EXAMPLE.replace(`# --- ${heading} ---\n`, `# --- ${heading} ---\n${line}\n`)
        // '++NAME=' under A's heading, from a b/ branch.
        fails(await guardOn('b/2.4-email', { '.env.example': withLine('A', '++EMAIL_FROM=') }))
        // An A heading injected at the end of B's block, with and without '++' padding after it.
        fails(
          await guardOn('a/2.8-fx', {
            '.env.example': `${ENV_EXAMPLE}# --- A ---\n++PAD=\nFX_SOURCE=\n`,
          }),
        )
        fails(
          await guardOn('a/2.8-fx', { '.env.example': `${ENV_EXAMPLE}# --- A ---\nFX_SOURCE=\n` }),
        )
        // A removed Owner line that starts with '--'.
        const repo = makeRepo()
        repo.write(
          '.env.example',
          ENV_EXAMPLE.replace('PAYLOAD_SECRET=\n', 'PAYLOAD_SECRET=\n--OWNER_NOTE\n'),
        )
        await repo.commit('owner line')
        await repo.origin(PHASE)
        await repo.branch('a/2.8-fx')
        repo.write('.env.example', withLine('A', 'FX_SOURCE='))
        await repo.commit()
        fails(await repo.guard([PHASE]))
      },
      TIMEOUT,
    )

    it(
      '.env.example: an added line is blank, a plain comment or NAME= and nothing else',
      async () => {
        const withLine = (line: string) =>
          ENV_EXAMPLE.replace('# --- B ---\n', `# --- B ---\n${line}\n`)
        const secret = 'made-up-value-7'
        for (const line of [
          `KEY: ${secret}`,
          `# KEY=${secret}`,
          `++KEY=${secret}`,
          `export KEY=${secret}`,
        ]) {
          const result = await guardOn('b/2.4-email', { '.env.example': withLine(line) })
          fails(result)
          expect(result.out).not.toContain(secret)
        }
        for (const line of ['KEY=', 'export KEY=', '# plain comment', '']) {
          passes(await guardOn('b/2.4-email', { '.env.example': withLine(line) }))
        }
      },
      TIMEOUT,
    )

    it(
      '.env.example: comments in the Owner block style pass; a comment that holds an assignment, or a bare CR, does not',
      async () => {
        const withLine = (line: string) =>
          ENV_EXAMPLE.replace('# --- B ---\n', `# --- B ---\n${line}\n`)
        const secret = 'made-up-value-8'
        for (const line of [
          '# 9. Email service: the API key from the provider',
          '# See https://resend.com/docs',
          '# Your main database: a database on 127.0.0.1',
        ]) {
          passes(await guardOn('b/2.4-email', { '.env.example': withLine(line) }))
        }
        for (const line of [
          `# KEY: ${secret}`,
          `#EMAIL_KEY=${secret}`,
          `# old value was EMAIL_KEY=${secret}`,
          `# note\r9=${secret}`,
          `# note\r# --- A ---\rFX_SOURCE=`,
        ]) {
          const result = await guardOn('b/2.4-email', { '.env.example': withLine(line) })
          fails(result)
          expect(result.out).not.toContain(secret)
          expect(result.out).not.toContain('Error')
        }
        const named = await guardOn('b/2.4-email', { '.env.example': withLine(`KEY: ${secret}`) })
        fails(named)
        expect(named.out).toContain('line 9 (KEY) is not a blank line')
      },
      TIMEOUT,
    )

    it(
      "team/OWNERSHIP.md: own tiny pull request, B or the owner only, needs the owner's yes",
      async () => {
        const table = readFileSync(join(ROOT, 'team', 'OWNERSHIP.md'), 'utf8')
        const changed = { 'team/OWNERSHIP.md': `${table}\n` }
        const alone = await guardOn('b/1.1-row', changed)
        passes(alone)
        expect(alone.out).toContain("needs the owner's yes")
        fails(await guardOn('a/1.3-row', changed))
        fails(await guardOn('b/1.1-row', { ...changed, 'src/lib/x.ts': 'x\n' }))
      },
      TIMEOUT,
    )
  })

  describe('the default phase branch', () => {
    it(
      'finds the phase branch the branch was cut from, by itself',
      async () => {
        const result = await (await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })).guard()
        passes(result)
        expect(result.out).toContain(`origin/${PHASE}`)
      },
      TIMEOUT,
    )

    it(
      'takes the highest-numbered phase branch that is an ancestor of HEAD',
      async () => {
        const repo = makeRepo()
        repo.write('src/lib/later.ts')
        await repo.commit('later phase work')
        await repo.origin('phase-2/page-parity')
        // phase-9 exists but is not an ancestor of the branch, so it is not the one.
        await repo.branch('side')
        repo.write('src/lib/side.ts')
        await repo.commit('side')
        await repo.origin('phase-9/elsewhere')
        await repo.git('checkout', '-q', 'main')
        await repo.branch('b/2.6-watch')
        repo.write('src/lib/x.ts')
        await repo.commit()
        const result = await repo.guard()
        passes(result)
        expect(result.out).toContain('origin/phase-2/page-parity')
      },
      TIMEOUT,
    )

    it(
      'the first argument wins, then ZI_PHASE_BRANCH, then GITHUB_BASE_REF',
      async () => {
        const repo = makeRepo()
        await repo.origin('phase-2/page-parity')
        await repo.branch('b/2.6-watch')
        repo.write('src/lib/x.ts')
        await repo.commit()
        expect(
          (await repo.guard([PHASE], { ZI_PHASE_BRANCH: 'phase-2/page-parity' })).out,
        ).toContain(`origin/${PHASE}`)
        expect(
          (await repo.guard([], { ZI_PHASE_BRANCH: PHASE, GITHUB_BASE_REF: 'phase-2/page-parity' }))
            .out,
        ).toContain(`origin/${PHASE}`)
      },
      TIMEOUT,
    )

    it(
      'stops and prints how to name it when no phase branch is found',
      async () => {
        const repo = makeRepo()
        await repo.git('update-ref', '-d', `refs/remotes/origin/${PHASE}`)
        await repo.branch('b/1.1-x')
        repo.write('src/lib/x.ts')
        await repo.commit()
        const result = await repo.guard()
        expect(result.status, result.out).toBe(2)
        expect(result.out).toContain('pnpm check:ownership <phase branch>')
      },
      TIMEOUT,
    )

    it(
      'prints the way out when the phase branch moved on since the last merge',
      async () => {
        const repo = await staleBranch()
        const result = await repo.guard()
        expect(result.status, result.out).toBe(2)
        expect(result.out).toContain(
          `run: git fetch origin && git merge origin/${PHASE}, then push again`,
        )
      },
      TIMEOUT,
    )

    it(
      'prints the way out when an earlier phase branch cannot be compared',
      async () => {
        const repo = await branchWith('phase-0/old', { 'src/lib/x.ts': 'x\n' })
        const blob = await repo.git('hash-object', '-w', 'package.json')
        await repo.origin('phase-0/old', blob)
        const result = await repo.guard([PHASE])
        expect(result.status, result.out).toBe(2)
        expect(result.out).toContain('run: git fetch origin, then try again')
      },
      TIMEOUT,
    )
  })

  describe('real paths with brackets and parentheses', () => {
    it(
      'reads them literally and finds the owners A and B',
      async () => {
        const result = await guardOn('owner/real-paths', {
          'src/app/(frontend)/layout.tsx': 'x\n',
          'src/app/(payload)/admin/[[...segments]]/page.tsx': 'x\n',
        })
        passes(result)
        expect(result.out).toMatch(/\bA\s+src\/app\/\(frontend\)\/layout\.tsx/)
        expect(result.out).toMatch(
          /\bB\s+src\/app\/\(payload\)\/admin\/\[\[\.\.\.segments\]\]\/page\.tsx/,
        )
      },
      TIMEOUT,
    )
  })

  describe('the pre-push hook, fed the lines git would give it', () => {
    it(
      'refuses a push to main',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [
          `refs/heads/b/1.1-x ${sha} refs/heads/main ${await repo.git('rev-parse', 'main')}`,
        ])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('never push to main')
      },
      TIMEOUT,
    )

    it(
      'refuses a push to a phase- branch',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })
        const sha = await repo.git('rev-parse', 'HEAD')
        const remote = await repo.git('rev-parse', `origin/${PHASE}`)
        const result = await prePush(repo, [
          `refs/heads/b/1.1-x ${sha} refs/heads/${PHASE} ${remote}`,
        ])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('reviewed pull request')
      },
      TIMEOUT,
    )

    it(
      "refuses a push from an a/ branch that touches B's files",
      async () => {
        const repo = await branchWith('a/2.4-brand', { 'src/server/queries/index.ts': 'x\n' })
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [
          `refs/heads/a/2.4-brand ${sha} refs/heads/a/2.4-brand ${ZERO}`,
        ])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('src/server/queries/index.ts')
        expect(result.out).toContain('ownership guard failed')
      },
      TIMEOUT,
    )

    it(
      "refuses a push from a branch named fix-login with 'name your branch a/... or b/...'",
      async () => {
        const repo = await branchWith('fix-login', { 'src/lib/x.ts': 'x\n' })
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [
          `refs/heads/fix-login ${sha} refs/heads/fix-login ${ZERO}`,
        ])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('name your branch a/... or b/...')
      },
      TIMEOUT,
    )

    it(
      'refuses a push that is not a fast-forward',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })
        const old = await repo.git('rev-parse', 'HEAD')
        // A rewritten branch: a new commit on the parent of the one already pushed.
        await repo.git('checkout', '-q', '-b', 'b/1.1-rewritten', 'HEAD~1')
        repo.write('src/lib/y.ts')
        const sha = await repo.commit()
        const result = await prePush(repo, [
          `refs/heads/b/1.1-rewritten ${sha} refs/heads/b/1.1-x ${old}`,
        ])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('not a fast-forward')
      },
      TIMEOUT,
    )

    it(
      'when the phase branch moved on, refuses and prints the way out',
      async () => {
        const repo = await staleBranch()
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [`refs/heads/b/1.1-x ${sha} refs/heads/b/1.1-x ${ZERO}`])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain(
          'pre-push: refused: the ownership guard could not check b/1.1-x',
        )
        expect(result.out).toContain(
          'run: git fetch origin && git merge origin/<phase branch>, then push again',
        )
      },
      TIMEOUT,
    )

    it(
      'lets a b/ branch that stays in its lane through',
      async () => {
        const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': 'x\n' })
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [`refs/heads/b/1.1-x ${sha} refs/heads/b/1.1-x ${ZERO}`])
        expect(result.status, result.out).toBe(0)
      },
      TIMEOUT,
    )

    it(
      'B-1.11: refuses a push when a tracked file holds a secret, without printing it',
      async () => {
        // Built at run time: a remote address with a password never sits in this file as one string.
        const secret = ['not', 'real', 'pw', '7'].join('-')
        const address = ['postgres', '://zi_user:', secret, '@', 'db.render.com', ':5432/zi'].join('')
        const repo = await branchWith('b/1.1-x', { 'src/lib/x.ts': `export const db = '${address}'\n` })
        const sha = await repo.git('rev-parse', 'HEAD')
        const result = await prePush(repo, [`refs/heads/b/1.1-x ${sha} refs/heads/b/1.1-x ${ZERO}`])
        expect(result.status, result.out).not.toBe(0)
        expect(result.out).toContain('check:secrets found something')
        expect(result.out).not.toContain(secret)
      },
      TIMEOUT,
    )
  })
})

/** Git for Windows keeps sh.exe next to git; elsewhere sh is on PATH. */
async function findSh(): Promise<string> {
  if (process.platform !== 'win32') return 'sh'
  const { stdout } = await run('git', ['--exec-path'])
  const gitRoot = resolve(stdout.trim(), '..', '..', '..')
  for (const candidate of [join(gitRoot, 'bin', 'sh.exe'), join(gitRoot, 'usr', 'bin', 'sh.exe')]) {
    if (existsSync(candidate)) return candidate
  }
  return 'sh'
}

/** Runs the hook as git would: remote name and address as arguments, one line per pushed ref on stdin. */
async function prePush(repo: Repo, lines: string[]): Promise<Result> {
  // The hook and the guard sit in the clone as untracked files, as they would after a checkout.
  for (const [from, to] of [
    [HOOK, '.githooks/pre-push'],
    [GUARD, 'scripts/check-ownership.mjs'],
    [SECRETS, 'scripts/check-secrets.mjs'],
  ]) {
    mkdirSync(dirname(join(repo.dir, to)), { recursive: true })
    copyFileSync(from, join(repo.dir, to))
  }
  const input = lines.map((line) => `${line}\n`).join('')
  return exec(
    await findSh(),
    ['.githooks/pre-push', 'origin', 'https://example.com/zi.git'],
    repo.dir,
    cleanEnv(),
    input,
  )
}
