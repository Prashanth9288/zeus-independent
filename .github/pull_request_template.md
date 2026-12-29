<!-- Fill in every field. Open the pull request into the phase branch your branch was cut from, never into main. -->

## 1. Package id

<!-- For example B-1.1 (one package part per branch: b/<number>-<short-name>, a/<number>-<short-name>) -->

## 2. Files changed

<!-- Every file this pull request adds, changes or deletes. -->

-

## 3. Test results

<!-- The real result lines of each command, copied from the terminal. -->

- `pnpm typecheck`:
- `pnpm lint`:
- `pnpm test:unit`:
- `pnpm test:int` (only if a table, access rule or hook changed):

## 4. Evidence file

<!-- team/evidence/B/YYYY-MM-DD_<phase>_<id>_<short-name>.md or team/evidence/A/... -->

## 5. Owner approvals used

<!-- AP numbers, the date, and how the owner said yes; "none" if none. -->

## 6. Result lines of `pnpm check:ownership`

<!-- Paste every line it printed, ending with "check:ownership: PASS". -->

```text
```

## 7. What the other person must do next

<!-- Reviews, merges of the phase branch, contract changes, [for A] / [for B] issues; "nothing" if nothing. -->

## 8. Delegated work

<!--
Does this pull request change a file of the other person (team/OWNERSHIP.md decides, never the branch name)?
Only as work that person delegated to you. Then replace "none" below with one line naming the files' owner and the
package, for example "Delegated by: B (B-2.5)" (or A), and ask that person for review. The pr-target check fails until
that person has approved the latest commit; every new push needs a new approval. A change to the other person's file
without this line fails the checks. Leave "none" when you change only your own files.
-->

Delegated by: none
