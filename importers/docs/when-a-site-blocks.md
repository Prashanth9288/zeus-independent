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
