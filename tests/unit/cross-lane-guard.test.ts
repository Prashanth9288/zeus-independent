/**
 * Cross-lane pull requests (package B-1.11, owner's request of 29 Dec 2026): either person may open a pull request
 * from either branch family (a/... or b/...), and may change the other person's files only as delegated work that the
 * other person approves. Five things stay apart and each is tested here:
 *
 *   1. who opened the pull request (its author, matched to Person A or B through .github/CODEOWNERS);
 *   2. which branch family it comes from (a/ or b/: only the name, and the target rule of pr-target.yml);
 *   3. who owns each changed file (team/OWNERSHIP.md on the phase branch, longest row wins);
 *   4. delegated work (a 'Delegated by: <A|B>' line in the pull request);
 *   5. where it may go (a/ and b/ only into a phase branch; owner/release-* into main).
 *
 * The guard (scripts/check-ownership.mjs) runs as the GitHub checks would run it, against a small git repository in
 * the OS temp folder and a fake GitHub API on 127.0.0.1 that serves the pull request's reviews. The target rule is the
 * shell step of .github/workflows/pr-target.yml, run as it is written. Nothing touches this clone or GitHub.
 */
import { execFile, spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const run = promisify(execFile)

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARD = join(ROOT, 'scripts', 'check-ownership.mjs')
const PR_TARGET = join(ROOT, '.github', 'workflows', 'pr-target.yml')
const TEMPLATE_MD = join(ROOT, '.github', 'pull_request_template.md')
const PHASE = 'phase-1/data-foundation'
const TIMEOUT = 120_000

// Made-up GitHub names: Person A is alice-a, Person B is bob-b (the same shape as the real .github/CODEOWNERS).
const ALICE = 'alice-a'
const BOB = 'bob-b'
const CODEOWNERS = [
  '# test copy',
  '/src/app/(frontend)/ @alice-a',
  '/src/server/queries/ @bob-b',
  '/team/OWNERSHIP.md @bob-b',
  '',
].join('\n')

// .env.example (shared): each person adds names only under their own heading.
const ENV_EXAMPLE = ['# Names only.', '', '# --- A ---', '', '# --- B ---', ''].join('\n')
const ENV_WITH_B_NAME = [
  '# Names only.',
  '',
  '# --- A ---',
  '',
  '# --- B ---',
  'ZI_B_NEW=',
  '',
].join('\n')

// One file of each person, by the real team/OWNERSHIP.md.
const A_FILE = 'src/features/brand-gallery/Card.tsx'
const B_FILE = 'src/server/queries/index.ts'

const created: string[] = []
let template = ''
let api: Server
let apiUrl = ''
const reviewsByPr = new Map<number, Review[]>()
const tokensSeen: string[] = []
let nextPr = 100

type Review = { user: { login: string }; state: string; commit_id: string }
type Result = { status: number | null; out: string }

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

function exec(
  program: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Result> {
  return new Promise((done, failed) => {
    // No stdin: nothing here reads it, and writing to a child that already exited raises EPIPE on Linux.
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (out += chunk))
    child.on('error', failed)
    child.on('close', (status) => done({ status, out }))
  })
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zi-cross-'))
  created.push(dir)
  return dir
}

async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd: dir, env: cleanEnv() })
  return stdout.trim()
}

function write(dir: string, path: string, content = `${path}\n`): void {
  const full = join(dir, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

type Pr = {
  author: string
  branch: string
  files: string[]
  base?: string
  body?: string
  reviews?: (sha: string) => Review[]
  /** Exact new content for some of the files (the others get a changed line). */
  contents?: Record<string, string>
}

type Opened = { dir: string; sha: string; number: number; event: string }

/** A pull request: a branch cut from the phase branch that changes the files, its event payload and its reviews. */
async function open(pr: Pr): Promise<Opened> {
  const dir = tempDir()
  cpSync(template, dir, { recursive: true })
  await git(dir, 'checkout', '-q', '-b', pr.branch)
  for (const path of pr.files) write(dir, path, pr.contents?.[path] ?? `${path} changed\n`)
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-q', '-m', 'change')
  const sha = await git(dir, 'rev-parse', 'HEAD')
  const number = nextPr++
  reviewsByPr.set(number, pr.reviews ? pr.reviews(sha) : [])
  const event = join(tempDir(), 'event.json')
  writeFileSync(
    event,
    JSON.stringify({
      pull_request: {
        number,
        user: { login: pr.author },
        head: { ref: pr.branch, sha },
        base: { ref: pr.base ?? PHASE },
        body: pr.body ?? null,
      },
    }),
  )
  return { dir, sha, number, event }
}

/** The environment of a GitHub run for this pull request ('review' leaves out GITHUB_HEAD_REF/BASE_REF, as a review event does). */
function actionsEnv(
  pr: Opened,
  shape: 'pull_request' | 'review',
  pull: Pr,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_PATH: pr.event,
    GITHUB_REPOSITORY: 'zi/test',
    GITHUB_API_URL: apiUrl,
    GITHUB_TOKEN: 'test-token-not-real',
    ...(shape === 'pull_request'
      ? { GITHUB_HEAD_REF: pull.branch, GITHUB_BASE_REF: pull.base ?? PHASE }
      : {}),
    ...extra,
  }
}

/** The ownership step of the checks job: `pnpm check:ownership`. */
async function checksJob(pull: Pr, extra: Record<string, string> = {}): Promise<Result> {
  const pr = await open(pull)
  return exec(
    process.execPath,
    [GUARD],
    pr.dir,
    cleanEnv(actionsEnv(pr, 'pull_request', pull, extra)),
  )
}

/** The cross-lane step of the pr-target job: `node scripts/check-ownership.mjs --reviews`, on a pull request or review event. */
async function reviewStep(
  pull: Pr,
  shape: 'pull_request' | 'review' = 'pull_request',
  extra: Record<string, string> = {},
): Promise<Result> {
  const pr = await open(pull)
  return exec(
    process.execPath,
    [GUARD, '--reviews'],
    pr.dir,
    cleanEnv(actionsEnv(pr, shape, pull, extra)),
  )
}

/** The guard as the pre-push hook runs it on a person's computer. */
async function localRun(pull: Pr, extra: Record<string, string> = {}): Promise<Result> {
  const pr = await open(pull)
  return exec(
    process.execPath,
    [GUARD, PHASE],
    pr.dir,
    cleanEnv({ ZI_GUARD_BRANCH: pull.branch, ZI_GUARD_HEAD: pr.sha, ...extra }),
  )
}

const approvedBy = (login: string) => (sha: string) => [
  { user: { login }, state: 'APPROVED', commit_id: sha },
]

const passes = (result: Result) => expect(result.status, result.out).toBe(0)
const fails = (result: Result) => expect(result.status, result.out).toBe(1)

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

/** The shell script of one step of pr-target.yml, exactly as written (the lines under `run: |`). */
function stepScript(name: string): string {
  const lines = readFileSync(PR_TARGET, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`)
  expect(start, `step "${name}" in pr-target.yml`).toBeGreaterThan(-1)
  const runAt = lines.findIndex((line, i) => i > start && /^\s*run: \|\s*$/.test(line))
  const indent = (line: string) => line.length - line.trimStart().length
  const body: string[] = []
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && indent(line) <= indent(lines[runAt])) break
    body.push(line)
  }
  const strip = Math.min(...body.filter((l) => l.trim()).map(indent))
  return body.map((line) => line.slice(strip)).join('\n')
}

const TARGET_STEP = 'A developer branch may only target a phase branch'

async function target(head: string, base: string): Promise<Result> {
  const dir = tempDir()
  const script = join(dir, 'target.sh')
  writeFileSync(script, stepScript(TARGET_STEP))
  return exec(await findSh(), [script], dir, cleanEnv({ HEAD: head, BASE: base }))
}

beforeAll(async () => {
  api = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const match = /^\/repos\/zi\/test\/pulls\/(\d+)\/reviews$/.exec(url.pathname)
    tokensSeen.push(String(request.headers.authorization ?? ''))
    if (!match || !reviewsByPr.has(Number(match[1]))) {
      response.writeHead(404).end('{}')
      return
    }
    const all = reviewsByPr.get(Number(match[1])) ?? []
    const perPage = Number(url.searchParams.get('per_page') ?? 30)
    const page = Number(url.searchParams.get('page') ?? 1)
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(all.slice((page - 1) * perPage, page * perPage)))
  })
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done))
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`

  template = tempDir()
  await run('git', ['init', '-q', '-b', 'main'], { cwd: template, env: cleanEnv() })
  write(template, 'team/OWNERSHIP.md', readFileSync(join(ROOT, 'team', 'OWNERSHIP.md'), 'utf8'))
  write(template, '.github/CODEOWNERS', CODEOWNERS)
  write(template, A_FILE)
  write(template, B_FILE)
  write(template, '.env.example', ENV_EXAMPLE)
  await git(template, 'add', '-A')
  await git(template, 'commit', '-q', '-m', 'baseline')
  await git(template, 'update-ref', `refs/remotes/origin/${PHASE}`, 'HEAD')
  await git(template, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
}, TIMEOUT)

afterAll(async () => {
  await new Promise<void>((done) => api.close(() => done()))
  for (const dir of created) rmSync(dir, { recursive: true, force: true })
}, TIMEOUT)

const PEOPLE = [
  { person: 'A', login: ALICE, own: A_FILE, other: B_FILE, otherPerson: 'B', otherLogin: BOB },
  { person: 'B', login: BOB, own: B_FILE, other: A_FILE, otherPerson: 'A', otherLogin: ALICE },
] as const
const FAMILIES = ['a/9.1-task', 'b/9.1-task'] as const

describe.concurrent('cross-lane pull requests', () => {
  describe('author x branch family x target', () => {
    for (const author of PEOPLE) {
      for (const branch of FAMILIES) {
        it(
          `Person ${author.person} from ${branch.slice(0, 2)}* into the phase branch passes, into main fails`,
          async () => {
            passes(await target(branch, PHASE))
            const main = await target(branch, 'main')
            fails(main)
            expect(main.out).toContain('never main')
            // The ownership side: the author's own files pass from either family, in both GitHub steps.
            const own = { author: author.login, branch, files: [author.own] }
            passes(await checksJob(own))
            passes(await reviewStep(own))
          },
          TIMEOUT,
        )
      }
    }

    it(
      'owner/release-* into main passes the target rule, and the guard checks it against rule 3 only',
      async () => {
        passes(await target('owner/release-2026-12-29', 'main'))
        passes(
          await checksJob({
            author: BOB,
            branch: 'owner/release-2026-12-29',
            base: 'main',
            files: [A_FILE, B_FILE],
          }),
        )
      },
      TIMEOUT,
    )

    it(
      'the target step reads both branch names from the event, so it works on a review event too',
      () => {
        const text = readFileSync(PR_TARGET, 'utf8')
        expect(text).toMatch(/pull_request_review:\s*\n\s*types: \[submitted, edited, dismissed\]/)
        expect(text).toContain('HEAD: ${{ github.event.pull_request.head.ref }}')
        expect(text).toContain('BASE: ${{ github.event.pull_request.base.ref }}')
        expect(text).not.toContain('github.head_ref')
        expect(text).not.toContain('github.base_ref')
      },
      TIMEOUT,
    )

    it(
      'the cross-lane step runs the guard with --reviews, only for a/ and b/ heads, with read-only rights',
      () => {
        const text = readFileSync(PR_TARGET, 'utf8')
        expect(text).toContain('node scripts/check-ownership.mjs --reviews')
        expect(text).toContain(
          "if: startsWith(github.event.pull_request.head.ref, 'a/') || startsWith(github.event.pull_request.head.ref, 'b/')",
        )
        expect(text).toMatch(/permissions:\s*\n\s*contents: read\s*\n\s*pull-requests: read/)
        expect(text).not.toMatch(/: write/)
      },
      TIMEOUT,
    )
  })

  describe("the other person's files", () => {
    for (const author of PEOPLE) {
      for (const branch of FAMILIES) {
        it(
          `Person ${author.person} from ${branch.slice(0, 2)}* may not change Person ${author.otherPerson}'s file without delegation`,
          async () => {
            const pull = { author: author.login, branch, files: [author.other] }
            const checks = await checksJob(pull)
            fails(checks)
            expect(checks.out).toContain(`Person ${author.otherPerson}'s file`)
            expect(checks.out).toContain(`Delegated by: ${author.otherPerson}`)
            fails(await reviewStep(pull))
          },
          TIMEOUT,
        )

        it(
          `Person ${author.person} from ${branch.slice(0, 2)}*: delegated by ${author.otherPerson} fails without ${author.otherPerson}'s approval and passes with it`,
          async () => {
            const body = `## 8. Delegated work\n\nDelegated by: ${author.otherPerson} (${author.otherPerson}-9.1)\n`
            const pull = { author: author.login, branch, files: [author.other, author.own], body }
            // The checks job accepts the declaration and leaves the approval to pr-target.
            const checks = await checksJob(pull)
            passes(checks)
            expect(checks.out).toContain(`needs ${author.otherLogin}'s approving review`)
            // pr-target: no review yet.
            const none = await reviewStep(pull)
            fails(none)
            expect(none.out).toContain(`no approving review from ${author.otherLogin}`)
            // pr-target: the owner approved the latest commit, on a pull request event and on a review event.
            const approved = { ...pull, reviews: approvedBy(author.otherLogin) }
            passes(await reviewStep(approved))
            passes(await reviewStep(approved, 'review'))
          },
          TIMEOUT,
        )
      }
    }

    it(
      "opening from the other family never moves ownership: Person A on a b/ branch still needs B for B's files",
      async () => {
        const pull = { author: ALICE, branch: 'b/2.5-delegated', files: [B_FILE] }
        const result = await checksJob(pull)
        fails(result)
        expect(result.out).toContain("Person B's file")
        // And Person B on a b/ branch may not touch A's files without A.
        fails(await checksJob({ author: BOB, branch: 'b/2.5-x', files: [A_FILE] }))
      },
      TIMEOUT,
    )

    it(
      "only the file owner's own approval of the latest commit counts",
      async () => {
        const body = 'Delegated by: B (B-2.5)'
        const pull = { author: ALICE, branch: 'a/2.5-x', files: [B_FILE], body }
        // Someone else approved.
        fails(await reviewStep({ ...pull, reviews: approvedBy('carol-c') }))
        // The author approved (GitHub refuses this, the guard does too).
        fails(await reviewStep({ ...pull, reviews: approvedBy(ALICE) }))
        // The owner approved an earlier commit.
        const stale = await reviewStep({
          ...pull,
          reviews: () => [{ user: { login: BOB }, state: 'APPROVED', commit_id: 'f'.repeat(40) }],
        })
        fails(stale)
        expect(stale.out).toContain('an earlier commit')
        // The owner approved, then asked for changes.
        fails(
          await reviewStep({
            ...pull,
            reviews: (sha) => [
              { user: { login: BOB }, state: 'APPROVED', commit_id: sha },
              { user: { login: BOB }, state: 'CHANGES_REQUESTED', commit_id: sha },
            ],
          }),
        )
        // The approval was dismissed.
        fails(
          await reviewStep({
            ...pull,
            reviews: (sha) => [
              { user: { login: BOB }, state: 'APPROVED', commit_id: sha },
              { user: { login: BOB }, state: 'DISMISSED', commit_id: sha },
            ],
          }),
        )
        // A comment after the approval leaves the approval standing; the login is compared without case.
        passes(
          await reviewStep({
            ...pull,
            reviews: (sha) => [
              { user: { login: 'Bob-B' }, state: 'APPROVED', commit_id: sha },
              { user: { login: BOB }, state: 'COMMENTED', commit_id: sha },
            ],
          }),
        )
      },
      TIMEOUT,
    )

    it(
      'reads every page of reviews',
      async () => {
        const body = 'Delegated by: B'
        const result = await reviewStep({
          author: ALICE,
          branch: 'a/2.5-x',
          files: [B_FILE],
          body,
          reviews: (sha) => [
            ...Array.from({ length: 150 }, () => ({
              user: { login: 'carol-c' },
              state: 'COMMENTED',
              commit_id: sha,
            })),
            { user: { login: BOB }, state: 'APPROVED', commit_id: sha },
          ],
        })
        passes(result)
        expect(tokensSeen).toContain('Bearer test-token-not-real')
        expect(result.out).not.toContain('test-token-not-real')
      },
      TIMEOUT,
    )

    it(
      'the delegation must name the owner of the files, outside an HTML comment',
      async () => {
        const base = { author: ALICE, branch: 'a/2.5-x', files: [B_FILE], reviews: approvedBy(BOB) }
        // Inside the template's comment it does not count.
        fails(
          await reviewStep({
            ...base,
            body: '<!-- Delegated by: B (B-2.5) -->\nDelegated by: none',
          }),
        )
        // Naming the author's own letter does not count.
        fails(await reviewStep({ ...base, body: 'Delegated by: A' }))
        passes(await reviewStep({ ...base, body: 'Delegated by: Person B (B-2.5)' }))
      },
      TIMEOUT,
    )

    it(
      'an author who is neither Person A nor Person B fails, whatever the branch family',
      async () => {
        for (const branch of FAMILIES) {
          const result = await checksJob({ author: 'mallory-m', branch, files: [A_FILE] })
          fails(result)
          expect(result.out).toContain('CODEOWNERS')
        }
      },
      TIMEOUT,
    )

    it(
      'in GitHub Actions ZI_DELEGATED_BY is ignored; only the pull request counts',
      async () => {
        const pull = { author: ALICE, branch: 'a/2.5-x', files: [B_FILE], reviews: approvedBy(BOB) }
        fails(await checksJob(pull, { ZI_DELEGATED_BY: 'B' }))
        fails(await reviewStep(pull, 'pull_request', { ZI_DELEGATED_BY: 'B' }))
      },
      TIMEOUT,
    )

    it(
      'the review step cannot check without the token, and says so (exit 2)',
      async () => {
        const result = await reviewStep(
          { author: ALICE, branch: 'a/2.5-x', files: [B_FILE], body: 'Delegated by: B' },
          'pull_request',
          { GITHUB_TOKEN: '' },
        )
        expect(result.status, result.out).toBe(2)
      },
      TIMEOUT,
    )
  })

  describe("on a person's computer (pre-push hook)", () => {
    it(
      'the person is ZI_PR_AUTHOR when set, else the branch family',
      async () => {
        // Person A pushes a b/ branch with A's own file: fine once the hook knows who pushes.
        passes(
          await localRun(
            { author: ALICE, branch: 'b/2.5-x', files: [A_FILE] },
            { ZI_PR_AUTHOR: ALICE },
          ),
        )
        // Without ZI_PR_AUTHOR the family stands in for the person, as before.
        fails(await localRun({ author: ALICE, branch: 'b/2.5-x', files: [A_FILE] }))
        passes(await localRun({ author: BOB, branch: 'b/2.5-x', files: [B_FILE] }))
      },
      TIMEOUT,
    )

    it(
      "the other person's file is refused unless ZI_DELEGATED_BY names its owner, and the approval is left to GitHub",
      async () => {
        const pull = { author: ALICE, branch: 'a/2.5-x', files: [B_FILE] }
        fails(await localRun(pull))
        fails(await localRun(pull, { ZI_DELEGATED_BY: 'A' }))
        const delegated = await localRun(pull, { ZI_DELEGATED_BY: 'B' })
        passes(delegated)
        expect(delegated.out).toContain("needs bob-b's approving review")
      },
      TIMEOUT,
    )
  })

  describe(".env.example: each person's own block, whatever the branch family", () => {
    for (const branch of FAMILIES) {
      it(
        `Person A may not add a name to the B block from ${branch.slice(0, 2)}*`,
        async () => {
          const result = await checksJob({
            author: ALICE,
            branch,
            files: ['.env.example'],
            contents: { '.env.example': ENV_WITH_B_NAME },
          })
          fails(result)
          expect(result.out).toContain('the B block')
        },
        TIMEOUT,
      )

      it(
        `Person B may add a name to the B block from ${branch.slice(0, 2)}*`,
        async () => {
          passes(
            await checksJob({
              author: BOB,
              branch,
              files: ['.env.example'],
              contents: { '.env.example': ENV_WITH_B_NAME },
            }),
          )
        },
        TIMEOUT,
      )
    }
  })

  it(
    'the pull request template asks for the delegation line, defaulting to none',
    () => {
      const text = readFileSync(TEMPLATE_MD, 'utf8')
      expect(text).toContain('## 8. Delegated work')
      expect(text).toMatch(/^Delegated by: none$/m)
    },
    TIMEOUT,
  )
})
