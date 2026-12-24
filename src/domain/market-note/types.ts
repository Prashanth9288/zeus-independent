// PIPE-5 (PRD 8.3): the shapes the market-note rules engine takes and gives back.
// The note fits the market-notes table (team/contracts/data-model.md, 'Evidence and pipeline tables (B-1.5)');
// the writer (B-5.2) adds the watch it belongs to. A note is never a selling price.

/** One dealer listing found by the listing collector, already in USD. */
export type Listing = {
  reference: string | null
  /** Optional grouping key: compared only when both the watch and the listing have one. */
  modelKey: string | null
  priceUsd: number
  /** The retail price the listing itself shows, in USD, when it shows one. */
  shownRetailUsd?: number | null
  /** The listing's own https page: it becomes a source of the note. */
  url: string
  /** The calendar day the listing was seen, YYYY-MM-DD. Missing means kept; not a real day or after today, dropped. */
  seenOn?: string | null
}

export type MarketNoteWatch = {
  /** Needed for a reference-scope note. */
  reference: string | null
  /** Optional grouping key (B-2.13 fills it only where evidence groups versions); needed for a model-scope note. */
  modelKey: string | null
  brandHandle: string
  retailUsd: number | null
  /** The brand's own page for the retail price: the source of a retail-only note (D6: no link, no value). */
  retailSourceUrl?: string | null
  /** The calendar day the retail price was checked, YYYY-MM-DD: the date of a retail-only note. */
  retailCheckedOn?: string | null
}

export type MarketNoteInput = {
  watch: MarketNoteWatch
  listings: Listing[]
  /** The calendar day of the lookup, YYYY-MM-DD. The engine never reads the clock. */
  today: string
}

export type Position = 'above' | 'around' | 'below'
export type NoteScope = 'reference' | 'model'

export type MarketNoteDraft = {
  lowUsd: number
  highUsd: number
  date: string
  basis: 'dealer_listings' | 'brand_list_price'
  sources: string[]
  dataPoints: number
  position?: Position
  scope: NoteScope
}

export type DropReason =
  | 'not_web_link'
  | 'bad_price'
  | 'bad_seen_on'
  | 'duplicate_link'
  | 'model_mismatch'
  | 'reference_mismatch'
  | 'retail_differs'
  /** Matched, but the single lowest or highest that rule 2 drops from five or more listings. */
  | 'trimmed_extreme'

export type LookupOutcome =
  /** A dealer-listing range was written. */
  | 'range'
  /** One listing: the brand's retail price was written instead. */
  | 'retail_only'
  /** No usable listing: nothing written, not looked up again for NO_DATA_RETRY_DAYS. */
  | 'no_data'
  /** The listings disagree wildly (mixed variants): nothing written. */
  | 'mixed_variants'
  /** One listing and no retail to show: nothing written. */
  | 'single_listing_no_retail'
  /** One listing and a retail price without a web link for it: nothing written. */
  | 'retail_without_source'
  /** One listing and a retail price whose checked-on day is missing, not a real day or after today. */
  | 'retail_without_date'
  /** The watch has no reference (or, for a model-code brand, no model key) to match listings against. */
  | 'no_reference'

export type LookupLog = {
  date: string
  brandHandle: string
  reference: string | null
  modelKey: string | null
  scope: NoteScope
  outcome: LookupOutcome
  listingsFound: number
  /** Listings that passed every rule-1 check, before rule 2 trims the extremes. */
  listingsMatched: number
  /** Listings the written note rests on (its dataPoints for a range); 0 when the note rests on none. */
  listingsUsed: number
  dropped: Array<{ url: string; reason: DropReason }>
  /** The first day the watch may be looked up again; null means the scheduler's normal timing. */
  nextLookupOn: string | null
}

export type MarketNoteResult = { note: MarketNoteDraft | null; log: LookupLog }
