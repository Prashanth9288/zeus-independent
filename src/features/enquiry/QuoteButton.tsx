import { buttonVariants } from '@/components/ui/button'
import { type EnquiryWatch, quoteUrl } from '@/domain/whatsapp/links'
import { QuoteFormOpener, quoteFormSwitchedOn } from '@/features/quote-form'

import { EnquiryLink } from './EnquiryLink'

// Contract C7 (PUB-7): "Get a quote" shares the enquiry code ZI-{handle} (AP-17), so a click is a zi_enquiry.
// A server component: only the link and two handles reach the browser. The name and props never change.
// B-6.12: once the owner switches the quote form on (ZI_QUOTE_FORM=on, AP-40), the button that opens it sits beside
// the link, with only the watch handle; switched off, the block is exactly as before.
export function QuoteButton({ watch }: { watch: EnquiryWatch }) {
  const link = (
    <EnquiryLink
      href={quoteUrl(watch)}
      event="zi_enquiry"
      brand={watch.brandHandle}
      watch={watch.handle}
      className={buttonVariants({ variant: 'outline' })}
    >
      Get a quote
    </EnquiryLink>
  )
  if (!quoteFormSwitchedOn()) return link
  return (
    <>
      {link}
      <QuoteFormOpener watch={watch.handle} />
    </>
  )
}
