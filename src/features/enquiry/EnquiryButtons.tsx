import { buttonVariants } from '@/components/ui/button'
import { type EnquiryWatch, enquiryUrl } from '@/domain/whatsapp/links'
import { SaveAlertOpener, saveAlertsSwitchedOn } from '@/features/save-alerts'

import { EnquiryLink } from './EnquiryLink'
import { QuoteButton } from './QuoteButton'

// Contract C7 (PUB-7): "Enquire on WhatsApp" with the code ZI-{handle}, and the quote button. Server components:
// only the link and two handles reach the browser. A click fires zi_enquiry once. The name and props never change.
// The watch page keeps the enquiry button in view on its own, so it uses the two parts apart; together they are always
// what EnquiryButtons shows.

/** "Enquire on WhatsApp" alone: the main button. */
export function EnquireButton({ watch }: { watch: EnquiryWatch }) {
  return (
    <EnquiryLink
      href={enquiryUrl(watch)}
      event="zi_enquiry"
      brand={watch.brandHandle}
      watch={watch.handle}
      className={buttonVariants()}
    >
      Enquire on WhatsApp
    </EnquiryLink>
  )
}

/**
 * Everything beside the main button: the quote button and, B-6.6, the save-and-alert control, which sits here only while
 * the owner has switched it on (AP-40).
 */
export function EnquiryOptions({ watch }: { watch: EnquiryWatch }) {
  return (
    <>
      <QuoteButton watch={watch} />
      {saveAlertsSwitchedOn() ? <SaveAlertOpener watch={watch.handle} /> : null}
    </>
  )
}

export function EnquiryButtons({ watch }: { watch: EnquiryWatch }) {
  return (
    <div className="zi:flex zi:flex-wrap zi:gap-3">
      <EnquireButton watch={watch} />
      <EnquiryOptions watch={watch} />
    </div>
  )
}
