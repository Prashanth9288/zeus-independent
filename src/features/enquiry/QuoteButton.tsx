import { type EnquiryWatch, quoteUrl } from '@/domain/whatsapp/links'

import { EnquiryLink } from './EnquiryLink'

// Contract C7 (PUB-7): "Get a quote" shares the enquiry code ZI-{handle} (AP-17), so a click is a zi_enquiry.
// A server component: only the link and two handles reach the browser. The name and props never change.
export function QuoteButton({ watch }: { watch: EnquiryWatch }) {
  return (
    <EnquiryLink href={quoteUrl(watch)} event="zi_enquiry" brand={watch.brandHandle} watch={watch.handle}>
      Get a quote
    </EnquiryLink>
  )
}
