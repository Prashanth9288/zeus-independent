'use client'

import { useEffect, useRef } from 'react'

import { track } from '@/lib/analytics'

// A-2.4 (contract C14): zi_view_brand, once for each brand page view. Choosing a filter or another page keeps this
// component in place and does not count as another view; React's development double effect does not either.
export function BrandViewTracker({ brand }: { brand: string }) {
  const sent = useRef<string | null>(null)
  useEffect(() => {
    if (sent.current === brand) return
    sent.current = brand
    track('zi_view_brand', { brand })
  }, [brand])
  return null
}
