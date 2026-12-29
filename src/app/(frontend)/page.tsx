import type { Metadata } from 'next'

import { hubMetadata, hubScreen, type SearchParams } from './hub-route'

// A-2.3 (PRD PUB-1): the hub. A thin wrapper (section 4.6): the data comes from getHub() and the page is drawn by
// src/features/hub.
export async function generateMetadata(): Promise<Metadata> {
  return hubMetadata()
}

export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  return hubScreen(searchParams)
}
