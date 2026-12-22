// Contract C7: the compare block (B-6.9, PRD PUB-14). Person A's compare route renders Compare with the result of
// getCompareWatches(parseComparePicks(searchParams.w)); Person A's brand cards and Person B's watch page may show a
// CompareToggle for each watch and one CompareTray. Names and props never change.
export { COMPARE_PATH, compareHref, parseComparePicks, type ComparePick } from '@/domain/rules/compare'
export { Compare, MAX_COMPARE } from './Compare'
export { CompareToggle } from './CompareToggle'
export { CompareTray } from './CompareTray'
