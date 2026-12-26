# B-collab: collaboration status command, integration and sync radars — 2026-12-24

Owner-approved slice (Option A, 24 Dec) plus the owner's same-day extension: exact conflicting
lines and a two-person integration acceptance test. Branch `b/collab-status`, cut from and
containing the phase tip (merged `origin/phase-1/data-foundation` at 9f924b4 cleanly today).

## What was built

- `scripts/collab-lib.mjs` — shared library: phase-branch resolution, ahead/behind, ownership
  table parsing from `origin/<phase>` (longest row wins), conflict classification (generated /
  dependency / shared-config / migration / security-sensitive / owned / unowned), merge simulation
  in throw-away detached worktrees (`zi-collab-*` under the OS temp folder, removed afterwards,
  stale ones from interrupted runs cleaned on the next run), exact conflicting-line extraction
  (git's own `<<<<<<<` blocks with line numbers).
- `scripts/collab-status.mjs` — the local read-only command: fetches, reports working tree,
  ahead/behind, the other person's unmerged branches, a simulated merge with per-file class,
  owner, advice and the exact conflicting lines, then the manual commands. Exit 0 clean /
  1 attention / 2 cannot-check. It changes nothing: no file, ref or worktree of the user's.
- `.github/workflows/integration-radar.yml` — on push to `a/**`/`b/**`: simulate the merge into
  the latest phase branch, classify conflicts in the job summary (`contents: read`, no PR
  comments, no writes); when clean, run typecheck/lint/unit on the throw-away merged result.
- `.github/workflows/sync-radar.yml` — on phase-branch push: list every open `a/*`/`b/*` branch,
  who is behind, predicted conflicts with exact lines, and the safe sync commands.
- `tests/unit/collab/collab-tools.test.ts` — 17 tests on disposable repos: clean/conflicting
  merges, classification, exact-line output, byte-identical working trees, refs unchanged,
  fetch-failure and unknown-phase handling, a real bare-remote fetch, double-run worktree
  hygiene, cleanup that spares user worktrees, radar summary/outputs.
- `tests/unit/collab/integration-acceptance.test.ts` — 7 sequential steps on a disposable origin:
  two developers, each changing an existing feature and adding a new one, overlapping in one
  file; A integrates first; B is caught stale by the shipped tool (exit 1, behind 2, the exact
  conflicting lines); B syncs with uncommitted + untracked work preserved, keeps both
  implementations, re-validates; both sync; release to the disposable main; asserts every commit
  is an ancestor of main, no branch rewritten, all four features pass by running them, and the
  developers' scratch files are byte-identical at the end.

## Checks (real runs, 24 Dec, this machine)

- `pnpm test:unit` (full suite, `--maxWorkers=2`): **Test Files 99 passed (99), Tests 2552
  passed (2552)**, 436s. An earlier uncapped run during heavy parallel machine load had 3
  unrelated timeout failures (check-secrets --history hook, one ownership-guard case, one collab
  case) and 2 workers that never started; all pass capped and alone — load-sensitivity, noted.
- `tests/unit/collab/` standalone: 17/17 and 7/7.
- `pnpm typecheck`: exit 0.
- `pnpm lint`: 0 errors (68 pre-existing warnings in generated migrations, none in these files).
- `pnpm check:secrets`: PASS (525 tracked files).
- `node scripts/check-ownership.mjs phase-1/data-foundation`: run on this commit before the push;
  output in the pull request. All paths are Person B's (`scripts/`, `.github/`, `tests/`,
  `team/evidence/B/`).

## Held / not verified

- `docs/git-collaboration/` (audit, operations guide, integration playbook) stays local:
  `/docs/` is gitignored (line 31) and `docs/` has no OWNERSHIP row — committing it needs the
  owner's yes twice.
- No `package.json` script (`collab:status`) yet — shared file, its own tiny deps-style PR.
- GitHub branch-protection state unverified from this machine (`gh` not signed in).
- The radars' first real runs happen on GitHub after this push; not locally verifiable.
