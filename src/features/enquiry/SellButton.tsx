import { type EnquiryWatch, sellUrl } from '@/domain/whatsapp/links'

// B-1.4 stand-in (contract C7): a plain link. The sell code is ZI-SELL-{handle}, or ZI-SELL without a watch
// (the brand page's Sell block, which passes only `brand`, so zi_sell can record the brand). B-2.1 fills it in
// (and fires zi_sell); the name and props never change.
export function SellButton({ watch }: { watch?: EnquiryWatch; brand?: { handle: string; name: string } }) {
  return (
    <a href={sellUrl(watch)} target="_blank" rel="noopener noreferrer">
      Sell or trade your timepiece
    </a>
  )
}
