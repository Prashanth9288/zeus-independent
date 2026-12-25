'use client'

import React from 'react'

import { Button } from '@/components/ui/button'

// A-2.3: what a visitor sees when a page fails. The reason is never shown: it can hold internal details.
export function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="zi-container zi-stack" role="alert">
      <h1 className="zi-heading">Something went wrong</h1>
      <p className="zi-text zi-text-muted">This page could not be shown.</p>
      <p>
        <Button onClick={onRetry}>Try again</Button>
      </p>
    </div>
  )
}
