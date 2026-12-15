'use client'

import { type EnquiryWatch, quoteUrl } from '@/domain/whatsapp/links'
import { track } from '@/lib/analytics'

import { clickContext } from './context'

// Contract C7 (PUB-7): "Get a quote" shares the enquiry code ZI-{handle} (AP-17), so a click is a zi_enquiry.
// The name and props never change.
export function QuoteButton({ watch }: { watch: EnquiryWatch }) {
  return (
    <a
      href={quoteUrl(watch)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => track('zi_enquiry', { brand: watch.brandHandle, watch: watch.handle, ...clickContext() })}
    >
      Get a quote
    </a>
  )
}
