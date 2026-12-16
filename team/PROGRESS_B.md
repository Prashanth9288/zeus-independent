# Person B progress

One line per working day: date | package | status | evidence | next step | waiting for. Status is one of: not started,
in progress, blocked, done (guide section 7.7). Only Person B edits this file.

| Date | Package | Status | Evidence | Next step | Waiting for |
|---|---|---|---|---|---|
| 2026-12-13 | B-1.4 Stand-ins that Person A builds against | in progress | team/evidence/B/2026-12-13_phase-1_B-1.4_stand-ins.md | built and review fixes committed, not merged: open the pull request into the phase branch; once merged, tell Person A the same day that A-2.1, A-2.3, A-2.4, A-2.5 and A-2.9 can build against the stand-ins | the Day-0 push, Person A's GitHub name and Person A's review |
| 2026-12-15 | B-2.1 Enquiry buttons and analytics events | in progress | team/evidence/B/2026-12-15_phase-2_B-2.1_enquiry-buttons.md | pushed (`b/2.1-enquiry-buttons`, 3aaff44), two independent checks done and fixed; the owner opens the pull request into the phase branch | the owner's pull request and Person A's review |
| 2026-12-16 | B-1.3 Catalogue tables and registry | in progress | team/evidence/B/2026-12-16_phase-1_B-1.3_catalogue-tables.md | built, checked (database tests 94/94, typecheck 0 after type generation), review fixes in; push once A-1.3 is merged | Person A's A-1.3 (`collectionsA`, `adminScreensA`, `ActivateBrandButton`) |
| 2026-12-16 | B-1.5 Evidence and pipeline tables | in progress | team/evidence/B/2026-12-16_phase-1_B-1.5_evidence-and-pipeline-tables.md | built on a local-only branch over B-1.3, checked (184/184), review fixes in; cut `b/1.5-...` from the phase branch after B-1.3 is merged | B-1.3 merged |
| 2026-12-16 | B-1.6 Save-time rules for brands and watches | in progress | (written with the review) | built on a local-only branch over B-1.3, 39/39 and 11 of 11 deliberate breaks caught; independent review running | B-1.3 merged |
