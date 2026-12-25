// A-2.3: the empty, loading and not-found states every page shares (the error state is in ErrorState.tsx, which runs in
// the browser). Server components.
import Link from 'next/link'
import React, { type ReactNode } from 'react'

import { hubPath } from '@/lib/seo/paths'

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="zi-stack" data-empty>
      <p className="zi-text zi-text-muted">{title}</p>
      {children}
    </div>
  )
}

export function LoadingState() {
  return (
    <div className="zi-container" role="status">
      <p className="zi-text zi-text-muted">Loading…</p>
    </div>
  )
}

export function NotFoundState() {
  return (
    <div className="zi-container zi-stack">
      <h1 className="zi-heading">Page not found</h1>
      <p className="zi-text zi-text-muted">There is nothing at this address.</p>
      <p className="zi-text">
        <Link className="zi-link" href={hubPath()}>
          See all brands
        </Link>
      </p>
    </div>
  )
}
