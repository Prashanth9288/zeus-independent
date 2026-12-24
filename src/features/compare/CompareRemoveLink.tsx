'use client'

import type { ComparePick } from '@/domain/rules/compare'

import { replaceSelection } from './store'

// B-6.9: the remove link in a compare column. A plain link to the comparison without this watch, which also updates
// the browser choice on the way out: removing the last watch goes to the bare compare page, which leaves the choice
// alone, so without this the tray would offer the removed watch again.

export function CompareRemoveLink({ href, rest, label }: { href: string; rest: ComparePick[]; label: string }) {
  return (
    <a href={href} onClick={() => replaceSelection(rest)}>
      {label}
    </a>
  )
}
