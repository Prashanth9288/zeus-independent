# Finish checks of A-1.6, A-1.10, A-5.1, A-5.5, A-5.7 and A-5.10

Person A, 28 Dec 2026. Run on a trial merge of the phase branch with every open pull request of that evening. The code of all
six is merged (#69, #78, #92, #126, #141). Owner approvals used: AP-3, given by the user on 28 Dec 2026 ("Treat the owner
approvals (AP-n) as given by me"), and AP-35, the owner's yes of 28 Dec 2026.

| Package | The guide's finish check | Result | Finished? |
|---|---|---|---|
| A-1.10 Watch loader | the tests against the fake database double pass; the hold text is the same in TypeScript and Python; the public functions are written down | 238 passed; the text is identical in `claims.py`, `activation.ts`, `data-model.md` and `shopify-copy.md`; "Loader functions" is in `shopify-copy.md` | **yes** |
| A-5.1 Importer framework | a sample brand gives the same files twice; an empty difference ends as `applied`; a bot check ends with exit 3 | 67 passed, one test for each | **yes** |
| A-5.5 JSON importers | "Saved responses give correct records; a shop price never reaches an estimate field" | 18 passed, on made-up saved answers (see below) | **yes, as the guide words it** |
| A-5.7 Importer alerts | "A failed run and a near-full quota each raise one alert" | 17 passed, one test for each; the daily run calls the three checks (#126) | **yes** |
| A-5.10 Monthly check | "Two saved snapshots a month apart produce the right new, discontinued and changed flags" | 5 passed, on made-up snapshots | **yes** |
| A-1.6 Normalisers | the tests pass and the parity test reads both example files | 352 passed, both files read | **no: held** |

**Why A-1.6 is held.** Its finish check passes, but the guide also says to build it "from the saved samples". Those are the
owner's real Shopify samples, and they are not on this computer. All its tests use made-up data. It counts as finished once
it has read the real samples, or the real export of A-1.9.

## Deliberate breaks

8 of 8 caught, one at a time, each put back afterwards:

| Break | Tests that failed |
|---|---|
| A-1.6: another hold text | 1 |
| A-1.6: photos from any host | 26 |
| A-5.1: an empty run waits for approval | 1 |
| A-5.1: a bot check ends as an ordinary failure | 1 |
| A-5.3: the archive credit is lost | 1 |
| A-5.5: a shop price may be read | 2 |
| A-5.10: discontinued watches are not flagged | 1 |
| A-5.10: changed facts are not flagged | 1 |

## To know

- **A-5.5 has read no real shop.** The one real shop tried, Laurent Ferrier's, answered the first request with 429 (too many
  requests). It was not tried again. A first real answer will come with a brand of a later wave.
- **A-5.7:** the quota check reads files on the computer that runs the importers. On the web host it says that it cannot see
  them. Where it runs is still to be decided (B-5.7).
- **A-5.1:** `team/contracts/importers.md` still says "Proposed" at its top. The owner and Person B have not agreed the whole
  file yet.
