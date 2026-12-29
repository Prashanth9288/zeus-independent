// A made-up Shopify store for the redirect script's tests: metaobject entries, one page, and URL redirects. It answers the
// Admin API the way the script asks, so no test touches the network.
import type { FetchLike } from '@/server/shopify/redirects'

export type Entry = { id: string; handle: string; status: 'ACTIVE' | 'DRAFT' | null }

export function fakeStore(seed: {
  brands?: Entry[]
  watches?: Entry[]
  hubPublished?: boolean
  redirects?: { id: string; path: string; target: string }[]
}) {
  const store = {
    brands: seed.brands ?? [],
    watches: seed.watches ?? [],
    hub: { id: 'gid://shopify/Page/1', handle: 'zeus-independent', isPublished: seed.hubPublished ?? true },
    redirects: [...(seed.redirects ?? [])],
    writes: [] as string[],
    requests: [] as { url: string; headers: Record<string, string>; redirect: string }[],
    /** Set to make the next writes fail: each entry is used by one mutation. */
    failures: [] as ('error' | 'throttled')[],
  }
  let made = 0
  const answer = (data: unknown, extra: Record<string, unknown> = {}) => ({
    status: 200,
    text: async () => JSON.stringify({ data, ...extra }),
  })
  const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })

  const fetch: FetchLike = async (url, init) => {
    store.requests.push({ url, headers: init.headers, redirect: init.redirect })
    const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, never> }
    const name = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1]
    if (name === 'ZiEntries') {
      const list = variables['type'] === ('zi_brand' as never) ? store.brands : store.watches
      return answer({
        metaobjects: page(
          list.map((e) => ({ id: e.id, handle: e.handle, capabilities: { publishable: e.status ? { status: e.status } : null } })),
        ),
      })
    }
    if (name === 'ZiHubPage') return answer({ pages: page([store.hub]) })
    if (name === 'ZiRedirects') return answer({ urlRedirects: page(store.redirects) })

    const failure = store.failures.shift()
    if (failure === 'throttled') return answer(null, { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] })
    const refuse = failure === 'error' ? [{ message: 'made-up refusal' }] : []
    const input = variables as unknown as {
      id: string
      metaobject?: { capabilities: { publishable: { status: 'ACTIVE' | 'DRAFT' } } }
      page?: { isPublished: boolean }
      urlRedirect?: { path: string; target: string }
    }
    if (name === 'ZiEntryStatus') {
      const status = input.metaobject!.capabilities.publishable.status
      if (!refuse.length) {
        const entry = [...store.brands, ...store.watches].find((e) => e.id === input.id)!
        entry.status = status
        store.writes.push(`${status} ${entry.handle}`)
      }
      return answer({ metaobjectUpdate: { metaobject: { id: input.id }, userErrors: refuse } })
    }
    if (name === 'ZiPageStatus') {
      if (!refuse.length) {
        store.hub.isPublished = input.page!.isPublished
        store.writes.push(`${input.page!.isPublished ? 'ACTIVE' : 'DRAFT'} ${store.hub.handle}`)
      }
      return answer({ pageUpdate: { page: { id: input.id }, userErrors: refuse } })
    }
    if (name === 'ZiRedirectCreate') {
      if (refuse.length) return answer({ urlRedirectCreate: { urlRedirect: null, userErrors: refuse } })
      const redirect = { id: `gid://shopify/UrlRedirect/${(made += 1) + 100}`, ...input.urlRedirect! }
      store.redirects.push(redirect)
      store.writes.push(`redirect ${redirect.path}`)
      return answer({ urlRedirectCreate: { urlRedirect: { id: redirect.id }, userErrors: [] } })
    }
    if (name === 'ZiRedirectDelete') {
      const at = store.redirects.findIndex((r) => r.id === input.id)
      if (at >= 0 && !refuse.length) store.writes.push(`remove ${store.redirects.splice(at, 1)[0].path}`)
      return answer({ urlRedirectDelete: { deletedUrlRedirectId: input.id, userErrors: refuse } })
    }
    throw new Error(`the made-up store was asked something unknown: ${name}`)
  }
  return { store, fetch }
}
