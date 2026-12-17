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
| 2026-12-16 | B-1.3 Catalogue tables and registry | done | team/evidence/B/2026-12-16_phase-1_B-1.3_catalogue-tables.md | merged (PR #12) after the admin-screen join fix (Person A's list is an array) | nothing |
| 2026-12-16 | B-2.1 Enquiry buttons and analytics events | done | team/evidence/B/2026-12-15_phase-2_B-2.1_enquiry-buttons.md | merged (PR #10) | nothing |
| 2026-12-16 | B-5.1 Market-note rules | done | team/evidence/B/2026-12-16_phase-5_B-5.1_market-note-rules.md | merged (PR #11) | AP-34 for the live run |
| 2026-12-16 | B-1.5 Evidence and pipeline tables | done | team/evidence/B/2026-12-16_phase-1_B-1.5_evidence-and-pipeline-tables.md | merged (PR #16) | nothing |
| 2026-12-16 | B-1.6 Save-time rules for brands and watches | done | team/evidence/B/2026-12-16_phase-1_B-1.6_save-time-rules.md | merged (PR #17) | nothing |
| 2026-12-16 | B-2.2 Store enquiry clicks | done | team/evidence/B/2026-12-16_phase-2_B-2.2_store-enquiry-clicks.md | merged (PR #18) | nothing |
| 2026-12-16 | B-2.12 Lead code lookup | done | team/evidence/B/2026-12-16_phase-2_B-2.12_lead-code-lookup.md | merged (PR #19) | nothing |
| 2026-12-16 | B-1.7 Audit log on every table | in progress | team/evidence/B/2026-12-16_phase-1_B-1.7_audit-log.md | built, all checks pass, review finding fixed; pull request into the phase branch; then B-1.9 (first migration, local part) | the pull request merge |
| 2026-12-16 | B-1.7 Audit log on every table | done | team/evidence/B/2026-12-16_phase-1_B-1.7_audit-log.md | merged (PR #20) | nothing |
| 2026-12-16 | B-1.9 First migration and the first change to the real database | in progress | team/evidence/B/2026-12-16_phase-1_B-1.9_first-migration-local.md | local part done: migration created (no DROP) and run on the local database; admin checks with screenshots (role check, lock, take-down of a test photo, see the evidence for A-1.8); clean-up script with tests; next: slice 10.2 on the real database | the owner at the keyboard (AP-6, AP-10, AP-11) |
| 2026-12-16 | B-2.3 Page data layer, cache purge and old-address redirects | in progress | team/evidence/B/2026-12-16_phase-2_B-2.3_page-data-layer.md | built, all checks pass (int 313, unit 1683), review findings fixed; pull request into the phase branch; speed and stopped-app checks wait for B-2.9/B-2.10 | the pull request merge |
| 2026-12-17 | B-1.1 Team scaffold (leftover: e2e only on the test database) | done | team/evidence/B/2026-12-13_phase-1_B-1.1_team-scaffold.md | finished on b/1.1-e2e-test-database (e2e guard 15/15, port refusal shown); pull request once Git is signed in | the owner signing Git in to GitHub again |
| 2026-12-17 | B-2.3 Page data layer, cache purge and old-address redirects | done | team/evidence/B/2026-12-16_phase-2_B-2.3_page-data-layer.md | merged (PR #22); speed and stopped-app checks run with B-2.9/B-2.10 | nothing |
| 2026-12-17 | B-1.11 Automatic checks on GitHub | in progress | team/evidence/B/2026-12-17_phase-1_B-1.11_github-checks.md | built and checked locally (scanner 18/18, hook tests 36/36); push the two tiny pull requests, then this one, and watch its first run | the owner signing Git in to GitHub again on this computer; B-1.9's real-database slice |
