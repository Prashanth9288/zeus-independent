#!/usr/bin/env node
/**
 * Collaboration status (branch b/collab-status). Read-only: it never merges, never pushes,
 * never switches branches, never edits a file, and never touches configuration. In order:
 *
 *   1. Removes zi-collab-* worktrees left in the OS temp folder by an interrupted earlier run
 *      (nothing else is touched).
 *   2. git fetch origin — updates remote-tracking refs only; skipped with --no-fetch; a failure
 *      is reported and the last fetched state is used instead.
 *   3. Reports: the working tree (left as it is), where this branch stands against the phase
 *      branch, which of the other person's branches carry unmerged work, and whether
 *      `git merge origin/<phase>` here would conflict — simulated in a throw-away worktree,
 *      with every predicted conflict classified against team/OWNERSHIP.md.
 *   4. Prints the exact manual commands from the guide. It runs none of them.
 *
 * Usage: node scripts/collab-status.mjs [phase branch] [--no-fetch]
 * Exit codes: 0 nothing stands in the way, 1 conflicts or a missing ownership row predicted,
 * 2 could not check (the message says how to recover).
 */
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
  tryGit,
} from './collab-lib.mjs'

const USAGE = 'usage: node scripts/collab-status.mjs [phase branch] [--no-fetch]'

const args = process.argv.slice(2)
const flags = new Set(args.filter((arg) => arg.startsWith('--')))
const positional = args.filter((arg) => !arg.startsWith('--'))

const section = (title) => console.log(`\n${title}\n${'-'.repeat(title.length)}`)
const listed = (lines, cap) => {
  for (const line of lines.slice(0, cap)) console.log(`  ${line}`)
  if (lines.length > cap) console.log(`  ... and ${lines.length - cap} more`)
}

function main() {
  if (flags.has('--help')) {
    console.log(USAGE)
    return 0
  }
  for (const flag of flags) {
    if (flag !== '--no-fetch' && flag !== '--help') {
      throw new CannotCheck(`unknown option ${flag}; ${USAGE}`)
    }
  }
  const top = repoTop(process.cwd())
  if (!top) throw new CannotCheck('not inside a git repository')

  const leftovers = cleanupStaleWorktrees(top)
  if (leftovers.length) {
    console.log(`removed ${leftovers.length} zi-collab worktree(s) left by an interrupted run:`)
    listed(leftovers, 10)
  }

  if (!flags.has('--no-fetch') && tryGit(top, 'fetch', 'origin') === null) {
    console.log(
      'warning: git fetch origin failed (offline, or no origin remote); ' +
        'reporting from the last fetched state',
    )
  }

  const phase = phaseBranch(top, positional[0])
  if (!tryGit(top, 'rev-parse', '--verify', `origin/${phase}^{commit}`)) {
    throw new CannotCheck(
      `origin/${phase} is unknown here; run: git fetch origin ` +
        '(or name the right phase branch as the first argument)',
    )
  }
  const branch = tryGit(top, 'branch', '--show-current')?.trim() || '(detached HEAD)'
  const mine = branch.startsWith('a/') ? 'A' : branch.startsWith('b/') ? 'B' : null
  const other = mine === 'A' ? 'B' : mine === 'B' ? 'A' : null

  console.log(`repository:   ${top}`)
  console.log(`branch:       ${branch}`)
  console.log(`phase branch: ${phase}`)

  section('Working tree')
  const status = (tryGit(top, 'status', '--porcelain') ?? '').split('\n').filter(Boolean)
  if (!status.length) {
    console.log('  clean')
  } else {
    console.log(
      `  ${status.length} uncommitted or untracked item(s), left exactly as they are ` +
        '(the simulation below uses committed work only):',
    )
    listed(status, 20)
  }

  section(`This branch against origin/${phase}`)
  const counts = aheadBehind(top, `origin/${phase}`, 'HEAD')
  if (!counts) throw new CannotCheck(`could not compare HEAD with origin/${phase}`)
  console.log(`  ahead ${counts.ahead} (your commits not on the phase branch yet)`)
  console.log(`  behind ${counts.behind} (phase-branch commits not merged here yet)`)
  if (counts.behind) {
    const log = tryGit(top, 'log', '--oneline', '--no-decorate', `HEAD..origin/${phase}`) ?? ''
    console.log('  incoming on the phase branch:')
    listed(
      log
        .split('\n')
        .filter(Boolean)
        .map((line) => `  ${line}`),
      15,
    )
  }

  if (other) {
    section(`Person ${other}'s branches with work not yet on origin/${phase}`)
    let shown = 0
    for (const remote of listBranches(top, [`${other.toLowerCase()}/*`])) {
      const standing = aheadBehind(top, `origin/${phase}`, remote.sha)
      if (!standing?.ahead) continue
      console.log(`  ${remote.branch}  +${standing.ahead}  (${remote.date}) ${remote.subject}`)
      if (++shown >= 10) {
        console.log('  ...')
        break
      }
    }
    if (!shown) console.log('  none — everything of theirs is merged')
  }

  section('Merge simulation (throw-away worktree; your files are untouched)')
  const result = simulateMerge(top, 'HEAD', `origin/${phase}`)
  let exitCode = 0
  if (counts.behind === 0) {
    console.log(`  already up to date with origin/${phase}; nothing to merge`)
  } else if (result.clean) {
    console.log(`  git merge origin/${phase} would merge cleanly`)
  } else {
    const rows = ownershipRows(top, phase)
    console.log(
      `  git merge origin/${phase} would stop with ${result.conflicts.length} ` +
        'conflicted file(s):',
    )
    for (const path of result.conflicts) {
      const conflict = classifyConflict(path, rows)
      exitCode = 1
      const who = conflict.owner ? ` (Person ${conflict.owner})` : ''
      console.log(`  ${path}`)
      console.log(`    class: ${conflict.type}${who} — ${conflict.advice}`)
      for (const block of result.details?.get(path) ?? []) {
        console.log('    conflicting lines:')
        for (const line of block.split('\n')) console.log(`      ${line}`)
      }
    }
    console.log('  nothing was resolved: this is a prediction, decided file by file by the owners.')
  }

  section('What to do (run these yourself; this command never does)')
  if (counts.behind) {
    console.log('  git fetch origin')
    console.log(`  git merge origin/${phase}`)
    console.log('  pnpm typecheck')
    console.log('  pnpm lint')
    console.log('  pnpm test:unit')
  } else {
    console.log('  nothing — you are up to date; carry on')
  }

  console.log(`\nresult: ${exitCode === 0 ? 'OK' : 'ATTENTION'} (exit ${exitCode})`)
  return exitCode
}

try {
  process.exit(main())
} catch (error) {
  const message = error instanceof CannotCheck ? error.message : `unexpected: ${error?.stack ?? error}`
  console.error(`collab-status: could not check: ${message}`)
  console.error(
    'nothing was modified. Recovery: run git fetch origin and try again; if a zi-collab-* ' +
      'worktree is left behind, the next run removes it, or remove it yourself with: ' +
      'git worktree remove --force <path>',
  )
  process.exit(2)
}
