import type { Metadata } from 'next'
import React from 'react'

import { CurrencyRates } from '@/features/currency-switcher'
import '@/styles/site.css'

import { Ga4 } from './ga4'

export const metadata: Metadata = {
  description: 'Zeus Independent, in preparation.',
  title: 'Zeus Independent',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props

  return (
    <html lang="en">
      <body className="zi-root">
        <Ga4 id={process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID} />
        <main>
          <CurrencyRates>{children}</CurrencyRates>
        </main>
      </body>
    </html>
  )
}
