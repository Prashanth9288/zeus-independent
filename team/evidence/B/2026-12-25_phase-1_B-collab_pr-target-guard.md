# B-collab follow-up: the PR-target guard workflow (2026-12-25)

## 1. Why

PR #75 (A-2.4, branch a/2.4-brand-page) was merged into `main` instead of the phase branch:
GitHub's pull-request form defaults its base to the default branch, nothing checked the base,
and the repository had no protection. The owner's campaign order of 2026-12-25 (section 2)
asks for an automated PR-target validation workflow alongside the new main ruleset.

## 2. What it is

`.github/workflows/pr-target.yml`, one job (`pr-target`) with no permissions and no checkout:
it reads only the event's two branch names. A pull request whose head is `a/*` or `b/*` and
whose base is not `phase-*` fails at once with one line telling the author to edit the base.
Any other combination passes: `owner/*` release and sync branches into `main` or the phase
branch, and the phase branch itself into `main`, stay untouched. It re-runs on `edited`, so
fixing the base clears it without a new push.

## 3. How it holds

- On pull requests into the phase branch it runs as soon as this file is on the phase branch.
- For pull requests into `main` it becomes a required check in the `protect-main` ruleset
  once this file has reached `main` with the next release (until then the ruleset's required
  `checks` and merge-commit-only rules already gate `main`).

## 4. Checks

The file changes no code, so the proof is the workflow's own first runs: recorded in the pull
request once they exist. `pnpm check:ownership` (`.github/` is a Person B path) and
`check:secrets` run in the push hook; results in the pull request.
