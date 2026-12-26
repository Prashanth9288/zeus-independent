'use client'

// A-6.8: tells the browser blocks which language the page is in (they take no props, contract C15). English unless the
// page is under /<code>/.
import { createContext, type ReactNode, useContext } from 'react'

const LanguageContext = createContext('en')

export function LanguageProvider({ lang, children }: { lang: string; children: ReactNode }) {
  return <LanguageContext value={lang}>{children}</LanguageContext>
}

export const useLanguage = (): string => useContext(LanguageContext)
