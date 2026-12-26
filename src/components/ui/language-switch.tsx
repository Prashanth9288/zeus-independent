// A-6.8: the same page in the other languages. Nothing while English is the only one.
import Link from 'next/link'
import React from 'react'

import { allLanguages } from '@/lib/seo/languages'

export function LanguageSwitch({ current, hrefFor, label }: { current: string; hrefFor: (code: string) => string; label?: string }) {
  const languages = allLanguages()
  if (languages.length < 2) return null
  return (
    <nav aria-label={label} className="zi:flex zi:flex-wrap zi:gap-3">
      {languages.map((language) => (
        <Link
          key={language.code}
          className="zi-link"
          href={hrefFor(language.code)}
          hrefLang={language.code}
          lang={language.code}
          aria-current={language.code === current ? 'page' : undefined}
        >
          {language.name}
        </Link>
      ))}
    </nav>
  )
}
