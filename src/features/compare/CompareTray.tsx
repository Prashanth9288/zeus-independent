'use client'

import { compareHref } from '@/domain/rules/compare'

import { chosenCount } from './copy'
import { clearSelection, useCompareSelection } from './store'

// B-6.9 (PRD PUB-14, contract C7): the small bar that shows how many watches are chosen, with a link to the compare
// page and a button that clears the choice. It draws nothing while nothing is chosen (and on the server).

export function CompareTray() {
  const selection = useCompareSelection()
  if (selection.length === 0) return null
  return (
    <nav aria-label="Chosen watches">
      <p>{chosenCount(selection.length)}</p>
      <a href={compareHref(selection)}>{`Compare ${selection.length} ${selection.length === 1 ? 'watch' : 'watches'}`}</a>{' '}
      <button type="button" onClick={clearSelection}>
        Clear the comparison
      </button>
    </nav>
  )
}
