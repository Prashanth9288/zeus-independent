import { type EnquiryWatch, enquiryUrl } from '@/domain/whatsapp/links'

import { QuoteButton } from './QuoteButton'

// B-1.4 stand-in (contract C7): plain links. The enquiry code is exactly ZI-{handle}. B-2.1 fills it in
// (and fires zi_enquiry); the name and props never change.
export function EnquiryButtons({ watch }: { watch: EnquiryWatch }) {
  return (
    <div>
      <a href={enquiryUrl(watch)} target="_blank" rel="noopener noreferrer">
        Enquire on WhatsApp
      </a>
      <QuoteButton watch={watch} />
    </div>
  )
}
