// PIPE-5: the market-note rules engine (PRD 8.3). Pure TypeScript: never imports Payload, Next or React.
export {
  applyRangeRule,
  buildMarketNote,
  isModelCodeBrand,
  medianOf,
  MIN_LISTING_USD,
  MIN_LISTINGS_TO_TRIM,
  MIXED_VARIANT_RATIO,
  MODEL_CODE_BRANDS,
  MODEL_SCOPE_LABEL,
  NO_DATA_RETRY_DAYS,
  POSITION_BAND_PERCENT,
  positionAgainstRetail,
  roundToHundred,
  SHOWN_RETAIL_TOLERANCE_PERCENT,
} from './rules'
export type * from './types'
