'use client'

import { useEffect } from 'react'

import type { ComparePick } from '@/domain/rules/compare'

import { replaceSelection } from './store'

// B-6.9: on the compare page, the address decides what is compared. This makes the browser's choice the same
// watches, so the toggles and the tray agree with the table after a "remove" link. Draws nothing.

export function CompareSync({ picks }: { picks: ComparePick[] }) {
  const key = picks.map((p) => `${p.brandHandle}/${p.handle}`).join(',')
  useEffect(() => {
    replaceSelection(picks)
    // `key` holds the picks' value; a new array with the same watches does nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}
