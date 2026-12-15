'use client'

import { type EnquiryWatch, sellUrl } from '@/domain/whatsapp/links'
import { track } from '@/lib/analytics'

import { clickContext } from './context'

// Contract C7 (PUB-7): "Sell or trade your timepiece". The code is ZI-SELL-{handle}, or ZI-SELL without a watch
// (the brand page's Sell block passes only `brand`, so zi_sell still records the brand). A click fires zi_sell
// once. The name and props never change.
export function SellButton({ watch, brand }: { watch?: EnquiryWatch; brand?: { handle: string; name: string } }) {
  return (
    <a
      href={sellUrl(watch)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() =>
        track('zi_sell', { brand: watch?.brandHandle ?? brand?.handle, watch: watch?.handle, ...clickContext() })
      }
    >
      Sell or trade your timepiece
    </a>
  )
}
