# Contracts between Person A and Person B

A contract is a written agreement about a name, a shape or a promise that both people rely on (guide section 6.2).
Each contract file has **one writer**: only that person edits it, in a pull request the other person reviews, announced
in the daily sync. A change that breaks the other person's work needs the owner's yes. Anyone else asks the writer
through an issue (`[for A] ...` or `[for B] ...`) with the exact text wanted.

| File | Only writer | Holds | Created by |
|---|---|---|---|
| `data-model.md` | B | C1 table and field names and the extract's field list, C3 brand-policy keys, C4 `ShopifyVisibility`, C5 the price-quote hold text, C10 the seven ImportRuns status values, C11 redirect rows, C12 who may write and read each table | B-1.3 |
| `widgets.md` | B | C7 B's blocks and functions that A calls, C8 the `ImportPreview` part, C13 cache tags and purge, C14 the five analytics event names | B-1.4 |
| `pages-and-photos.md` | A | C8 the admin components registered by path and the activation endpoint, C15 A's blocks that B calls | A-1.3 |
| `shopify-copy.md` | A | C2 the shapes of the Shopify-copy files and the loader function names | A-1.6 |
| `importers.md` | A | C9 the market-listing contract, C10 the import-difference format | A-5.1 |

The shared example files of contract C6 live in `tests/vectors/` (one writer each): `web-link.json` by B (B-1.2) and
`image-link.json` by A (A-1.5); the TypeScript and Python tests both read them.

This README belongs to Person B (it sits in B's `team/contracts/` folder, see `team/OWNERSHIP.md`); the five contract
files above do not exist yet and are created by the packages named in the last column.
