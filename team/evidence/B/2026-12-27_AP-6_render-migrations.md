# AP-6: three merged migrations applied to the real (Render) database

Date: 27 Dec 2026. Person B, with the owner present in chat, who answered "Yes, today with me" to the dry-run-first
plan and "Yes, apply them now" after the dry run. Code at `origin/phase-1/data-foundation` = `5bd337a`.

## What was missing

Read-only status of the real database before anything ran:

| | Applied migrations | brands | watches | photos | users |
|---|---|---|---|---|---|
| Real, before | `20261216_161516_initial`, `20261217_031824_two_factor` | 0 | 0 | 0 | 1 |

Missing: `20261223_080932_leads_quote` (B-6.12), `20261224_063810_link_checks` (B-5.4) and
`20261224_120029_lookup_log` (B-5.2). The phase branch holds no other migration.

## Dry run on a copy

1. Took the heavy lock; the main folder was clean (only the allowed untracked campaign report, sha256 checked before and
   after) and was detached at `5bd337a`, then switched back.
2. `pg_dump -Fc -n public` of the real database into the git-ignored `data/backups/` (140,868 bytes).
3. Render adds its own column option `pg_attver` (269 `ALTER TABLE ... ALTER COLUMN ... SET (pg_attver=...)` lines),
   which stock PostgreSQL 18 refuses (`unrecognized parameter "pg_attver"`). The copy was turned into SQL with
   `pg_restore -f`, those lines were left out, and the rest was loaded into the **test** database (`*_test`, on this
   computer, checked with `testTargetProblems`). This changes only the copy.
4. `pnpm payload migrate` against the test copy: all three migrated, no error. `migrate:status`: five, all "Yes".
   Counts on the copy were the same before and after (0, 0, 0, 1).
5. The test database was emptied again and the copy (dump and SQL) deleted.

## The real run

`pnpm payload migrate` with the real `DATABASE_URL`, after the owner's yes:

```
Migrating: 20261223_080932_leads_quote   Migrated (109ms)
Migrating: 20261224_063810_link_checks   Migrated (127ms)
Migrating: 20261224_120029_lookup_log    Migrated (126ms)
Done.
```

| | Applied migrations | brands | watches | photos | users |
|---|---|---|---|---|---|
| Real, after | all five above | 0 | 0 | 0 | 1 |

No row was changed or deleted. No address, password or row was printed: the helper printed only counts and migration
names, and tool messages had addresses hidden. The helper lived in the git-ignored `data/` folder and was deleted after
the run.

## Notes and what stays held

- The node `pg` driver printed its usual warning about `sslmode` meaning; the connection worked. Nothing changed.
- No undo is planned. If ever needed, see the B-6.12 migration evidence: count the quote leads first; rolling back the
  code only is the safer way back.
- Still held: B-6.6's migration (its PR #93 is not merged), the real data load (B-1.12, AP-12, Person A's real
  files), staging and every deploy (the owner said "Not today").
