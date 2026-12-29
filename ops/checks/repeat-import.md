# Repeat-import proof (B-1.15)

Shows that running the import again changes nothing: no approval is lost and no edit by staff is overwritten.

**State: rehearsed on made-up records on 26 December 2026, not run on the real database.** The real run needs AP-6 (the
owner present) and at least one brand activated in O-1.3.

`scripts/list-records.ts` writes every field except `updatedAt` of every brand, watch and photo, with their lists. It only
reads. `--compare` names the records and fields that differ, never the values.

## Before you start

Set the real address and the importer key for this window only, as in the real load (B-1.12). On the real database each
`list-records.ts --out` line also needs `--real-database-owner-present`. Take a backup first.

Choose, and write down their current values:

- **Watch 1**: in the activated brand, with a photo, and with a title and a description.
- **Watch 2**: nobody has edited it. Its title will be changed in a copy of the file.
- **A brand to rename**: not the activated one, with no rules of its own (not Konstantin Chaykin, for example).

## Steps

| # | Who | Do | Expected |
|---|---|---|---|
| 1 | Editor | Change watch 1's title and description. Take its photo down | Saved |
| 2 | Owner | Change the address (handle) of watch 1 and of the chosen brand | Saved |
| 3 | B | `pnpm tsx scripts/list-records.ts --out data/listings/before` | Three counts |
| 4 | B | Run the brand loader, then the watch loader, both with `--apply` | 0 created, 0 updated, **1 conflict: watch 1**, "edited here since the last import" |
| 5 | B | List to `data/listings/after`, then `--compare data/listings/before data/listings/after` | `Identical` |
| 6 | B | Copy `records.jsonl`. In the copy change the **title** of watch 1 and of watch 2. Run the watch loader on the copy | 1 updated (watch 2), 1 conflict (watch 1) |
| 7 | B | Run it again | 0 updated, the same conflict |
| 8 | B | Run the watch loader on the real file | 1 updated: watch 2 has its own title back |
| 9 | B | List and compare with `before` | Only watch 2, and only its import notes: `import_hash`, `import_run_id` or `imported_at`, or `Identical` |
| 10 | Owner | Put back the title, description, both addresses and the photo permission | Saved |
| 11 | B | Run the watch loader on the real file once more | 0 updated, 0 conflicts |

## Good to know

- **The conflict in step 4 is the proof, not a fault.** The loader saw the staff edit and left it alone.
- **Change a value that is already there in step 6.** The loader never empties a field: a description added to a watch that
  had none would stay after step 8 and has to be removed by hand (A-1.10's evidence says the same).
- If watch 1 has been active, a redirect from its test address to its real one stays after step 10. It does no harm.
- Delete `data/listings/` afterwards. Never commit it.
