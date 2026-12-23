# Backups (B-3.8)

The scheduled backup of the database and the scheduled restore test. Code: `scripts/backup-production.ts`; the
one-off proof it extends is `scripts/check-backup.ts` (B-1.14). **Switched off** until the owner's yes: the real
schedule, the place the copies are kept and any paid backup add-on wait for AP-10 and AP-28; the first run on the real
database waits for AP-6.

## What it does

| Command | What |
|---|---|
| `pnpm tsx scripts/backup-production.ts backup` | When a backup is due (the newest is a day old or more): counts brands, watches, photos and users (read-only), takes a `pg_dump -Fc` copy of the `public` schema, counts again (a source that changed meanwhile fails the run), encrypts the copy, writes its manifest, deletes the unencrypted copy, then applies the keep rule. |
| `pnpm tsx scripts/backup-production.ts restore-test` | When a restore test is due (the last pass is a week old or more): checks the newest copy against its manifest (SHA-256), decrypts it, restores it into the **test** database with exactly `restoreArgs` (B-1.10), compares the four counts with the manifest, then deletes the unencrypted copy and empties the test database again, whatever happened. A pass is noted as `restore-test-<time>.ok`. |
| `pnpm tsx scripts/backup-production.ts status` | Says whether backups are switched on, the newest backup, the last restore test and whether each is due. Reads file names and manifests only. |

A trigger may fire more often than the schedule (for example every hour): a job that is not due does nothing.

## Settings

| Setting | What |
|---|---|
| `ZI_BACKUPS` | `on` switches the two jobs on. Anything else: they do nothing and say so. |
| `ZI_BACKUP_DIR` | The folder the encrypted copies are kept in: an absolute path to a folder that exists, is not a link and is outside the repository. Until the owner chooses the place (AP-10, AP-28), a folder on this computer. Never a synced folder (OneDrive, Dropbox). |
| `ZI_BACKUP_KEY` | 32 random bytes in base64 (for example `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Without it nothing is copied: a copy holds password hashes and is never kept unencrypted. Kept in a password manager; a copy cannot be read without it. The owner enters it in the host's own settings (B-3.3). |
| `ZI_PG_BIN` | The PostgreSQL 18 client tools folder (as in B-1.14). |
| `DATABASE_URL` | What `backup` copies. Only a database on this computer, unless the owner-only switch `--real-database-owner-present` is typed (AP-6). |
| `DATABASE_URL_TEST`, `ZI_TEST_DB_NAME` | The test database `restore-test` restores into; it passes the same checks the tests make before they erase anything. |

## The files in `ZI_BACKUP_DIR`

- `zi-backup-<UTC time>.dump.enc`: one encrypted copy. Format: `ZIBK1\n`, a 12-byte IV, AES-256-GCM ciphertext, the
  16-byte tag. A changed or cut file, or the wrong key, fails to decrypt.
- `zi-backup-<UTC time>.json`: its manifest: name, time, the four counts, the SHA-256 and size of the encrypted file.
  A copy without its manifest does not count as a backup.
- `restore-test-<UTC time>.ok`: a passed restore test, naming the copy it tested.
- An unencrypted `*.dump.part` or `zi-backup-restore-test.dump` exists only while a job runs; the next backup deletes
  any that an interrupted run left behind.

## The keep rule

Kept: the newest copy of each of the last 7 days, 4 weeks and 6 months that have one (at most 17 copies). The newest
copy is always kept. The rule runs only after a good backup and only on this job's own file names.

## When a job fails

Every failure, a count mismatch included, sends one critical alert through `sendAlert()` (B-3.4, contract C7), check
`backups`, and the job exits with 1. Until the job is wired on the host (B-3.3, AP-28) the alert is the log line
`monitoring_alert`; the email channel of `ops/alerts.md` (AP-20) is chosen there. Messages never show an address, a
password or a row.

What to do:

1. Run `status`, then the failed command by hand, and read its message.
2. "the source changed while the copy was taken": nothing to do, the next run takes it again (or run it when nothing
   writes).
3. "not the file its manifest describes" or "could not be decrypted": the copy is damaged or the key is wrong. Do not
   delete it; take a new backup at once and tell the owner.
4. "An unencrypted copy is still in the backup folder" or "delete ... by hand": delete that file now.
5. "the test database could not be emptied again": run `restore-test` again or `pnpm test:int`, which empties it.
6. Counts differ: tell the owner; do not delete any copy until the cause is known.

## Restoring a copy for real

Only Person B with the owner present (AP-6), dry run first, into a new empty database (never over the live one):
decrypt the copy with `decryptFile` (or the restore test's steps) and restore it with `restoreArgs`. The runbook for
the real move is part of B-3.3.

## Held for the owner

- **AP-10, AP-28:** where the copies are kept (the destination), a paid backup add-on (for example Render's own
  backups) inside the written monthly limit, and the real schedule: one row each for the backup and the restore test
  in `ops/schedules.md`, which B-3.3 writes (it does not exist yet).
- **AP-28 (B-3.3):** the trigger on the host, the standing credential and `ZI_BACKUP_KEY` in the host's own settings,
  and the alert channel.
- **AP-6:** the first backup and restore test of the real database, with the owner present.
