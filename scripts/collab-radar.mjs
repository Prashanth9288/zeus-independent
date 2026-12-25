#!/usr/bin/env node
/**
 * Collaboration radar for GitHub Actions (branch b/collab-status). Read-only and advisory:
 * it writes a Markdown report to GITHUB_STEP_SUMMARY (stdout when unset) and step outputs
 * (phase, clean, conflicts) to GITHUB_OUTPUT, and never writes to the repository. A predicted
 * conflict is a ::warning:: annotation, not a failure: the blocking gate stays ci.yml on the
 * pull request.
 *
 *   node scripts/collab-radar.mjs integration [branch]   on push to a/** or b/**
 *   node scripts/collab-radar.mjs sync [phase branch]    on push to phase-*
 *
 * Exit codes: 0 report written, 2 could not check.
 */
import { appendFileSync } from 'node:fs'

import {
  CannotCheck,
  aheadBehind,
  classifyConflict,
  cleanupStaleWorktrees,
  listBranches,
  ownershipRows,
  phaseBranch,
  repoTop,
  simulateMerge,
} from './collab-lib.mjs'

/** At most this many branches get a merge simulation per sync run; the rest are listed only. */
const MAX_SIMULATIONS = 12
/** A branch whose last commit is older than this is listed but not simulated. */
const STALE_DAYS = 45

function emit(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
  } else {
    console.log(markdown)
  }
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
}

const conflictTable = (conflicts, rows) => [
  '',
  '| conflicted file | class | what to do |',
  '|---|---|---|',
  ...conflicts.map((path) => {
    const conflict = classifyConflict(path, rows)
    const who = conflict.owner ? ` (Person ${conflict.owner})` : ''
    return `| \`${path}\` | ${conflict.type}${who} | ${conflict.advice} |`
  }),
]

/** The exact conflicting lines per file, as a collapsed section of the job summary. */
const conflictDetail = (details) => {
  if (!details?.size) return []
  const lines = ['', '<details><summary>Exact conflicting lines</summary>', '']
  for (const [path, blocks] of details) {
    lines.push(`**\`${path}\`**`, '', '```text', ...blocks, '```', '')
  }
  lines.push('</details>')
  return lines
}

function integration(top, branchArg) {
  const branch = branchArg || process.env.GITHUB_REF_NAME
  if (!branch) {
    throw new CannotCheck('no branch to check: pass one, or set GITHUB_REF_NAME')
  }
  const phase = phaseBranch(top)
  output('phase', phase)
  if (!/^[ab]\//.test(branch)) {
    emit(`Integration radar: \`${branch}\` is not a developer branch; nothing to simulate.`)
    output('clean', 'true')
    output('conflicts', '0')
    return
  }
  const counts = aheadBehind(top, `origin/${phase}`, 'HEAD')
  if (!counts) throw new CannotCheck(`could not compare HEAD with origin/${phase}`)
  const result = simulateMerge(top, 'HEAD', `origin/${phase}`)
  output('clean', String(result.clean))
  output('conflicts', String(result.conflicts.length))
  const lines = [
    `## Integration radar: \`${branch}\` vs \`origin/${phase}\``,
    '',
    '| ahead | behind | merge simulation |',
    '|---|---|---|',
    `| ${counts.ahead} | ${counts.behind} | ${
      result.clean ? 'clean' : `${result.conflicts.length} conflict(s)`
    } |`,
  ]
  if (!result.clean) {
    lines.push(...conflictTable(result.conflicts, ownershipRows(top, phase)))
    lines.push(...conflictDetail(result.details))
    lines.push(
      '',
      `Sync first: on \`${branch}\` run \`git fetch origin\` then \`git merge origin/${phase}\`,`,
      'resolve each file with its owner, run the checks, and push again (never rebase).',
    )
    console.log(
      `::warning::${branch}: merging origin/${phase} would conflict in ` +
        `${result.conflicts.length} file(s); see the job summary`,
    )
  } else if (counts.behind) {
    lines.push(
      '',
      `Clean, but ${counts.behind} commit(s) behind: merge the phase branch before the`,
      `pull request (\`git fetch origin\` + \`git merge origin/${phase}\`).`,
    )
  }
  emit(lines.join('\n'))
}

function sync(top, phaseArg) {
  const pushed = phaseArg || process.env.GITHUB_REF_NAME
  const phase = /^phase-/.test(pushed ?? '') ? pushed : phaseBranch(top)
  const rows = ownershipRows(top, phase)
  const staleCutoff = Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000
  const open = []
  for (const remote of listBranches(top, ['a/*', 'b/*'])) {
    const counts = aheadBehind(top, `origin/${phase}`, remote.sha)
    if (counts?.ahead) open.push({ ...remote, ...counts })
  }
  const lines = [
    `## Sync radar: developer branches against \`origin/${phase}\``,
    '',
    `${open.length} branch(es) carry work not yet on the phase branch.`,
  ]
  if (open.length) {
    lines.push('', '| branch | ahead | behind | next merge would be | last commit |', '|---|---|---|---|---|')
    let simulated = 0
    const conflicted = []
    for (const remote of open) {
      let verdict
      if (remote.behind === 0) {
        verdict = 'up to date'
      } else if (new Date(remote.date).getTime() < staleCutoff) {
        verdict = `not simulated (older than ${STALE_DAYS} days)`
      } else if (simulated >= MAX_SIMULATIONS) {
        verdict = 'not simulated (run cap reached)'
      } else {
        simulated += 1
        const result = simulateMerge(top, remote.sha, `origin/${phase}`)
        verdict = result.clean ? 'clean' : `${result.conflicts.length} conflict(s)`
        if (!result.clean) {
          conflicted.push({
            branch: remote.branch,
            conflicts: result.conflicts,
            details: result.details,
          })
        }
      }
      lines.push(
        `| \`${remote.branch}\` | ${remote.ahead} | ${remote.behind} | ${verdict} | ${remote.date} |`,
      )
    }
    for (const entry of conflicted) {
      lines.push('', `### Predicted conflicts on \`${entry.branch}\``)
      lines.push(...conflictTable(entry.conflicts, rows))
      lines.push(...conflictDetail(entry.details))
    }
    lines.push(
      '',
      'To sync a branch, its person runs on that branch:',
      '```',
      'git fetch origin',
      `git merge origin/${phase}`,
      '```',
      'Never rebase a pushed branch. Conflicts are resolved by the files’ owners; nothing here',
      'merges into or pushes to anybody’s branch.',
    )
  }
  emit(lines.join('\n'))
}

try {
  const mode = process.argv[2]
  const top = repoTop(process.cwd())
  if (!top) throw new CannotCheck('not inside a git repository')
  const leftovers = cleanupStaleWorktrees(top)
  if (leftovers.length) console.log(`removed ${leftovers.length} leftover zi-collab worktree(s)`)
  if (mode === 'integration') integration(top, process.argv[3])
  else if (mode === 'sync') sync(top, process.argv[3])
  else throw new CannotCheck('usage: node scripts/collab-radar.mjs integration|sync [branch]')
  process.exit(0)
} catch (error) {
  const message = error instanceof CannotCheck ? error.message : `unexpected: ${error?.stack ?? error}`
  console.error(`::error::collab-radar could not check: ${message}`)
  process.exit(2)
}
