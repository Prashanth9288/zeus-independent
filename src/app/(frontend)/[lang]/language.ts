// A-6.8: the language of an address under /<code>/. An address whose first part is not one of the languages is not
// found; this matters because [lang] catches every first part that no other page has.
import { notFound } from 'next/navigation'

import { extraLanguage, type Language } from '@/lib/seo/languages'

export async function languageOf(params: Promise<{ lang: string }>): Promise<Language> {
  const language = extraLanguage((await params).lang)
  if (!language) notFound()
  return language
}
