import config from '@payload-config'
import { getPayload } from 'payload'

import { handleMarketResults, payloadMarketStore } from '@/server/market'

// B-5.2: POST /api/market/results, called by the daily market job with the system account's API key
// (header "Authorization: users API-Key <key>"); anyone else gets 403. What it does is in
// src/server/market/handle-market.ts; the request and the reply are in team/contracts/data-model.md,
// "Market lookups (B-5.2)". Only POST is exported, so every other method gets 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handleMarketResults(request, {
    authenticate: async (headers) => (await payload.auth({ headers })).user,
    today: () => new Date().toISOString().slice(0, 10),
    store: payloadMarketStore(payload),
  })
}
