# B-collab follow-up: the sync radar runs on a GitHub runner (2026-12-25)

## 1. What was wrong

Every sync-radar run on GitHub failed in 13–26 seconds with exit 2:

```
::error::collab-radar could not check: the merge of origin/phase-1/data-foundation failed
for a reason other than content conflicts; nothing was changed
```

(runs 1–3 of the workflow, on the phase pushes 16fa505, b7623b0 and 68bd612.)

## 2. Root cause

`simulateMerge` (scripts/collab-lib.mjs) runs `git merge --no-commit --no-ff` in a throw-away
worktree. `git merge` refuses to start without a committer identity — exit 128, "Committer
identity unknown" — even under `--no-commit`, where it never commits. A GitHub runner has no
`user.name`/`user.email` anywhere; every developer machine does, which is why the whole suite
was green locally. A simulation whose answer is "Already up to date" never reaches the identity
check, which is why the integration radar's first two runs (pushes of b/5.2-market-scheduler
and a/6.2-person-a-combined, both already containing the phase tip) passed on the same runner.

Reproduced on this machine by pointing `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` at an empty
file and removing the `GIT_AUTHOR_*`/`GIT_COMMITTER_*` variables: `git merge --no-commit
--no-ff` of a branch needing a real merge exits 128 with the exact "Please tell me who you
are" message.

## 3. The fix (smallest safe correction)

One call changed: the simulation merge now carries a one-shot identity on the command line,

```
git -c user.name=zi-collab-radar -c user.email=zi-collab-radar@users.noreply.github.com \
    merge --no-commit --no-ff <sha>
```

Nothing is written to any configuration file, no `git config` command runs, and the identity
can never appear in history because the merge still stops before committing.

## 4. Red, green, and the test

New test file `tests/unit/collab/sync-radar-identity.test.ts`: builds a small repository whose
b/ branch is one commit ahead and one behind the phase ref with non-conflicting changes (a
REAL merge, the failing case), then runs `collab-radar.mjs sync` with no `GIT_*` variables and
empty global and system git configuration, exactly like the runner.

- Red first: before the fix the test failed with the production message, exit 2.
- Green: after the one-call change it passes; the report row reads `` `b/1.1-x` | 1 | 1 | clean ``.
- The whole collab suite: 3 files, 25 tests passed.

## 5. Check results

- `pnpm typecheck`, `pnpm lint`, `pnpm test:unit --maxWorkers=2`: recorded in the pull request.
- `pnpm check:ownership` and `check:secrets` run in the push hook; results in the pull request.

## 6. What this does not fix

The radars stay advisory (contents: read). The required gate stays ci.yml on the pull request.
