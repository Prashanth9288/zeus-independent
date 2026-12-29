# Brand search copy (B-2.11)

Each brand page can carry its own search title and search description. They live in a comma-separated file in this
folder, and `scripts/load-seo-copy.ts` puts them on the brands. Person A's page head (`src/lib/seo/copy.ts`) shows them
on the brand page; a brand without its own words gets words built from its facts.

**Status:** `brand-seo-58-live.csv` holds our words for the 58 live brands, each line read and approved by the owner
on 28 Dec 2026 (AP-17). Loading them into the real database is still held (AP-6, after B-1.12, with the owner present).

## The file

The first line is always this header:

```
handle,seo_title,seo_description,owner_approved
```

Then one line per brand:

| Column | What goes in it | Rules |
|---|---|---|
| `handle` | the brand's handle, as in the admin | lowercase letters, digits, `-` and `_` (the rule of `src/domain/rules/handle.ts`); each handle once |
| `seo_title` | our own title for the brand page | 15 to 41 characters; the page adds ` \| Zeus Independent` (60 in all), and anything longer is cut |
| `seo_description` | our own description for search results | 70 to 155 characters |
| `owner_approved` | empty, or `yes` once the owner has read and approved the line | an active (live) brand only takes lines marked `yes` |

- Put a field in double quotes when it has a comma in it; write a double quote inside a field as two (`""`).
- No two titles and no two descriptions may be the same, in the file or across the brands in the database (case and
  spacing are ignored when comparing).
- No price, currency, amount or discount, ever (`$`, `€`, `INR`, `Rs`, `MRP`, "price", "cost", `12,000`, `40%`,
  "under retail" and so on): prices stay blank until the owner approves them, and the under-retail badge is the
  owner's alone. A plain number such as a reference is fine.
- No invisible characters (zero-width spaces, direction marks) and no control characters.
- The words are ours. Never copy a brand's, a supplier's or another shop's text. The loader refuses a line that repeats
  eight words in a row from the brand's stored story, why-collectible or production note, but it cannot see other
  websites: writing afresh is the writer's job.
- Save the file as UTF-8. Excel's "CSV UTF-8" is fine.

`brand-seo.example.csv` shows one made-up brand, `sample-atelier`, unapproved. Every `.csv` in this folder is checked by
`tests/unit/seo-copy.test.ts`, so a file with a broken line fails the tests before it can be loaded.

## Loading (held until AP-17 and AP-6)

1. Dry run first. It writes nothing and lists what it would set, what it refuses and why, handles it does not know, and
   brands that have no line yet:

   ```
   pnpm tsx scripts/load-seo-copy.ts --file ops/seo-copy/<file>.csv
   ```

2. Read the list with the owner. Then the same command with `--apply` writes only `seoTitle` and `seoDescription`:

   ```
   pnpm tsx scripts/load-seo-copy.ts --file ops/seo-copy/<file>.csv --apply
   ```

- It is all or nothing. The whole file is refused if any line breaks a rule. With `--apply`, nothing is written if any
  line is refused against the database (copied words, words another brand has, an active brand without approval) or
  names a handle the database does not have. The saves run in one transaction, so a save that fails undoes the others.
- Only `seoTitle` and `seoDescription` are sent. The brand's own save rules still run, as on any save in the admin
  (`src/hooks/enforce-brand-rules.ts`: for a brand that is not active, that keeps its watches off the live site too).
- `owner_approved` is checked when the file is loaded. A draft brand loaded without it keeps its words if it goes live
  later, so the owner should approve every line before the real load (AP-17).
- It signs its work as the one system (importer) account and goes through the normal access rules.
- It runs only against a database on this computer. The real database needs the owner present (AP-6) and the
  owner-only switch from `src/lib/source-database.ts`, typed by a person at the terminal. Nothing in this repository
  passes it.
- It ends with exit code 1 if any line was refused or failed, or names a handle the database does not have.
