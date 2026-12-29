# Final catalogue refresh, just before go-live (B-3.6)

Picks up what changed in the store since the 7 December snapshot, without losing an approval or a staff edit.

**State: not run.** It needs the Phase 1 gate (G-1), the repeat-import proof (`repeat-import.md`), Person A's fresh export
(A-3.1), and the owner's yes to AP-27 and AP-6. Person B runs it, the owner present.

`uv` runs inside `importers/`, so its paths start with `../`.

## Steps

| # | Do | Go on only when |
|---|---|---|
| 1 | Copy the hand-over from the shared folder `from-A`: the folders `export` and `cleaned` beside `sha256.txt`. In Git Bash, in that folder: `sha256sum -c --quiet sha256.txt` | It prints nothing. Then put `export` in `data/export/<date>` and `cleaned` in `data/normalised/<date>` |
| 2 | Read Person A's `summary.md` and `differences.csv` (from `compare_exports.py`) with the owner | The owner knows what will change |
| 3 | Take a backup and test it (`ops/backups.md`) | The restore test passes |
| 4 | Set the real address and the importer key for this window only. List the records: `pnpm tsx scripts/list-records.ts --out data/listings/refresh-before --real-database-owner-present` | Three counts |
| 5 | Dry run: `pnpm tsx scripts/load-brands.ts --file data/normalised/<date>/brands.jsonl`, then `uv run --directory importers python -m zi_importers.migrate.load --records ../data/normalised/<date>/records.jsonl` | Creates and updates match step 2; 0 rejected; the owner has read every conflict |
| 6 | The owner says yes. The same two commands with `--apply` | 0 failed |
| 7 | The same two once more with `--apply` | 0 created, 0 updated, the same conflicts |
| 8 | List again to `data/listings/refresh-after` and `--compare` the two | Only the watches of step 2 differ; no `status` differs on a record that was there before |
| 9 | Reconcile, straight from the hand-over: `uv run --directory importers --env-file ../.env python -m zi_importers.migrate.reconcile --export <from-A>/export --normalised <from-A>/cleaned --sha256 <from-A>/sha256.txt --snapshot <zi_brand_watch_totals_2026-12-07.csv> --reasons ../data/<reasons file>` | Exit 0: the hashes match and every difference has its reason |
| 10 | Extract: `pnpm tsx scripts/extract-loaded-rows.ts --real-database-owner-present`. Put the folder, with its `sha256.txt`, in the shared folder `from-B` | Person A confirms the hashes |
| 11 | The same day, tell Person A which old addresses were added, renamed or removed (below) | Sent |
| 12 | Close the window. Delete `data/listings/` | |

## What to expect

- **New watches and brands arrive as drafts.** They show on no page until the owner activates their brand.
- **A conflict is a staff edit the import left alone.** For each one the owner chooses: keep ours, or type the store's new
  value in by hand.
- **A value removed in the store is not removed here.** The loader never empties a field. Look for them in
  `differences.csv` (new value empty) and clear them by hand.
- **A watch removed from the store** is listed as "missing" and never deleted. The owner decides whether to retire it.
- **A watch renamed in the store** looks like one missing and one new. Tell Person A, because its old address needs a
  redirect (A-3.3).

## Result

| | Snapshot, 7 December | Before the refresh | After the refresh |
|---|---|---|---|
| Brands | about 123 | not run | not run |
| Watches | 4,769 | not run | not run |
| Active brands | 0 | not run | not run |

| Old address | Added, renamed or removed | New address |
|---|---|---|
| not run | | |

Run by ______ with the owner present, on ______.
