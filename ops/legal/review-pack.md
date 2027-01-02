# Zeus Independent: legal and tax review pack (B-3.2)

For: the owner's lawyer (counsel) and the owner's accountant. Prepared by Person B on 27 December 2026 from the code
on the phase branch `phase-1/data-foundation` (commit 5bd337a). PRD question 16; owner approval AP-25.

**This pack asks questions. It gives no legal or tax advice.** Nothing in it is a ruling. Each question is numbered
(L for the lawyer, T for the accountant) so that each written answer can name its question.

**Status.** Prepared, not sent. The owner engages counsel and the accountant and sends them this pack (AP-25). Nobody
else sends it. The plan allows about 10 working days for the answers. They are needed before Phase 3 (the switch-over).

**Who gets which part.** The lawyer needs all of it. The accountant needs sections 1, 3 and 7. The owner may ask
counsel first whether the rest (in particular section 3's paragraph on copied estimates) should go to the accountant.

**What happens with the answers.** The owner passes on the written answers. They are saved under
`ops/legal/answers/` (one file per adviser, dated). Person B then applies them in B-3.5: wording changes in
`src/features/legal/wording.ts` and the two consent boxes, the photo-rights report and its fixes. The owner then gives,
once and in writing, the retention periods and schedules (section 5). The deletion jobs stay switched off until then.

---

## 1. What the site is, in five lines

- Zeus Independent is a catalogue of independent watchmakers' watches. It is shown inside the Zeus Kicks Shopify store
  through Shopify's App Proxy.
- It sells nothing on the site. There is no cart, no checkout and no price we offer. A visitor taps **Enquire**, and
  the conversation goes on in WhatsApp. The final price is given there, in a written quote.
- Each watch page shows facts copied from public sources, with a source link and a date. It can also show the brand's
  published list price (labelled), a market estimate (a range with its sources and date) and yearly prices.
- Photos come from public sources. Each one shows a credit line, a source link and a link to ask for its removal.
- The site plans 500 brands and 50,000 watches. Visitors come from India and abroad, mostly on phones.

## 2. The exact public wording

Every sentence the public pages say about prices, estimates, duties and trust lives in one file,
`src/features/legal/wording.ts`. No other file writes these sentences (a test checks this). Each sentence is quoted
below **word for word**, with its name in the code. A test (`tests/unit/legal-review-pack.test.ts`) fails if this
section and the code ever differ.

| Name in the code | Where it shows | Status |
|---|---|---|
| `ESTIMATE_DISCLAIMER` | Under every estimate, and in the footer | Draft in plain words; the owner has not yet approved it (AP-17) |
| `WRITTEN_QUOTE_LINE` | Watch page and footer | The guide's own words |
| `DUTIES_NOTICE` | Watch page and footer | Draft in plain words; the owner has not yet approved it (AP-17) |
| `DEALER_NOTICE` | Every brand page and watch page, beside the price lines; not in the footer | Added on 29 December 2026 with the owner's yes (AP-17); counsel reviews it before Phase 3 (AP-25) |
| `RETAIL_PRICE_LABEL` | Beside every brand list price | The guide's own words |
| `UNDATED_PRICE` | Beside a list price whose date is not recorded | Person B's wording (B-2.8) |
| `UNVERIFIED_MARKER` | After a brand story not checked against a source | The guide's own words |
| `MODEL_SCOPE_LABEL` | After an estimate that covers every version of a model | The guide's own words |
| `TRUST_PROMISES` | Footer promises about the business | The two sentences the owner approved (AP-17); counsel reviews them before Phase 3 (see below) |
| `INTERNATIONAL_TERMS_STATUS` | Nowhere: it decides whether the quote link adds the terms line (B-6.3) | `draft`: waiting for the accountant (AP-40) and counsel (AP-25) |
| `QUOTE_TERMS_LINE_DRAFT` | Nowhere yet: added to the 'Get a quote' WhatsApp message only once the status is approved | DRAFT, not approved (AP-40) |
| `INTERNATIONAL_TERMS_FAQ_DRAFT` | Nowhere yet: the FAQ on payment, shipping, duties and delivery country | DRAFT, not approved (AP-40) |

The sentences:

- `ESTIMATE_DISCLAIMER`: "Estimates are a guide based on public sales and listings. They are not an offer, a valuation or a selling price."
- `WRITTEN_QUOTE_LINE`: "The final price is given in a written quote on WhatsApp."
- `DUTIES_NOTICE`: "Buyers pay any import duties and taxes due in their country."
- `DEALER_NOTICE`: "We are not an authorised dealer of this brand unless we say so."
- `RETAIL_PRICE_LABEL`: "Official brand list price for a new piece"
- `UNDATED_PRICE`: "date not recorded"
- `UNVERIFIED_MARKER`: "unverified"
- `MODEL_SCOPE_LABEL`: "for this model in all versions"
- `INTERNATIONAL_TERMS_STATUS`: "draft"
- `QUOTE_TERMS_LINE_DRAFT`: "Please also tell me how I can pay, how the watch is sent insured to my country, and which import duties and taxes I would pay."
- `INTERNATIONAL_TERMS_FAQ_DRAFT` (four questions, each with its answer):
  - "How do I pay for a watch?" "By bank transfer, only to the account in our registered business name that your written quote shows, or through an escrow service that we both agree to in writing. We never change our bank details by message and we never send a payment or escrow link: before you pay, confirm the details by calling the number shown on this site. We send the watch once your payment has cleared."
  - "How is the watch sent?" "By an insured carrier. Your written quote names the carrier, the insurance and the shipping cost."
  - "Who pays import duties and taxes?" "The buyer pays any import duties, taxes and customs fees charged in the delivery country, usually to the carrier or to customs on delivery. They are not part of the quoted price unless your written quote says so."
  - "Which countries do you deliver to?" "We deliver only to the country named in your written quote, to the buyer’s own address there. We cannot send to every country; ask us on WhatsApp before you decide."

**International selling terms (B-6.3) are a DRAFT.** They wait for the accountant (AP-40) and counsel (AP-25); no
page shows them and the quote link does not send them. The accountant's questions on them (IT1-IT10) are in
`ops/legal/international-terms.md`.

**Footer promises.** On 26 December 2026 the owner approved two sentences, word for word (AP-17; **the owner confirms
this text before sending the pack**). They go into `TRUST_PROMISES` in `src/features/legal/wording.ts` and the footer
with package B-2.8, and counsel reviews them before Phase 3 (AP-25):

1. "We check every watch for authenticity before we send it. If you report a doubt within 7 days of delivery and the watch is proved not genuine under our terms, we refund the full price you paid."
2. "If your watch arrives damaged, tell us within 24 hours of delivery. If we approve your claim, we replace the watch or refund it."

These match the store's own policies (saved 13 October 2026): returns only for goods that arrive damaged, reported
within 24 hours; everything else is a final sale. The owner said these are **not** offered and are never shown: a
provenance file, live video viewing, buy-back.

**Consent boxes.** Two forms collect contact details. Each one stays switched off until the owner sends approved
wording (AP-25, AP-40). Today each box shows a clearly marked placeholder, quoted here word for word. Every stored
record keeps the version name of the wording the visitor saw.

- Quote form (B-6.12, `src/features/quote-form/consent.ts`, version `placeholder-v0`): "PLACEHOLDER, awaiting counsel (AP-25, AP-40): I agree that Zeus Independent may keep my name, country, WhatsApp number and email to answer this quote request and contact me about it."
- Save-and-alert form (B-6.6, pull request #93, merged on 28 Dec 2026; `src/features/save-alerts/consent.ts`, version `placeholder-v0`): "PLACEHOLDER, awaiting counsel (AP-25, AP-40): I agree that Zeus Independent may keep my email to tell me when the market note for this watch changes. Every email has a link to stop and delete my address."

The two emails of the alert form (the confirmation and the alert) are in `src/server/alerts/emails.ts` (PR #93). They
contain no price and carry an unsubscribe link.

## 3. How estimates are made

An estimate ("market note") is a price range in US dollars for one watch. The rules are tested code
(`src/domain/market-note/rules.ts`, `src/domain/rules/estimate.ts`), written from PRD section 8.3:

1. **Only listings of this watch.** Each listing needs a link anyone can open. A listing whose shown list price differs
   from the watch's list price by more than 2% is dropped, and so is a listing under 100 USD.
2. **The range.** With 5 or more listings, the single lowest and the single highest are dropped. The range runs from
   the lowest to the highest of the rest, each end rounded to the nearest 100 USD.
3. **Position.** If the watch has a brand list price, the middle price (median) is called "above" when it is more than
   10% over the list price, "below" when it is more than 10% under, and "around" otherwise.
4. **One listing only.** If only one listing is found, no range is made. The note shows the brand's list price
   instead, with the brand's source and date (the listing's own price is not used). With no list price, a source or a
   date for it, nothing is written.
5. **Mixed variants.** If the highest price used is more than 3 times the lowest, the listings are taken to be
   different variants and no estimate is written.
6. **Model scope.** For brands known by model code rather than reference (today only F.P. Journe), one estimate covers
   every version of the model and carries the label "for this model in all versions".
7. **No data.** A lookup that finds nothing is not retried for 30 days.

An estimate is saved only with an amount above zero, at least one source link and a date that is not in the future
(rule R6; one day of slack is allowed for time zones). The page always shows its sources and date, and the disclaimer under it.

How often: a daily job (B-5.2) chooses at most 40 watches a day, the most-enquired first, and refreshes each estimate
about every 30 days and each list price about every 60 days. The program that reads the listings (Person A, A-5.x) is
not finished. Automatic reading obeys each site's robots.txt and stops at any bot or human check; EveryWatch is not read
at all without its written permission (AP-37). (Person B guide v5, section 9.2, "Crawling manners".)

**Where today's estimates come from.** (These figures and the decision are from the owner's notes of 26 December 2026;
the owner confirms them before sending.) 274 estimates were copied from the current Shopify store. 201 of them name
EveryWatch as a source. On 26 December 2026 the owner decided: no automatic reading of EveryWatch without its written
permission (AP-37), because its terms bar commercial use and crawling. Questions L5 and L6 ask about the 201.

**Prices on screen.** Amounts are stored in US dollars. A visitor may switch the currency; the conversion uses the
European Central Bank's daily reference rates (AP-21) and shows the rate's date. A brand list price always carries the
label `RETAIL_PRICE_LABEL` and its date, or `UNDATED_PRICE`. Structured data for search engines carries no price offer.
An "Under retail" badge shows only when the owner has ticked the evidence for it (A-6.7).

## 4. Photos: the permission policy and the states in use

Each photo has one permission state (the `permission` field of the photo table, `src/collections/Images.ts`). A
photo shows only when its state allows it **and** it has a credit line and a source link (rule R9,
`src/domain/rules/image-rights.ts`). A new photo starts at `not_cleared`, so a photo nobody has cleared never shows.

| State | On the site | Meaning |
|---|---|---|
| `public_credited` | shown | Copied from a public source, shown with a credit, a source link and a removal link. The PRD (our product plan) allows this; whether the law does is question L7. |
| `cleared` | shown | The source has given written permission, or the photo is our own or licensed. |
| `not_cleared` | never shown | Nobody has cleared it yet (the starting state). |
| `removed_on_request` | never shown | Someone asked for its removal; it is hidden at once and stays hidden. |

The line under every photo reads "Photo: {credit} · source · Ask us to remove it". The removal link opens WhatsApp
with a code for that photo. A removal is visible on the site within 5 minutes (cache purge).

**The stricter rule for public launch.** The guide keeps a stricter rule than the PRD: before public launch every
photo source needs written image-use permission, or its photos are replaced with owned or licensed ones. A source still
at `public_credited` is listed for the owner to clear or replace. The per-photo report (B-3.5,
`src/server/legal/rights-report.ts`) follows this pack.

## 5. Customers' details: what is kept, where, and for how long

### What each part of the site keeps

| What | What is stored | Where | Who can see it |
|---|---|---|---|
| Enquire / Sell click (B-2.2) | The type, the enquiry code (for example ZI-{watch}), the watch and brand, the page, the country (from the host's request header), the currency, the campaign source. **No name, no phone number, no contact detail, no IP address.** On the store's own address the click passes through Shopify's App Proxy; whether the country is then the visitor's or the proxy's is not yet checked on staging. | The app's database (`leads`, PostgreSQL on Render, Singapore) | The owner and sales staff |
| The WhatsApp conversation | Whatever the visitor writes | WhatsApp (Meta), outside the app | The owner and sales staff in WhatsApp |
| Quote form (B-6.12, switched off) | Name, country, WhatsApp number, email, the consent time and the wording version | The app's database (`leads`, type quote) | The owner and sales staff |
| Lead as a store customer (B-5.8, switched off) | Name, country, WhatsApp, email, the consent time and wording, tagged `zi-lead` | Shopify customers of the Zeus Kicks store | Store staff |
| Save-and-alert (B-6.6, PR #93, switched off) | One row per email address and watch: the address and a normalised form of it, whether it was confirmed, the consent time and wording version, the secret part of the email links (stored only as a hash), the last price range the visitor was told about and the time of the last alert | The app's database (`alert_contacts`) | The owner and sales staff |
| Analytics (B-2.1) | Our events zi_view_brand, zi_open_watch, zi_enquiry, zi_sell, zi_currency_change with the brand, watch, country and currency (no name or contact). The standard Google tag also records each page view (the page address and where the visitor came from), sets Google's own `_ga` cookies with a visitor identifier, and Google receives the visitor's IP address and device details. No consent setting is applied today | Google Analytics 4 (the store's property, AP-21) | The owner |
| The flood guard | A counter of recent requests, filed under the visitor's IP address (an IPv6 address cut to its /64 network); for password resets also under the email address typed | The server's memory only, never written to the database. An entry goes when the server restarts or when more than 10,000 are held, so on a quiet site it can stay for days | Nobody |
| Audit log | Who changed which record, when, and the old and new values. A visitor's personal fields (name, contact, WhatsApp, email; alert addresses) are recorded only as `[personal]`; a staff member's email is recorded in full | The app's database; nobody can edit or delete a row | The owner |

Other services that would handle personal data: the email service Resend (password resets, and the alert emails),
the hosts Vercel and Render (the host's own request logs record every visitor's IP address), and Shopify. Where each processes data (countries) is a question for counsel (L9).

Where leads are kept (the app's database, the store's customers, or both) is the owner's decision AP-16. It is still
open.

### How long things are kept

The periods are **not set**. The owner gives them once, in writing, after counsel's answer (AP-25). Each deletion job
is a dry run unless told to apply, logs counts only (never a name, number or email), and is switched on only after that
written yes.

| What | Kept until | Job | Today |
|---|---|---|---|
| Enquire / Sell clicks | Kept (they hold no contact details) | none | — |
| Quote-form details | Deleted, or made anonymous (name, contact, WhatsApp and email emptied; the watch, country and dates stay), once older than the period. The owner chooses delete or anonymise after counsel | `src/server/leads/quote-retention.ts` | off |
| Leads stored as store customers | Deleted once older than the period. A customer with orders or a store account is a real customer and is never deleted by this job | `src/server/leads/retention.ts` | off |
| Alert contacts | Deleted at once when the visitor unsubscribes (only the row for that watch: the same address saved for another watch stays until its own link is used); an unconfirmed request after 7 days; otherwise once older than the period | `src/server/alerts/retention.ts` (PR #93) | off |
| Audit log | Kept with no end date: nobody can delete a row. It holds no visitor's personal value, but it does hold staff emails and each lead's history (watch, country, dates) | none | — |
| Backups | A deleted or anonymised record stays inside the encrypted backups made before its deletion. The keep rule keeps the newest copy of each of the last 7 days, 4 weeks and 6 months, so for up to about 6 months | the backup job (B-3.8) | off |
| A removal request for a lead | The owner deletes the record by hand | — | — |

The jobs accept a period only from 30 to 3650 days, so one mistyped number cannot delete this month's leads. One run
deletes at most 200 records, whatever the settings say (store customers, quote-form rows and alert contacts alike); the
rest wait for the next run.

## 6. Questions for the lawyer

| # | Question | Context in this pack |
|---|---|---|
| L1 | Is the estimate disclaimer (`ESTIMATE_DISCLAIMER`) enough for a price range shown beside a watch we may later quote? What should it say instead? | Sections 2 and 3 |
| L2 | Are the written-quote line and the duties notice correct and enough for buyers in India and abroad? | Section 2 |
| L3 | May the brand's list price be shown, labelled "Official brand list price for a new piece", with its source and date, when we are not the brand's authorised dealer? Every brand and watch page now says so (`DEALER_NOTICE`): is that sentence enough, or must the page also say we are independent of the brand? | Sections 1, 2 and 3 |
| L4 | May we use the brands' names and model names (no logos) on the catalogue pages, and in page titles for search engines? Is any wording needed about trade marks? | Section 1 |
| L5 | May we keep and show the 201 copied estimates that name EveryWatch as a source, now that the owner has stopped automatic reading without permission? If not, must they be removed before launch? | Section 3 |
| L6 | May an estimate quote public auction results and dealer listings as its sources, with links? Is there a limit on what may be copied from them (facts, prices, dates)? | Section 3 |
| L7 | Is the photo policy (section 4) enough: public photos with a credit and removal on request, and written permission or replacement before launch? What should a written image-use permission contain? | Section 4 |
| L8 | Is the wording of the quote-form consent box and the save-and-alert consent box right under India's Digital Personal Data Protection Act 2023 and its rules, and under the GDPR for visitors in the EU? Please give or approve the final text. | Sections 2 and 5 |
| L9 | Is a privacy notice needed on the site, and what must it say (who we are, what we keep, why, for how long, the services in section 5 and their countries, the IP addresses the host logs and the flood guard counts, how to ask for removal)? Is a grievance contact needed? | Section 5 |
| L10 | What retention period is right for quote-form details, for leads stored as store customers and for alert contacts? Should quote-form details be deleted or made anonymous? May the audit log be kept with no end date, and may deleted records stay in the encrypted backups for up to about 6 months, or must a restored copy have the deletions applied again? Should unsubscribing delete the address for every watch? | Section 5 |
| L11 | Do the analytics events (section 5) need a cookie or consent banner for visitors in India, the EU or elsewhere, before they are sent? | Section 5 |
| L12 | Do the Consumer Protection (E-Commerce) Rules 2020 apply to a catalogue that takes no orders and gives prices only in a WhatsApp quote? If they do, what must each page show (for example the seller's details, the country of origin, the total price, the returns and refund terms, a grievance officer)? | Sections 1 and 2 |
| L13 | Do the Legal Metrology (Packaged Commodities) Rules apply to these listings, and if so which declarations must each watch page show? | Section 1 |
| L14 | Are the two approved footer promises (authenticity with 7 days and a full refund; damaged goods within 24 hours) worded safely? Do they match what must appear in the store's terms? | Section 2 |
| L15 | Is anything needed for selling to buyers abroad: the country of sale, the governing law, the terms a written WhatsApp quote must include? | Sections 1 and 2 |
| L16 | Do the market estimate and the "Under retail" badge, shown beside the brand's list price, raise any issue under India's rules on misleading advertisements and price comparisons? What evidence must back the badge? | Section 3 |
| L17 | Is anything in this pack, or on the site as described, a risk we have not asked about? | All |

## 7. Questions for the accountant

The owner adds the facts only the owner has before sending: the business entity and its GST registration, where the
watches are held before a sale (in India or abroad), and how buyers abroad pay.

| # | Question | Context in this pack |
|---|---|---|
| T1 | For watches sold to buyers outside India and shipped from India, is a Letter of Undertaking (LUT) under GST needed to export without paying IGST? How is it filed and renewed, and what must each export invoice show? | Section 1 |
| T2 | What does FEMA require for these export sales: how payment from abroad must be received, by when it must arrive, and which export declarations and bank records are needed? | Section 1 |
| T3 | Watches are sourced from brands and dealers, some from abroad. What import duty and GST apply when a watch is brought into India for resale, and can the GST paid on import be set off on an export sale? | Section 1 |
| T4 | For a sale to a buyer in India, what GST rate applies to these watches, and must a price quoted on WhatsApp include it? | Sections 1 and 2 |
| T5 | If a watch is bought abroad and sent straight to a buyer abroad without entering India, how is that treated under GST and FEMA? | Section 1 |
| T6 | Do the site's figures (estimates and list prices shown in other currencies at the ECB's daily rates) raise any tax or invoicing point, given that they are never the selling price? | Section 3 |
| T7 | Are any records needed for tax that the site should keep (for example the enquiry code linking a click to a quote and an invoice), and for how long? | Section 5 |

## 8. What is not in this pack

- The per-photo rights report (B-3.5) follows when it is built.
- The WhatsApp Business API (B-6.1) comes later and may need its own review. The international selling terms (B-6.3)
  are quoted in section 2 as a DRAFT; their own questions for the accountant are in `ops/legal/international-terms.md`.
- No real customer's details appear anywhere in this pack.

## 9. Where each fact comes from

- Wording: `src/features/legal/wording.ts`; consent boxes: `src/features/quote-form/consent.ts`,
  `src/features/save-alerts/consent.ts` (PR #93).
- Estimates: `src/domain/market-note/rules.ts`, `src/domain/rules/estimate.ts`, `src/server/market/schedule.ts`.
- Photos: `src/collections/Images.ts`, `src/domain/rules/image-rights.ts`, `src/features/legal/PhotoCredit.tsx`.
- Customers' details: `src/collections/Leads.ts`, `src/server/leads/record-click.ts`, `src/server/leads/customers.ts`,
  `src/server/leads/quote-retention.ts`, `src/server/leads/retention.ts`, `src/server/alerts/retention.ts` (PR #93),
  `src/lib/analytics.ts`, `src/lib/rate-limit.ts`.
- The rules for crawling, privacy and law: the Person B guide v5, section 9.2; the implementation plan, "Privacy".
- The owner's decisions of 26 December 2026 (AP-17 footer promises, AP-21 rates and analytics, AP-37 EveryWatch, the
  274 and 201 estimate counts, the store policies saved on 13 October 2026): Person B's progress notes of that day, not
  yet merged into `team/PROGRESS_B.md`. The owner confirms them before sending the pack.
- Backups: `ops/backups.md`, `scripts/backup-production.ts`; audit log: `src/collections/AuditEvents.ts`,
  `src/hooks/audit.ts`; flood guard: `src/server/security/client-address.ts`; analytics tag:
  `src/app/(frontend)/ga4.tsx`.
