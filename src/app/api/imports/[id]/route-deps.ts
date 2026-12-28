import config from '@payload-config'
import { getPayload } from 'payload'

import { type ImportRouteDeps, payloadImportStore } from '@/server/imports'

// B-5.6: what the three import routes hand to src/server/imports: Payload's own sign-in check (the admin's cookie) and
// the real table. No writer is given, so the apply route's write stays switched off (held, see the B-5.6 evidence).
export async function importRouteDeps(): Promise<ImportRouteDeps> {
  const payload = await getPayload({ config })
  return {
    authenticate: async (headers) => (await payload.auth({ headers })).user,
    store: payloadImportStore(payload),
  }
}

export type IdParams = { params: Promise<{ id: string }> }
