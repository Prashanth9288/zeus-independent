'use client'

import type { ReactNode } from 'react'

import { useLanguage } from '@/components/ui/language'
import { track } from '@/lib/analytics'

import { clickContext } from './context'
import { sendClick } from './send-click'
import { enquiryLabel } from './strings'

// B-2.1: the only client component of the enquiry blocks. The server blocks (EnquiryButtons, QuoteButton,
// SellButton) hand it text values only, so no watch record reaches the page's client data. A click or a
// middle-click (opens WhatsApp in a background tab) fires the event once and stores the click once (B-2.2); the link
// opens whatever analytics or the server does.
// B-6.11: the server blocks cannot read the page's language, so they pass the English label and this shows it in the
// page's language (useLanguage(), ./strings); the blocks and their props stay as they were.
export function EnquiryLink({
  href,
  event,
  brand,
  watch,
  className,
  children,
}: {
  href: string
  event: 'zi_enquiry' | 'zi_sell'
  brand?: string
  watch?: string
  /** The look, from the caller (design-system classes); the link, the event and the click stay the same. */
  className?: string
  children: ReactNode
}) {
  const language = useLanguage()
  const fire = () => {
    const context = clickContext()
    track(event, { brand, watch, ...context })
    // B-2.2: the same click is also stored by our own server (leads table).
    sendClick({
      type: event === 'zi_sell' ? 'sell' : 'enquiry',
      watch,
      brand,
      currency: context.currency,
    })
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={fire}
      onAuxClick={(e) => {
        if (e.button === 1) fire()
      }}
    >
      {enquiryLabel(children, language)}
    </a>
  )
}
