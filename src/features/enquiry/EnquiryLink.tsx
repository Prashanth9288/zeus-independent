'use client'

import type { ReactNode } from 'react'

import { track } from '@/lib/analytics'

import { clickContext } from './context'

// B-2.1: the only client component of the enquiry blocks. The server blocks (EnquiryButtons, QuoteButton,
// SellButton) hand it text values only, so no watch record reaches the page's client data. A click or a
// middle-click (opens WhatsApp in a background tab) fires the event once; the link opens whatever analytics does.
export function EnquiryLink({
  href,
  event,
  brand,
  watch,
  children,
}: {
  href: string
  event: 'zi_enquiry' | 'zi_sell'
  brand?: string
  watch?: string
  children: ReactNode
}) {
  const fire = () => track(event, { brand, watch, ...clickContext() })
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={fire}
      onAuxClick={(e) => {
        if (e.button === 1) fire()
      }}
    >
      {children}
    </a>
  )
}
