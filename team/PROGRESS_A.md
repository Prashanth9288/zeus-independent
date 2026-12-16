# Person A progress

One line per working day: date | package | status | evidence | next step | waiting for. Status is one of: not started,
in progress, blocked, done (guide section 7.7). Only Person A edits this file.

Each package of 2026-12-15 has its own branch, cut from `origin/phase-1/data-foundation` (`a/1.6-links-and-exceptions` is
stacked on `a/1.5-image-link-rule`, because its parity test reads A-1.5's files). This file is in the A-1.3 branch (the
guide says A-1.3 creates it); the evidence files of the other three packages arrive with their own branches.

| Date | Package | Status | Evidence | Next step | Waiting for |
|---|---|---|---|---|---|
| 2026-12-14 | A-1.1 Python project, write-blocker, shop-domain check | done, merged into phase-1/data-foundation (dbe4e17) | team/evidence/A/2026-12-14_phase-1_A-1.1_python-skeleton.md | none | the owner: plan v2 Task 11 and 12 and the tools folder shared |
| 2026-12-14 | A-1.2 Polite fetcher | done on branch a/1.2-polite-fetcher (f04536a); pull request #5 is noted as open in the local note and was not checked | team/evidence/A/2026-12-14_phase-1_A-1.2_polite-fetcher.md (on that branch) | confirm the pull request, then merge when Person B has reviewed | Person B's review |
| 2026-12-15 | A-1.5 Photo-link rule and shared examples | done, committed on a/1.5-image-link-rule, not pushed | team/evidence/A/2026-12-15_phase-1_A-1.5_image-link-rule.md (on that branch) | push and open the pull request into phase-1/data-foundation | Person A's yes to push |
| 2026-12-15 | A-1.3 Person A's first day and stand-ins | in progress, committed on a/1.3-stand-ins, not pushed: steps 2 and 3 done and tested; step 1 (fresh clone and scripts/fresh-clone-check.ps1) not done | team/evidence/A/2026-12-15_phase-1_A-1.3_stand-ins.md | Person A runs the fresh-clone check on their own computer; then done | Person A on their own clone; Person B's review of the proposed props |
| 2026-12-15 | A-1.4 Shopify reader and export runner (offline) | done offline, committed on a/1.4-shopify-reader, not pushed; never run against the real store (that is A-1.9) | team/evidence/A/2026-12-15_phase-1_A-1.4_shopify-reader-export.md (on that branch) | push and open the pull request; at A-1.9 run check_access first | Person A's yes to push; the owner's three read-only Shopify values (O-1.2) and approval AP-9 |
| 2026-12-15 | A-1.6 Normalise old records and list every claim (offline) | in progress, committed on a/1.6-links-and-exceptions, not pushed: links.py, the shared-vectors parity test, HOLD_TEXT and write_exceptions done; the normalisers and claim functions not started | team/evidence/A/2026-12-15_phase-1_A-1.6_links-and-exceptions.md (on that branch) | build page_claims, quotes_a_price, claim_rows and the three normalisers | the owner: plan v2 Task 12 and the saved Shopify samples; B-1.3 (data-model.md, C5); A-1.5 merged |
