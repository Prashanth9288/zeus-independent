'use client'

import { type EnquiryWatch, enquiryUrl } from '@/domain/whatsapp/links'
import { track } from '@/lib/analytics'

import { clickContext } from './context'
import { QuoteButton } from './QuoteButton'

// Contract C7 (PUB-7): "Enquire on WhatsApp" with the code ZI-{handle}, and the quote button. A click fires
// zi_enquiry once; the link opens whatever analytics does. The name and props never change.
export function EnquiryButtons({ watch }: { watch: EnquiryWatch }) {
  return (
    <div>
      <a
        href={enquiryUrl(watch)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => track('zi_enquiry', { brand: watch.brandHandle, watch: watch.handle, ...clickContext() })}
      >
        Enquire on WhatsApp
      </a>
      <QuoteButton watch={watch} />
    </div>
  )
}
