# When a site blocks a run

A run stops at the first 401, 403, 429, bot check or human check. Its status is `blocked`, the exit code is 3, and
`data/runs/<number>/result.json` says what was seen.

**Never work round it.** No other address, no other name for our program, no browser automation, no proxy, no waiting and
trying again in a loop.

1. Stop running that brand.
2. Tell the owner: the brand, the address, the reason from `result.json`.
3. The brand needs data from the owner or from the brand itself. Ask for a spreadsheet and load it with the `csv` kind
   ([add-a-brand.md](add-a-brand.md)).
4. If the brand gives permission for automatic reading in writing, keep that with the owner and ask before running again.

A page that `robots.txt` disallows is not fetched at all. That is the same rule: ask for a file.

Terms of use that forbid automatic reading, allow private use only, or ask for permission before a commercial use count as a
block too, even when the site answers. The importer cannot see them, so a person reads them first. Such brands are listed in `_FILE_ONLY` in `zi_importers/config.py`, and
a settings file that would read their site is refused. A brand leaves the list only when it has allowed the reading in writing
and the owner has said yes.
