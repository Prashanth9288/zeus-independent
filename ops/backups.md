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

A trigger may fire more often than the schedule (for example every hour): a job that is not due does nothing beyond
deleting unencrypted leftovers. One run at a time holds the folder through `zi-backup.lock`; a second run is refused
and alerts. A stop signal (Ctrl-C, a closed window, a stop from the host) deletes the unencrypted copy, empties the
test database, alerts and lets go of the lock.

## Settings

| Setting | What |
|---|---|
| `ZI_BACKUPS` | `on` switches the two jobs on. Anything else: they do nothing and say so. |
| `ZI_BACKUP_DIR` | The folder the encrypted copies are kept in: an absolute path to a folder that exists, is not a link (nor reached through one) and is outside the repository and any git checkout. Until the owner chooses the place (AP-10, AP-28), a folder on this computer. Never a synced folder (OneDrive, Dropbox). Only the account that runs the job may read it: the unencrypted copy lives there while a job runs, and on Windows the file mode does not restrict it, so set the folder's own permissions. |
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
- `zi-backup.lock`: present while a run holds the folder, with its process, computer and start time. A lock left by a
  run on this computer that no longer exists (a killed run, a power cut) is taken over by the next run.
- An unencrypted `*.dump.part` or `zi-backup-restore-test.dump`, and an encrypted copy still being written
  (`*.dump.enc.part`), exist only while a job runs; the next run of either job deletes any that a killed run left
  behind. A copy gets its `.dump.enc` name only when it is whole.

## The keep rule

Kept: the newest copy of each of the last 7 days, 4 weeks and 6 months that have one (at most 17 copies). The newest
copy and the copy just taken are always kept. The rule runs only after a good backup, only on this job's own file
names and only on copies that have their manifest (a copy without one takes no place and is left alone).

## When a job fails

Every failure, a count mismatch included, sends one critical alert through `sendAlert()` (B-3.4, contract C7), check
`backups`, and the job exits with 1. Until the job is wired on the host (B-3.3, AP-28) the alert is the log line
`monitoring_alert`; the email channel of `ops/alerts.md` (AP-20) is chosen there. Messages never show an address, a
password, a login, a path or a row: an alert carries only messages the script wrote itself and, for anything else, the
failed step and its error code (for example "counting the source failed (ENOTFOUND)"). When pg_dump or pg_restore
fails, the alert gives its exit code; its error lines, with quoted values hidden, are in the job's log.

What to do:

1. Run `status`, then the failed command by hand, and read its message.
2. "the source changed while the copy was taken": nothing to do, the next run takes it again (or run it when nothing
   writes).
3. "not the file its manifest describes", "could not be decrypted" or "the manifest of ... is damaged": the copy is
   damaged or the key is wrong. Do not delete it: move the copy and its manifest out of `ZI_BACKUP_DIR` into a folder
   of their own, run `backup` (the newest copy left now decides whether one is due; with none left one is taken at
   once), then `restore-test`, and tell the owner.
4. "is not encrypted", "an unencrypted copy is still in the backup folder" or "delete ... by hand": delete that file
   now.
5. "another backup run is going": wait for it. If no run is going (a run killed on another computer, or a lock that
   cannot be read), delete `zi-backup.lock` and any `*.part` or `zi-backup-restore-test.dump` file in the backup
   folder.
6. "was interrupted": a stop signal ended the run; the alert names anything left to delete by hand. The next run
   carries on.
7. "the test database could not be emptied": run `pnpm test:int`, which empties it (or wait for the next restore test).
8. Counts differ: tell the owner; do not delete any copy until the cause is known.
9. "<step> failed (<code>)": the code says what went wrong (a connection, a full disk); fix that and run it again.

## Restoring a copy for real

Only Person B with the owner present (AP-6), dry run first, into a new empty database (never over the live one):
decrypt the copy with `decryptFile` (or the restore test's steps) and restore it with `restoreArgs`: its `args` are
pg_restore's whole command line (the address without its password) and its `env` holds the password in `PGPASSWORD`
for pg_restore's environment only. Never type the password into a command line. The runbook for the real move is part
of B-3.3.

## Held for the owner

- **AP-10, AP-28:** where the copies are kept (the destination), a paid backup add-on (for example Render's own
  backups) inside the written monthly limit, and the real schedule: one row each for the backup and the restore test
  in `ops/schedules.md`, which B-3.3 writes (it does not exist yet).
- **AP-28 (B-3.3):** the trigger on the host, the standing credential and `ZI_BACKUP_KEY` in the host's own settings,
  and the alert channel.
- **AP-6:** the first backup and restore test of the real database, with the owner present.
