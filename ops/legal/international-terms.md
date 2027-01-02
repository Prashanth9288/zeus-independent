# Zeus Independent: international selling terms (B-6.3) — DRAFT

> **DRAFT — waiting for the accountant (AP-40).** Not approved. Nothing here is live: no page shows it and the quote
> link does not send it. Counsel reviews it with the rest of the public wording (AP-25). This draft gives no legal or
> tax advice; it asks the questions in section 6.

Drafted by Person B on 27 December 2026, at the owner's request ("Draft now", 27 Dec 2026), for the owner's accountant
to check later. Every sentence is our own wording: no brand, supplier or other shop's text. It names no price, no
currency and no amount. It adds no trust, refund or warranty promise to the two trust promises the owner approved word
for word on 26 December 2026 (AP-17, in `src/features/legal/wording.ts`, pull request #107); no draft sentence speaks
of a guarantee, authenticity, a refund or a warranty, and a test checks it. It does state working terms (how payment is
taken, how the watch is sent, who pays duties, where it is delivered) for the accountant to check.

## 1. Where the wording lives and how it goes live

| What | File | Status |
|---|---|---|
| The status flag | `src/features/legal/wording.ts`: `INTERNATIONAL_TERMS_STATUS` | `'draft'` |
| The quote line | `src/features/legal/wording.ts`: `QUOTE_TERMS_LINE_DRAFT` | DRAFT, not sent |
| The FAQ questions and answers | `src/features/legal/wording.ts`: `INTERNATIONAL_TERMS_FAQ_DRAFT` | DRAFT, shown nowhere |
| The domain copy of the status and the quote line | `src/domain/whatsapp/quote-terms.ts`: `QUOTE_TERMS_STATUS`, `QUOTE_TERMS_LINE` | `'draft'`, pinned equal to `wording.ts` by a test |
| Where the quote line is added | `src/domain/whatsapp/links.ts`: `quoteUrl()` | adds the line only when the status is `'approved'` |

Domain code may not import a feature folder, so the quote line and its status have one pinned copy in
`src/domain/whatsapp/quote-terms.ts` (the same pattern as the market-note model label). `tests/unit/whatsapp.test.ts`
fails if the two copies differ.

**To make it live (only after the accountant's and counsel's written answers):** apply their changes to the sentences
below, in `wording.ts`, in `quote-terms.ts` and in this file, in one pull request; set both statuses to
`'approved'`, and change the test "the status is draft today" in `tests/unit/whatsapp.test.ts` to expect
`'approved'` in the same pull request (a deliberate, reviewed change, not a weakened test); Person A shows the FAQ on a page (an issue `[for A] ...`, since the public route files are Person A's).
Until then a visitor's quote message is exactly today's text:

> Hi Zeus Kicks, I'd like a written quote for {brand} {reference or title} (ZI-{watch})

## 2. The quote line (DRAFT)

Once approved, the quote link adds this line on its own line, after the enquiry code. The visitor asks; the line
commits the business to nothing:

> Please also tell me how I can pay, how the watch is sent insured to my country, and which import duties and taxes I would pay.

## 3. Payment (DRAFT)

FAQ question: How do I pay for a watch?

> By bank transfer, only to the account in our registered business name that your written quote shows, or through an escrow service that we both agree to in writing. We never change our bank details by message and we never send a payment or escrow link: before you pay, confirm the details by calling the number shown on this site. We send the watch once your payment has cleared.

## 4. Insured carrier shipping (DRAFT)

FAQ question: How is the watch sent?

> By an insured carrier. Your written quote names the carrier, the insurance and the shipping cost.

## 5. Duties and import taxes, and the delivery country (DRAFT)

FAQ question: Who pays import duties and taxes?

> The buyer pays any import duties, taxes and customs fees charged in the delivery country, usually to the carrier or to customs on delivery. They are not part of the quoted price unless your written quote says so.

This agrees with the duties notice already on every watch page (itself a draft waiting for the owner and counsel):
"Buyers pay any import duties and taxes due in their country."

FAQ question: Which countries do you deliver to?

> We deliver only to the country named in your written quote, to the buyer’s own address there. We cannot send to every country; ask us on WhatsApp before you decide.

## 6. Open questions for the accountant (AP-40)

The owner adds the facts only the owner has before sending: the business entity and its GST registration, where the
watches are held before a sale (in India or abroad), and which bank account and escrow service are in mind. These
questions add to T1–T7 of the legal and tax review pack (`ops/legal/review-pack.md`, pull request #101, merged on
28 Dec 2026); T2 there (FEMA: how payment from abroad must be received) is the closest.

| # | Question | Draft sentence it affects |
|---|---|---|
| IT1 | For a buyer abroad, which ways of payment may the business accept for an export sale from India: a bank transfer in a foreign currency, a bank transfer in rupees, an escrow service, a payment platform? Is any escrow service acceptable, and what must it record? | Payment |
| IT2 | Must the full payment arrive before the watch is sent? Is part payment before and the rest after delivery allowed, and by when must an export payment arrive? | Payment ("once your payment has cleared") |
| IT3 | In which currency must the written quote and the invoice be: rupees, the buyer's currency, or either? Must the quote say which? | The quote line; the written quote |
| IT4 | Is the shipping insurance part of the export value on the invoice and the export declaration? Who should be the insured party, the business or the buyer? | Insured carrier shipping |
| IT5 | Which export papers does a courier shipment of a watch need (for example a shipping bill), and does a high value change that? Who files them? | Insured carrier shipping |
| IT6 | Should the written quote name a delivery term (for example duties unpaid by the seller), so the buyer's duties are clear? Is selling with duties paid by the business ever needed or allowed? | Duties and import taxes |
| IT7 | Are there countries the business should not sell or ship watches to (sanctions, import permits, other rules)? Should the FAQ list them? | Delivery country |
| IT8 | For a buyer in India, must the quote line or the FAQ mention GST (see T4 of the review pack)? Should these terms say they are for buyers abroad only? | All |
| IT9 | What must each written WhatsApp quote show so that it matches the invoice later (for example the enquiry code ZI-{watch}, the buyer's country, the currency)? | The quote line |
| IT10 | The payment answer tells buyers to pay only the account in the registered business name shown in the written quote, that bank details are never changed by message, that no payment or escrow link is ever sent, and to confirm the details by calling the number on the site (added after the security review, to make it harder for someone posing as the business). Is this right and enough? Which bank account and which escrow services may be named? | Payment |

For counsel (AP-25), with question L15 of the review pack: do these answers create any obligation beyond what the
written quote says, and must the FAQ state a governing law or the seller's details?

## 7. What this draft does not do

- It changes nothing a visitor sees today; the quote link's text is unchanged while the status is `'draft'`.
- It sets no price and no shipping cost: prices stay blank until the owner approves them.
- It adds no trust promise and no refund, returns or warranty term: the two AP-17 promises stay the only ones.
- It makes no change to Shopify, the store's policies, payments or the real database.
