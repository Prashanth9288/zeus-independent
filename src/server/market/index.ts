// B-5.2 (PRD PIPE-4): the daily market-note queue and writer. The rules are in src/domain/market-note (B-5.1).
export {
  addDays,
  brandStates,
  buildDailyQueue,
  DAILY_QUOTA,
  dayOf,
  EXHAUSTED_AFTER_EMPTY_RUNS,
  EXHAUSTED_SKIP_DAYS,
  LOOKUP_HISTORY_DAYS,
  MARKET_REFRESH_DAYS,
  nextDates,
  POPULAR_WINDOW_DAYS,
  RETAIL_REFRESH_DAYS,
  type BrandState,
  type DailyQueue,
  type LookupOutcomeOrBlocked,
  type LookupRow,
  type QueueItem,
  type QueueWatch,
  type RefreshDates,
} from './schedule'
export {
  MAX_LISTINGS_PER_LINE,
  planToday,
  readResults,
  recordResults,
  retailCheckedOn,
  type MarketResults,
  type MarketStore,
  type ResultLine,
  type ResultsSummary,
  type StoredWatch,
} from './results'
export { handleMarketQueue, handleMarketResults, MAX_RESULTS_BYTES, type MarketRouteDeps } from './handle-market'
export { payloadMarketStore } from './store'
