# Owner answers, 29 Dec 2026 (Person A's packages)

Given in chat by the person who works as Durgam-vamshi and gives the owner approvals. Each question came with a suggestion.
Person B's packages: `team/evidence/B/2026-12-29_owner-answers.md`.

| Package | Answer | What it means |
|---|---|---|
| A-5.2 The market listing collector | **Not now** | Closed by decision, not built further. The collector stays off, nobody asks EveryWatch, and market notes are written by hand |
| A-6.6 Paid market-data pack | **Not now** | Closed by decision. The draft `ops/decisions/paid-market-data.md` stays with its blanks |
| A-6.8 Pages in more languages | **English only for now** | Closed by decision. The code for more languages stays |
| A-6.5 Discontinued, ladies’ and unique pieces | **Do not use the Internet Archive** | Still open. Use the brands' own sites and files they send, and list the brands with gaps. The guide names the archive, so this differs from it |
| A-6.9 Data supplied for blocked brands | **The owner asks the brands** | Still open. Six emails and the sheet are drafted; the owner sends them |
| A-2.1 Design system | **Copy a live page** | Still open. Colours, type and spacing come from one live brand page of the store; the owner sees before and after pictures first |
| A-1.3 Fresh-clone check | **The owner switches on the push hook** | Still open. After that the last check runs |
| `team/contracts/importers.md` (issue 96) | **Yes, agreed as a whole** | "Proposed" is taken out of the contract. Person B agrees by approving the pull request |
| A watch from the Shopify copy that its brand's site no longer shows (issue 142) | **Yes, list it** | The code already does this. Issue 142 is closed |

"Closed by decision" is not "finished": nothing in the done-when of A-5.2, A-6.6 or A-6.8 is claimed here. A later yes opens them
again.

## What changed in the files

- `team/contracts/importers.md`: agreed, and section 5 says that the archive is not used.
- `importers/docs/add-a-brand.md`: the guide no longer sends a reader to the archive; the example is marked "not used".
- `importers/tests/sourcing/test_guide_examples.py`: a new test fails when a settings file in `importers/configs/`
  names `wayback`. The runner itself does not refuse one that lies somewhere else.
- `tests/e2e/pages/load-extract.ts`: one comment no longer says "proposed".
