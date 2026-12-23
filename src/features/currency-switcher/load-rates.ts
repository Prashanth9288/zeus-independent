'use server'

// The pages' one read of the stored rates. It is a 'use server' file on purpose: code in the browser that imports this
// feature gets only a reference to it, never the database code. It takes nothing and returns what the page shows.
import { unstable_cache } from 'next/cache'

import type { Rate } from '@/domain/currency'
import { getRates } from '@/server/fx'

// The job stores new rates once a day; a page picks them up within the hour.
const CACHE_SECONDS = 3600

export async function loadRates(): Promise<Rate[]> {
  return unstable_cache(() => getRates(), ['zi', 'fx-rates'], { revalidate: CACHE_SECONDS })()
}
