import { buttonVariants } from '@/components/ui/button'
import { type EnquiryWatch, sellUrl } from '@/domain/whatsapp/links'

import { EnquiryLink } from './EnquiryLink'

// Contract C7 (PUB-7): "Sell or trade your timepiece". The code is ZI-SELL-{handle}, or ZI-SELL without a watch
// (the brand page's Sell block passes only `brand`, so zi_sell still records the brand). A server component: only
// the link and two handles reach the browser. A click fires zi_sell once. The name and props never change.
export function SellButton({ watch, brand }: { watch?: EnquiryWatch; brand?: { handle: string; name: string } }) {
  return (
    <EnquiryLink
      href={sellUrl(watch)}
      event="zi_sell"
      brand={watch?.brandHandle ?? brand?.handle}
      watch={watch?.handle}
      className={buttonVariants({ variant: 'outline' })}
    >
      Sell or trade your timepiece
    </EnquiryLink>
  )
}
