# A-4.1 Theme removal list (DRAFT)

Person A, 25 Dec 2026. **Written from the guide and the PRD. The live theme has not been looked at and nothing has been
changed.** The work itself waits for Gate 3, A-3.6 and the owner's yes (AP-33).

## Remove, in one unpublished copy

| Item | Expected | Found in the live theme | Removed in the copy |
|---|---|---|---|
| `sections/zi-brand.liquid` | 1 | | |
| `sections/zi-watch.liquid` | 1 | | |
| `sections/zi-hub.liquid` | 1 | | |
| `snippets/zi-data-<brand>.liquid` | 58 (snapshot of 7 Dec 2026; older papers say 61) | | |
| `snippets/zx-styles*` | not stated | | |
| `templates/page.zeus-independent.json` | 1 | | |

List every file name found, one line each, before removing anything. The names come from the final export's `manifest.json`
(`theme_data_files`) for the data files, and from the theme's file list for the rest.

## Keep

- The menu link (Luxury Watches > Independent Brands).
- Every other file. If another file mentions one of the removed files, stop and tell the owner.

## Steps

| # | Step | Who | Done on |
|---|---|---|---|
| 1 | Agree the change with everyone who shares the theme (ring designer, charter pages) | Person A | |
| 2 | Free one theme slot: choose the unused theme, download a copy, remove it (the store is at its limit of 20) | the owner | |
| 3 | Download a backup of the live theme; note its place and SHA-256 below | Person A | |
| 4 | Give theme-edit access for this package only | the owner | |
| 5 | Make ONE unpublished copy and remove the files above from it | Person A | |
| 6 | Compare the copy with the backup: only the listed files differ | Person A | |
| 7 | Publish the copy (O-4.1) | the owner | |
| 8 | Take the theme-edit access away | the owner | |

Backup stored at: ______  SHA-256: ______  Theme it was taken from: ______
