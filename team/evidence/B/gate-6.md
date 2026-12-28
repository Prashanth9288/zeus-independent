# Gate 6 summary: More brands (written by B-6.4)

Written by Person B on 27 December 2026, from the code on `phase-1/data-foundation` (commit 5bd337a) and the
evidence files named below. Gate 6 is signed by the owner in package G-6 (approval AP-39). Person B writes this file
and tells the owner, who copies it into the documents folder's evidence index and progress log. Nobody but the owner
writes in the documents folder.

**Result today: the gate cannot be signed yet.** G6.3: **met** on 27 December 2026 (500 brands and 50,000 made-up watches, every budget met; the sitemap list at its budget, see `ops/checks/scale-test.md`). The other two checks wait for work that is not done: no brand has a wave settings file or a draft import yet, and nobody new
has timed adding a brand from the guide.

| Check | What must be true | Result | Evidence |
|---|---|---|---|
| G6.1 | Per brand: the owner approves before it goes live | **Not yet.** No wave brand has been loaded or reviewed, so there is nothing to approve. Only the owner may preview or activate a brand, one brand at a time (A-1.13, `src/server/activation/activate-brand.ts`); the wave reviews are B-6.5, B-6.7, B-6.8 and B-6.10 | G-6 (owner); Person A's wave plan: `team/evidence/A/wave-plan.md` (draft, most brands not named yet) |
| G6.2 | A new brand is added in under an hour from the guide | **Not yet.** The importer guide is written and the wave settings check is built, but no person has tried the guide with a clock, and no brand has a settings file | `team/evidence/A/2026-12-23_phase-5_A-5.9_importer-guide.md`, `team/evidence/A/2026-12-24_phase-5_A-5.9_cold-try.md`, `team/evidence/A/2026-12-23_phase-6_A-6.2_wave-checks.md` (A-6.3 times the try) |
| G6.3 | The design holds at 500 brands and 50,000 watches | See `ops/checks/scale-test.md` | `ops/checks/scale-test.md`, `team/evidence/B/2026-12-27_phase-6_B-6.4_scale-test.md`, `tests/integration/scale.int.test.ts` |

## What the owner does at G-6 (section 11.6)

Per brand: review the preview, the photos' permission state and the exceptions, then activate. Approve each wave.
Supply files for the brands whose sites block automatic reading (Girard-Perregaux, Ulysse Nardin, Habring2, Vianney
Halter, J.N. Shapiro, Parmigiani photos; Person A's sheet: `team/evidence/A/2026-12-23_phase-6_A-6.9_supplied-files.md`).
Tick the evidence for any 'Under retail' badge (`team/evidence/A/2026-12-23_phase-6_A-6.7_under-retail-evidence.md`).

## Not gate checks

A-6.6 to A-6.9, B-6.1 to B-6.3, B-6.6, B-6.9, B-6.11 and B-6.12 are not gate checks. Each is accepted when the other
person has approved its pull request and the author has merged it, after any approval its own block names.
