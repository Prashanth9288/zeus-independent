import type { Metadata } from 'next'

import { EXTRA_LANGUAGES } from '@/lib/seo/languages'

import { hubMetadata, hubScreen, type SearchParams } from '../hub-route'
import { languageOf } from './language'

// A-6.8: the hub in another language. Only the listed languages have this address, so any other word there is a real
// "not found" (status 404). It is said here and not in the layout, where it would also close the list of brands.
export const dynamicParams = false
export const generateStaticParams = () => EXTRA_LANGUAGES.map(({ code }) => ({ lang: code }))
type Props = { params: Promise<{ lang: string }>; searchParams: SearchParams }

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  return hubMetadata((await languageOf(params)).code)
}

export default async function LanguageHubRoute({ params, searchParams }: Props) {
  return hubScreen(searchParams, (await languageOf(params)).code)
}
