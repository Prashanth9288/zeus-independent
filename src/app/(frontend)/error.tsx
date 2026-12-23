'use client'

import React from 'react'

import { ErrorState } from '@/features/hub'

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState onRetry={reset} />
}
