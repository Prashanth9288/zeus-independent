'use client'

import { useEffect, useRef } from 'react'

import { track } from '@/lib/analytics'

// B-2.6 (contract C14): zi_open_watch, once each time a watch page or its detail sheet opens. The sheet shows the
// watch page inside it, so both open through this one component. A re-render of the same watch is not a new opening
// (this also keeps React's development double effect from sending it twice); a sheet kept open and switched to
// another watch is a new opening of that watch.
export function OpenWatchTracker({ brand, watch }: { brand: string; watch: string }) {
  const lastSent = useRef<string | null>(null)
  useEffect(() => {
    const key = `${brand}/${watch}`
    if (lastSent.current === key) return
    lastSent.current = key
    track('zi_open_watch', { brand, watch })
  }, [brand, watch])
  return null
}
