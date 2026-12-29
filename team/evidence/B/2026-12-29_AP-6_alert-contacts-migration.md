# AP-6: the B-6.6 migration (`alert_contacts`) applied to the real (Render) database

Date: 29 Dec 2026. Person B, with the owner present in chat, who asked to "start the real database session now".
Code at `origin/phase-1/data-foundation` = `dac9271`. Same method as `2026-12-27_AP-6_render-migrations.md`.

## Before (read-only)

| | Applied migrations | brands | watches | users | leads | `alert_contacts` |
|---|---|---|---|---|---|---|
| Real, before | the five of 27 Dec | 0 | 0 | 1 | 0 | no |

Missing: `20261226_065340_alert_contacts` (B-6.6, merged in PR #93). The phase branch holds no other migration.

## Dry run on a copy

1. Took the heavy lock. The main folder held only the allowed untracked campaign report (SHA-256 checked before and
   after). It was detached at `dac9271`, then switched back.
2. `pg_dump -Fc -n public --no-owner --no-privileges` of the real database into the git-ignored `data/backups/`
   (155,806 bytes). The connection settings went to the tool as `PG*` variables of that one process, never on a command
   line.
3. `pg_restore -f` turned the copy into SQL; its 300 `pg_attver` lines (Render's own column option, which stock
   PostgreSQL 18 refuses) were left out; `psql -v ON_ERROR_STOP=1` loaded it into the **test** database (`*_test` on
   this computer, checked with `testTargetProblems` and the live database name).
4. `pnpm exec payload migrate` against the test copy: `Migrated: 20261226_065340_alert_contacts (141ms)`. Counts before
   and after on the copy: brands 0, watches 0, users 1, leads 0. Migrations 5 became 6; `alert_contacts` appeared.
5. The test database was emptied again. The SQL copy, the dump and the helper (git-ignored `data/tmp/`) were deleted.

## The real run

`pnpm exec payload migrate` with the real `DATABASE_URL`:

```
Migrating: 20261226_065340_alert_contacts
Migrated:  20261226_065340_alert_contacts (127ms)
Done.
```

| | Applied migrations | brands | watches | users | leads | `alert_contacts` |
|---|---|---|---|---|---|---|
| Real, after | all six | 0 | 0 | 1 | 0 | yes |

No row was changed or deleted. Nothing printed an address, a password or a row: the helpers printed only counts,
migration names and tool exit codes.

## Not done in this session, and why

- **B-1.12 (the real load) and everything after it** (B-1.13 reconcile, B-1.14's full proof, B-1.15, the loads of
  B-2.11 and B-2.13): the three normalised files of A-1.11 are not on this computer, and the `from-A` folder of the
  shared folder (guide section 3.2) does not exist here.
- **B-1.14 backup proof on the real database:** `scripts/check-backup.ts` needs the owner-only switch of
  `src/lib/source-database.ts`, which a person types; and its done-when needs the loaded rows. It runs after B-1.12.
- **B-1.9 slice 10.2** (the role check with an editor, a sales user and a test watch, then the system user and its key):
  needs the owner at the keyboard to create the users and save the key in their password manager.
- B-6.6 stays switched off (`ZI_SAVE_ALERTS`); switching it on still waits for AP-40 and AP-25.
