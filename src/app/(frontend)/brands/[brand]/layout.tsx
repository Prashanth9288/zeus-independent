import React from 'react'

import { ZxRedirect } from '@/features/brand-gallery'

// A-2.4 (PRD PUB-4): the brand page with the detail sheet's slot over it. A card link opens the watch in the sheet
// (@sheet); loading the watch's address directly shows its own page. ZxRedirect (A-2.11) opens the watch named by an
// old #zx= link.
type Props = { children: React.ReactNode; sheet: React.ReactNode; params: Promise<{ brand: string }> }

export default async function BrandLayout({ children, sheet, params }: Props) {
  const { brand } = await params
  return (
    <>
      <ZxRedirect brand={brand} />
      {children}
      {sheet}
    </>
  )
}
