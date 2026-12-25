// The brand page. A-2.4 fills it in; until then it shows the brand's name.
import React from 'react'

import type { BrandPage } from '@/server/queries'

export function BrandGallery({ page }: { page: BrandPage }) {
  return (
    <div className="zi-container zi-stack">
      <h1 className="zi-heading">{page.brand.name}</h1>
    </div>
  )
}
