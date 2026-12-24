import type { Metadata } from 'next'
import React from 'react'

import { CurrencyRates } from '@/features/currency-switcher'
import { LegalFooter } from '@/features/legal'
import '@/styles/site.css'

export const metadata: Metadata = {
  description: 'Zeus Independent, in preparation.',
  title: 'Zeus Independent',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props

  return (
    <html lang="en">
      <body className="zi-root">
        <main>
          <CurrencyRates>{children}</CurrencyRates>
        </main>
        {/* A div keeps it the site's footer for screen readers; inside main it would not be (B-2.8). */}
        <div className="zi-container zi-text zi-text-muted">
          <LegalFooter />
        </div>
      </body>
    </html>
  )
}
