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
 * 4. A person changes only their own A or B paths, unless the change is delegated work that the files' owner approves
 *    (owner's request of 29 Dec 2026). Five things are kept apart:
 *    - the branch family, a/ or b/: only the name (and, in pr-target.yml, the target rule). It never moves ownership.
 *      The branch name is ZI_GUARD_BRANCH (set by .githooks/pre-push to the remote branch being pushed), else
 *      GITHUB_HEAD_REF, else the pull request's head in GITHUB_EVENT_PATH, else the checked-out branch;
 *    - the person making the change: in a pull request (GitHub checks), its author, matched to Person A or B through
 *      the .github/CODEOWNERS lines /src/app/(frontend)/ (A) and /src/server/queries/ (B); an author who is neither
 *      fails. On a person's computer: ZI_PR_AUTHOR matched the same way, else the branch family stands in;
 *    - the owner of each changed path: rules 2 and 3;
 *    - delegated work: a line 'Delegated by: <A|B>' in the pull request (outside HTML comments) naming the files'
 *      owner; on a person's computer ZI_DELEGATED_BY=<A|B>. A path of the other person without it fails;
 *    - the owner's approval: with --reviews (the pr-target job, which reruns on every review) the files' owner, by
 *      the CODEOWNERS name, must have approved the pull request's latest commit (of their reviews that approve, ask for
 *      changes or were dismissed, the latest must approve the head commit). Without --reviews the guard notes it.
 *    When GITHUB_ACTIONS is 'true', ZI_GUARD_BRANCH, ZI_PR_AUTHOR and ZI_DELEGATED_BY are ignored.
 *    owner/... branches are checked only against rule 3 (guide 7.1); so is a sync whose head is an earlier phase
 *    branch, but only when its name is exactly phase-<n>/<name> with n below the current phase, origin/<name> exists
 *    and the head commit is on it. Any other name fails.
 * 5. Generated files are exempt from rule 4; package.json and pnpm-lock.yaml change only on their own;
 *    pnpm-workspace.yaml changes only alone; .env.example takes names only, under the person's own heading (the two
 *    versions are compared block by block, never through diff text); team/OWNERSHIP.md changes only in its own tiny
 *    pull request. The last two need the owner's yes.
 *
 * <head> is ZI_GUARD_HEAD (the commit the hook is pushing) or HEAD. Exit 0: pass, 1: fail, 2: could not check.
 * The guard never reads .env; it reads .env.example only through git, and never prints its values. With --reviews it
 * reads the pull request's reviews from GITHUB_API_URL with GITHUB_TOKEN and never prints the token.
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

const wayOut = (phase) => `run: git fetch origin && git merge origin/${phase}, then push again`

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
  const phases = git(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin/'])
    .split('\n')
    .map((ref) => ref.trim().replace(/^refs\/remotes\/origin\//, ''))
    .filter((name) => phaseNumber(name) !== null)
  const candidates = phases.filter((name) => isAncestor(`refs/remotes/origin/${name}`, head))
  if (candidates.length === 0) {
    // Most often the phase branch moved on since the last merge: name the highest one that shares history with head.
    const related = phases.filter(
      (name) => tryGit(['merge-base', `refs/remotes/origin/${name}`, head]) !== null,
    )
    const top = related.length ? Math.max(...related.map(phaseNumber)) : null
    const named = related.filter((name) => phaseNumber(name) === top)
    const target = named.length === 1 ? named[0] : '<phase branch>'
    throw new CannotCheck(
      `no origin/phase-* branch is an ancestor of ${head} (has the phase branch moved on since your last merge?); ${wayOut(target)}; or ${NAME_IT}`,
    )
  }
  const highest = Math.max(...candidates.map(phaseNumber))
  const top = candidates.filter((name) => phaseNumber(name) === highest)
  if (top.length > 1)
    throw new CannotCheck(`more than one phase branch fits (${top.join(', ')}); ${NAME_IT}`)
  return top[0]
}

/** True when ancestor is an ancestor of (or equal to) descendant; a git error other than "no" means could not check. */
function ancestorOrEqual(ancestor, descendant) {
  try {
    git(['merge-base', '--is-ancestor', ancestor, descendant])
    return true
  } catch (error) {
    if (error?.status === 1) return false
    throw new CannotCheck(
      `could not compare ${ancestor} with ${descendant}; run: git fetch origin, then try again`,
    )
  }
}

const SYNC_NAME = /^phase-(\d+)\/[a-z0-9][a-z0-9-]*$/

/**
 * A weekly sync (guide 7.1): the head is itself an earlier phase branch. Trusted only when the name has the exact
 * phase-<n>/<name> shape with n below the current phase, origin/<name> exists, and the head commit is on it.
 */
function isSyncFromEarlierPhase(branch, phase, head) {
  const match = SYNC_NAME.exec(branch)
  if (!match || Number(match[1]) >= phaseNumber(phase)) return false
  const ref = `refs/remotes/origin/${branch}`
  let listed
  try {
    listed = git(['for-each-ref', '--format=%(refname)', ref])
  } catch {
    throw new CannotCheck(`could not read ${ref}`)
  }
  if (!listed.split('\n').some((line) => line.trim() === ref)) return false
  return ancestorOrEqual(head, ref)
}

function branchKind(branch, phase, head) {
  if (branch.startsWith('a/')) return 'A'
  if (branch.startsWith('b/')) return 'B'
  // owner/... heads (the owner's branches, and the owner/sync-<n>-to-<m> copies that a person pushes after settling a
  // sync conflict, guide 7.1) get rule 3 only, by design. The guard cannot tell who pushed them; GitHub-side branch
  // rules and the other person's review by hand are the real control for these.
  if (branch.startsWith('owner/')) return 'owner'
  if (isSyncFromEarlierPhase(branch, phase, head)) return 'sync'
  return 'other'
}

const HEADING = /^#\s*---\s*(Owner|A|B)\s*---\s*$/
// A comment is refused when it starts with NAME= or NAME: and a value, or holds NAME=value anywhere. A plain sentence
// with a colon ('# 9. Email service: the API key') or a link passes, as in the Owner block's own comments.
const COMMENT_ASSIGNMENT =
  /^#\s*(export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*[=:]\s*\S|([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*\S/
// The NAME printed in a refusal (never the value).
const NAME_IN_LINE = /([A-Za-z_][A-Za-z0-9_.-]*)\s*[=:]/
const NAME_ONLY = /^\s*(export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*$/

/** .env.example as blocks: the part before the first heading ('none'), then one block per '# --- X ---' heading. */
function envBlocks(text) {
  const blocks = [{ heading: 'none', lines: [] }]
  // A bare CR counts as a line break too, as dotenv-style readers and some editors treat it.
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    const match = HEADING.exec(line.trim())
    if (match) blocks.push({ heading: match[1], lines: [] })
    else blocks[blocks.length - 1].lines.push({ n: i + 1, text: line })
  })
  return blocks
}

/** An added line may be blank, a comment with no NAME= or NAME: in it, or exactly NAME= (optionally after export). */
function namesOnly(text) {
  const trimmed = text.trim()
  if (trimmed === '') return true
  if (trimmed.startsWith('#')) return !COMMENT_ASSIGNMENT.test(trimmed)
  return NAME_ONLY.test(text)
}

/**
 * Compares the two versions of .env.example block by block (no diff text is parsed). The headings must stay the same;
 * a block under another heading (or before the first heading) must not change at all; every added line must be names
 * only. Messages carry line numbers and names, never a value.
 */
function envExampleProblems(base, head, kind) {
  const problems = []
  const read = (rev) => tryGit(['show', `${rev}:.env.example`]) ?? ''
  const before = envBlocks(read(base))
  const after = envBlocks(read(head))
  const own = `edit only the '# --- ${kind} ---' block`

  const headings = (blocks) =>
    blocks
      .slice(1)
      .map((block) => block.heading)
      .join(', ')
  if (headings(before) !== headings(after)) {
    problems.push(
      `.env.example: the headings changed (${headings(before) || 'none'} -> ${headings(after) || 'none'}); only the owner changes headings; ${own}`,
    )
  } else {
    before.forEach((old, i) => {
      if (old.heading === kind) return
      const now = after[i]
      const at = old.lines.findIndex((line, j) => line.text !== now.lines[j]?.text)
      const first = at === -1 ? (now.lines.length > old.lines.length ? old.lines.length : -1) : at
      if (first === -1) return
      const where = now.lines[first]
        ? `line ${now.lines[first].n}`
        : `removes line ${old.lines[first].n}`
      const label =
        old.heading === 'none' ? 'the part before the first heading' : `the ${old.heading} block`
      problems.push(`.env.example: changes ${label} (${where}); ${own}`)
    })
  }

  const kept = new Map()
  for (const block of before)
    for (const { text } of block.lines) kept.set(text, (kept.get(text) ?? 0) + 1)
  for (const block of after) {
    for (const { n, text } of block.lines) {
      const count = kept.get(text) ?? 0
      if (count > 0) {
        kept.set(text, count - 1)
        continue
      }
      if (!namesOnly(text)) {
        const name = NAME_IN_LINE.exec(text)?.[1]
        problems.push(
          `.env.example: line ${n}${name ? ` (${name})` : ''} is not a blank line, a plain comment or NAME=; names only, never values`,
        )
      }
    }
  }
  return problems
}

/** The pull request of GITHUB_EVENT_PATH (a pull_request or pull_request_review event), or null. */
function pullRequest(env) {
  if (!setting(env.GITHUB_EVENT_PATH)) return null
  try {
    return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))?.pull_request ?? null
  } catch {
    return null
  }
}

function prAuthor(env, pr) {
  const named = env.GITHUB_ACTIONS === 'true' ? null : setting(env.ZI_PR_AUTHOR)
  return named ?? setting(pr?.user?.login)
}

/** The GitHub names of Person A and Person B: the CODEOWNERS lines of CODEOWNERS_LINE, read from the phase branch. */
function codeownersNames(phaseRef) {
  const text = tryGit(['show', `${phaseRef}:.github/CODEOWNERS`])
  if (text === null)
    return {
      problem: `.github/CODEOWNERS is missing on ${phaseRef}, so the pull request's author cannot be checked`,
    }
  const names = {}
  for (const [person, path] of Object.entries(CODEOWNERS_LINE)) {
    const line = text
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/))
      .find((parts) => parts[0] === path)
    const name = line?.[1]?.replace(/^@/, '')
    if (!name || name.includes('<'))
      return {
        problem: `.github/CODEOWNERS has no GitHub name for ${path} yet (pending from the owner)`,
      }
    names[person] = name
  }
  return { names }
}

/** Person A or B for a GitHub name, by .github/CODEOWNERS; null when it is neither. */
function personOf(login, names) {
  const match = Object.entries(names).find(([, name]) => name.toLowerCase() === login.toLowerCase())
  return match ? match[0] : null
}

const DELEGATED = /^[ \t]*Delegated by:[ \t]*(?:Person[ \t]+)?([AB])\b/gim

/** The owners that the pull request says delegated the work ('Delegated by: B'), outside HTML comments. */
function delegatedBy(env, pr) {
  const named = env.GITHUB_ACTIONS === 'true' ? null : setting(env.ZI_DELEGATED_BY)
  const text = named ? `Delegated by: ${named}` : String(pr?.body ?? '')
  const visible = text.replace(/<!--[\s\S]*?-->/g, '')
  return new Set([...visible.matchAll(DELEGATED)].map((match) => match[1].toUpperCase()))
}

/** The reviews of the pull request, every page, from the GitHub API. Never prints the token. */
async function reviewsOf(env, pr) {
  const token = setting(env.GITHUB_TOKEN)
  const repository = setting(env.GITHUB_REPOSITORY)
  const number = pr?.number
  if (!token || !repository || !Number.isInteger(number))
    throw new CannotCheck(
      '--reviews needs GITHUB_TOKEN, GITHUB_REPOSITORY and the pull request in GITHUB_EVENT_PATH (the pr-target job sets them)',
    )
  const apiUrl = (setting(env.GITHUB_API_URL) ?? 'https://api.github.com').replace(/\/+$/, '')
  const reviews = []
  for (let page = 1; ; page++) {
    const url = `${apiUrl}/repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`
    let response
    try {
      response = await fetch(url, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'zi-ownership-guard',
          'x-github-api-version': '2022-11-28',
        },
      })
    } catch {
      throw new CannotCheck(`could not reach the GitHub API for the reviews of #${number}`)
    }
    if (!response.ok)
      throw new CannotCheck(
        `the GitHub API answered ${response.status} for the reviews of #${number}`,
      )
    const batch = await response.json()
    if (!Array.isArray(batch))
      throw new CannotCheck(`the GitHub API sent no list of reviews for #${number}`)
    reviews.push(...batch)
    if (batch.length < 100) return reviews
  }
}

const DECISIVE = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'])

/** Null when login's latest decisive review approves headSha, else the reason it does not. */
function approvalProblem(reviews, login, headSha) {
  const theirs = reviews.filter(
    (review) =>
      String(review?.user?.login ?? '').toLowerCase() === login.toLowerCase() &&
      DECISIVE.has(review?.state),
  )
  const last = theirs.at(-1)
  if (!last) return `no approving review from ${login}`
  if (last.state !== 'APPROVED')
    return `${login}'s latest review is ${last.state.toLowerCase().replace('_', ' ')}, not an approval`
  if (last.commit_id !== headSha)
    return `${login} approved an earlier commit (${String(last.commit_id).slice(0, 7)}), not the latest one (${String(headSha).slice(0, 7)}); ask for a new approval`
  return null
}

async function check(argv, env) {
  const withReviews = argv.includes('--reviews')
  const unknown = argv.filter((arg) => arg.startsWith('--') && arg !== '--reviews')
  if (unknown.length) throw new CannotCheck(`unknown option ${unknown.join(', ')}`)
  const positional = argv.filter((arg) => !arg.startsWith('--'))
  const head = setting(env.ZI_GUARD_HEAD) ?? 'HEAD'
  if (tryGit(['rev-parse', '--verify', '--quiet', `${head}^{commit}`]) === null)
    throw new CannotCheck(`${head} is not a commit`)
  // In GitHub Actions only GitHub's own values count (GITHUB_HEAD_REF, GITHUB_EVENT_PATH), never the local overrides.
  const inActions = env.GITHUB_ACTIONS === 'true'
  const pr = pullRequest(env)
  const fromHook = inActions ? null : setting(env.ZI_GUARD_BRANCH)
  // A review event has no GITHUB_HEAD_REF; its pull request still names the head.
  const fromGithub = fromHook ? null : (setting(env.GITHUB_HEAD_REF) ?? setting(pr?.head?.ref))
  const branch =
    fromHook ?? fromGithub ?? setting(tryGit(['symbolic-ref', '--short', '-q', 'HEAD']))
  if (!branch)
    throw new CannotCheck('HEAD is not on a branch; check out your a/... or b/... branch')

  const phase = resolvePhase(
    positional[0],
    { ...env, GITHUB_BASE_REF: setting(env.GITHUB_BASE_REF) ?? setting(pr?.base?.ref) ?? '' },
    head,
  )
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

  const kind = branchKind(branch, phase, head)
  const lane = kind === 'A' || kind === 'B'
  const problems = []
  const notes = []
  const lines = []
  if (kind === 'other')
    problems.push(
      `branch ${branch}: name your branch a/... or b/... (the owner's branches are owner/...)`,
    )

  // Who makes the change (never the branch family when it is known): the pull request's author, or ZI_PR_AUTHOR.
  let person = kind
  let names = null
  const author = lane ? prAuthor(env, fromGithub ? pr : null) : null
  if (lane && (fromGithub || author)) {
    const found = codeownersNames(phaseRef)
    if (found.problem) problems.push(found.problem)
    else if (!author)
      problems.push(
        `the pull request's author is unknown, so it cannot be compared with .github/CODEOWNERS`,
      )
    else if (!personOf(author, found.names))
      problems.push(
        `the author ${author} is neither Person A (${found.names.A}) nor Person B (${found.names.B}) by .github/CODEOWNERS`,
      )
    else person = personOf(author, found.names)
    names = found.names ?? null
  }
  const delegated = lane ? delegatedBy(env, fromGithub ? pr : null) : new Set()
  const byWhom = author
    ? `${author} (Person ${person} by .github/CODEOWNERS)`
    : `a ${kind.toLowerCase()}/ branch`

  const needApproval = new Set()
  for (const path of changed) {
    const match = ownerOf(path, rows)
    const owner = match?.owner ?? '?'
    let verdict = 'ok'
    if (!match) {
      problems.push(
        `${path}: no row of ${TABLE} covers it; ask the owner ([for B] ownership row: ${path})`,
      )
      verdict = 'FAIL'
    } else if (lane && owner !== 'shared' && owner !== person && !GENERATED.has(path)) {
      if (delegated.has(owner)) {
        needApproval.add(owner)
        verdict = 'DELEG'
      } else {
        problems.push(
          `${path}: Person ${owner}'s file; ${byWhom} may change it only as work Person ${owner} delegated: add the line 'Delegated by: ${owner} (<package id>)' to the pull request and get Person ${owner}'s approving review, or ask with an issue [for ${owner}] ...`,
        )
        verdict = 'FAIL'
      }
    }
    lines.push(`  ${verdict.padEnd(5)} ${owner.padEnd(7)} ${path}`)
  }

  if (needApproval.size) {
    if (!names) {
      const found = codeownersNames(phaseRef)
      if (found.problem) problems.push(found.problem)
      names = found.names ?? null
    }
    const reviews = withReviews && names ? await reviewsOf(env, pr) : null
    for (const owner of needApproval) {
      const login = names?.[owner]
      if (!login) continue
      if (!reviews) {
        notes.push(
          `delegated by Person ${owner}: needs ${login}'s approving review of the latest commit (the pr-target check enforces it)`,
        )
        continue
      }
      const problem = approvalProblem(reviews, login, setting(pr?.head?.sha) ?? '')
      if (problem)
        problems.push(
          `delegated by Person ${owner}: ${problem}; Person ${owner}'s files change only with their approval`,
        )
      else notes.push(`delegated by Person ${owner}: approved by ${login} on the latest commit`)
    }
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
    // The person's own block, never the branch family's (Person A's review of #154).
    if (has('.env.example')) problems.push(...envExampleProblems(base, head, person))
    if (has(TABLE)) {
      notes.push(`${TABLE}: needs the owner's yes`)
      if (changed.length > 1) problems.push(`${TABLE} changes only in its own tiny pull request`)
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

async function main() {
  try {
    const { ok, out } = await check(process.argv.slice(2), process.env)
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
