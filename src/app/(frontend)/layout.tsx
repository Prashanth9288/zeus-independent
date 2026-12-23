import type { Metadata } from 'next'
import React from 'react'

import { CurrencyRates } from '@/features/currency-switcher'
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
      </body>
    </html>
  )
}
