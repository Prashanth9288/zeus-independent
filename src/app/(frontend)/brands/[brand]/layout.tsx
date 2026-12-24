import React from 'react'

// A-2.4 (PRD PUB-4): the brand page with the detail sheet's slot over it. A card link opens the watch in the sheet
// (@sheet); loading the watch's address directly shows its own page.
export default function BrandLayout({ children, sheet }: { children: React.ReactNode; sheet: React.ReactNode }) {
  return (
    <>
      {children}
      {sheet}
    </>
  )
}
