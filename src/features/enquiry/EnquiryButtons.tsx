import { type EnquiryWatch, enquiryUrl } from '@/domain/whatsapp/links'

import { EnquiryLink } from './EnquiryLink'
import { QuoteButton } from './QuoteButton'

// Contract C7 (PUB-7): "Enquire on WhatsApp" with the code ZI-{handle}, and the quote button. A server component:
// only the link and two handles reach the browser. A click fires zi_enquiry once. The name and props never change.
export function EnquiryButtons({ watch }: { watch: EnquiryWatch }) {
  return (
    <div>
      <EnquiryLink href={enquiryUrl(watch)} event="zi_enquiry" brand={watch.brandHandle} watch={watch.handle}>
        Enquire on WhatsApp
      </EnquiryLink>
      <QuoteButton watch={watch} />
    </div>
  )
}
