import { type LinkWatch, sellUrl } from '@/domain/whatsapp/links'

// B-1.4 stand-in (contract C7): a plain link. The sell code is ZI-SELL-{handle}, or ZI-SELL without a watch
// (the brand page's Sell block). B-2.1 fills it in (and fires zi_sell); the name and props never change.
export function SellButton({ watch }: { watch?: LinkWatch }) {
  return (
    <a href={sellUrl(watch)} target="_blank" rel="noopener noreferrer">
      Sell or trade your timepiece
    </a>
  )
}
