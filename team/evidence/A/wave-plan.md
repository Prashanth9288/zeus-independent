# A-6.1 Wave plan (DRAFT for the owner, AP-39)

Person A, 25 Dec 2026. **Not complete: the guide and the PRD give the number of waiting brands (about 69 drafts, 65 after the
four exclusions) but name only the eight below.** The rest are the lines of the real `brands.jsonl` whose
`shopifyVisibility` is `hidden`; that file comes from the export (A-1.9, A-1.11). No site was visited for this list.

| Brand | Wave | Source type | Site blocks automatic reading | Settings file | The owner's yes |
|---|---|---|---|---|---|
| Chopard | 2 | to find out | not known | | |
| Franck Muller | 2 | to find out | not known | | |
| Anton Suhanov | 2 | to find out | not known | | |
| Girard-Perregaux | the owner decides (question 1) | file from the brand or the owner | yes | | |
| Ulysse Nardin | the owner decides (question 1) | file from the brand or the owner | yes | | |
| Habring² | the owner decides (question 2) | file from the brand or the owner | yes | | |
| Vianney Halter | the owner decides (question 2) | file from the brand or the owner | yes | | |
| J.N. Shapiro | the owner decides (question 2) | file from the brand or the owner | yes | | |
| the other waiting brands, about 57 | 1 (collectible independents) or 3 (small and Indian brands) | to find out | not known | | |

Already live, so in no wave, but part of A-6.9: Parmigiani Fleurier. Its photo addresses answer 403; the photos must come from
the brand or the owner.

Never imported: Graham, Raymond Weil, Nomos, Oris.

## How a brand's row is filled

1. Source type: the first that exists of a Shopify `products.json` feed, a sitemap with product pages, a JSON address, or a file.
2. "Blocks": read robots.txt only. A refusal there, or a bot check, is a yes, and the brand goes to "file from the brand".
3. `python -m zi_importers.wave_check` must report no problem for its settings file before a run.

## Questions for the owner

1. Are Girard-Perregaux and Ulysse Nardin imported as drafts, or left out like the four above? (PRD decision 9; the guide
   suggests: import as drafts, decide later.)
2. In which wave do Habring², Vianney Halter and J.N. Shapiro go, and who asks the brands for the files?
3. "Under retail" for Chopard, Franck Muller and the Indian brands: allowed or not? (PRD decision 8)
4. Which of the built microbrands stay? (PRD decision 9)
