'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

import { watchPath } from '@/lib/seo/paths'

// A-2.11 (PRD PUB-4, plan decision 7): about 4,146 of the old watch links end in #zx={watch-handle}. A browser never
// sends the part after # to a server, so no redirect rule can read it. This script on the brand page reads it and opens
// the watch in the detail sheet.

/** The watch handle in an old link's fragment, or null. Only letters, digits, - and _: never a path. */
export function zxHandle(hash: string): string | null {
  const found = /^#zx=([^&]+)/.exec(hash)
  if (!found) return null
  try {
    const handle = decodeURIComponent(found[1])
    return /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(handle) ? handle : null
  } catch {
    return null
  }
}

export function ZxRedirect({ brand }: { brand: string }) {
  const router = useRouter()
  useEffect(() => {
    const open = () => {
      const handle = zxHandle(window.location.hash)
      if (!handle) return
      // First the fragment goes, then the watch gets its own history entry: closing the sheet goes back one entry and
      // must land on this brand page, not on wherever the visitor came from.
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      router.push(watchPath(brand, handle), { scroll: false })
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [brand, router])
  return null
}
