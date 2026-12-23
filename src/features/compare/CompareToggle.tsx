'use client'

import { useState } from 'react'

import { hasPick, MAX_COMPARE } from '@/domain/rules/compare'

import { COMPARE_FULL_MESSAGE } from './copy'
import { addToCompare, removeFromCompare, useCompareSelection } from './store'

// B-6.9 (PRD PUB-14, contract C7): "Add to compare" for one watch, for Person A's brand cards and Person B's watch
// page. A native button (Tab, Enter and Space work) with one name in both states; aria-pressed says whether the watch
// is chosen (the visible "(chosen)" is hidden from screen readers, which hear "pressed"). A fourth watch is
// refused: the button stays unpressed and a status line says why (read out by screen readers).

export function CompareToggle({ watch }: { watch: { brandHandle: string; handle: string; title: string } }) {
  const selection = useCompareSelection()
  const pick = { brandHandle: watch.brandHandle, handle: watch.handle }
  const chosen = hasPick(selection, pick)
  const [refused, setRefused] = useState(false)

  function toggle() {
    if (chosen) {
      removeFromCompare(pick)
      setRefused(false)
      return
    }
    setRefused(addToCompare(pick) === 'full')
  }

  return (
    <span>
      <button type="button" aria-pressed={chosen} aria-label={`Compare ${watch.title}`} onClick={toggle}>
        Compare<span aria-hidden="true">{chosen ? ' (chosen)' : ''}</span>
      </button>
      <span role="status">{refused && !chosen && selection.length >= MAX_COMPARE ? COMPARE_FULL_MESSAGE : ''}</span>
    </span>
  )
}
