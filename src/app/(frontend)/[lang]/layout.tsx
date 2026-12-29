import React from 'react'

import { LanguageProvider } from '@/components/ui/language'

import { languageOf } from './language'

// A-6.8 (PRD PUB-16): everything under /<code>/. The page's <html> says "en" (one root layout serves every address), so
// the language and the writing direction are marked on the element around the page.
export default async function LanguageLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { code, dir } = await languageOf(params)
  return (
    <div lang={code} dir={dir}>
      <LanguageProvider lang={code}>{children}</LanguageProvider>
    </div>
  )
}
