'use client'

import { useSyncExternalStore } from 'react'

import { hasPick, MAX_COMPARE, parseComparePicks, type ComparePick } from '@/domain/rules/compare'

import { COMPARE_LIMIT_MESSAGE } from './copy'

// B-6.9 (browser check, 23 Dec 2026): getCompareWatches returns at most three watches, so the table alone cannot tell
// that the address asked for a fourth. This reads the address in the browser and, when three are shown and it holds
// another pick, says the others were left out (a status line, read out by screen readers). It counts nothing and
// names nothing: a pick that is not an active watch is never told apart from one left out for the limit.

const noSubscription = () => () => {}
const addressValue = () => new URLSearchParams(window.location.search).get('w')
// On the server and in the first browser render: no note, so the page sent and the first render are the same.
const serverValue = () => null

export function CompareLimitNote({ shown }: { shown: ComparePick[] }) {
  const value = useSyncExternalStore(noSubscription, addressValue, serverValue)
  const more =
    shown.length >= MAX_COMPARE && parseComparePicks(value).some((p) => !hasPick(shown, p))
  return <p role="status">{more ? COMPARE_LIMIT_MESSAGE : ''}</p>
}
