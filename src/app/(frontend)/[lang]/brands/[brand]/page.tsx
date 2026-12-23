import type { Metadata } from 'next'

import { brandMetadata, brandScreen } from '../../../brand-route'
import type { SearchParams } from '../../../hub-route'
import { languageOf } from '../../language'

// A-6.8: the brand page in another language. The watch pages in other languages are Person B's (B-6.11).
type Props = { params: Promise<{ lang: string; brand: string }>; searchParams: SearchParams }

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { code } = await languageOf(params)
  return brandMetadata((await params).brand, searchParams, code)
}

export default async function LanguageBrandRoute({ params, searchParams }: Props) {
  const { code } = await languageOf(params)
  return brandScreen((await params).brand, searchParams, code)
}
