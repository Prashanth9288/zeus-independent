import { buttonVariants } from '@/components/ui/button'
import { type EnquiryWatch, enquiryUrl } from '@/domain/whatsapp/links'
import { SaveAlertOpener, saveAlertsSwitchedOn } from '@/features/save-alerts'

import { EnquiryLink } from './EnquiryLink'
import { QuoteButton } from './QuoteButton'

// Contract C7 (PUB-7): "Enquire on WhatsApp" with the code ZI-{handle}, and the quote button. A server component:
// only the link and two handles reach the browser. A click fires zi_enquiry once. The name and props never change.
// B-6.6: the save-and-alert control sits here too, only while the owner has switched it on (AP-40).
export function EnquiryButtons({ watch }: { watch: EnquiryWatch }) {
  return (
    <div className="zi:flex zi:flex-wrap zi:gap-3">
      <EnquiryLink
        href={enquiryUrl(watch)}
        event="zi_enquiry"
        brand={watch.brandHandle}
        watch={watch.handle}
        className={buttonVariants()}
      >
        Enquire on WhatsApp
      </EnquiryLink>
      <QuoteButton watch={watch} />
      {saveAlertsSwitchedOn() ? <SaveAlertOpener watch={watch.handle} /> : null}
    </div>
  )
}
