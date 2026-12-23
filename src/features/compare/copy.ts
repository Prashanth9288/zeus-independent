import { MAX_COMPARE } from '@/domain/rules/compare'

// B-6.9: the compare block's own words, in one place.

export const COMPARE_FULL_MESSAGE = 'You can compare up to three watches. Remove one to add this one.'
export const COMPARE_EMPTY_MESSAGE = 'Choose up to three watches to compare. Use the "Compare" button on a watch.'
export const COMPARE_ONE_MESSAGE = 'Add another watch to compare it side by side.'
export const NOT_STATED = 'Not stated'
// When the address asked for more than three (CompareLimitNote): no count, since a pick may also not be an active watch.
export const COMPARE_LIMIT_MESSAGE = 'Only three watches can be compared at once; the others were left out.'

export const chosenCount = (n: number) => `${n} of ${MAX_COMPARE} watches chosen`

export const leftOut = (n: number) =>
  `Only three watches can be compared at once; ${n} more ${n === 1 ? 'was' : 'were'} left out.`
