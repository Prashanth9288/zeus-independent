// A-2.6 test helper (not a test): a pretend Shopify Admin API and staged-upload host. It answers the four requests the
// Files writer makes and records every request, so a test can check what was sent, to whom, and in what order.
// Nothing here touches the network; every value is made up.
import type { FetchInit, FetchLike, FetchResponse } from '@/server/shopify/files-api'

export const TOKEN = 'shpat_made_up_token_0000000000'
export const SHOP = 'zi-dev-test.myshopify.com'
export const TARGET_URL = 'https://shopify-staged-uploads.storage.googleapis.com/tmp/12345/images/'
export const RESOURCE_URL = `${TARGET_URL}photo.jpg`
export const CDN_URL = 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/photo.jpg?v=1700000000'

export type Operation = 'staged' | 'create' | 'node' | 'target' | 'other'
export type Call = {
  url: string
  init: FetchInit
  operation: Operation
  variables?: Record<string, unknown>
  query?: string
}

export type FakeOptions = {
  /** The file status the polling query answers with, in order; the last one repeats. */
  polls?: string[]
  /** The image link a READY file reports (null: READY but no image yet). */
  imageUrl?: string | null
  stagedUrl?: string
  /** The address the staged target reports as its resource, instead of the one derived from the target address. */
  resourceUrl?: string
  /** The upload details (form parameters) the staged target reports, instead of the normal three. */
  parameters?: unknown
  /** The id fileCreate reports for the file it made. */
  createdId?: string
  /** Answer the polling query with no file at all. */
  nodeNull?: boolean
  userErrors?: { staged?: { field: string[]; message: string }[]; create?: { field: string[]; message: string }[] }
  fileErrors?: { code: string; message: string }[]
  /** The HTTP status of the answer to the Admin API (every GraphQL call). */
  graphqlStatus?: number
  /** The HTTP status of the answer to the upload to the staged target. */
  targetStatus?: number
  /** A raw body to answer the Admin API with, instead of the normal JSON. */
  rawBody?: string
  /** GraphQL-level errors to answer the Admin API with. */
  graphqlErrors?: { message: string; extensions?: { code?: string } }[]
  /** Throw this from fetch instead of answering. */
  rejectWith?: Error
}

const reply = (status: number, body: string): FetchResponse => ({ status, text: async () => body })
const json = (value: unknown, status = 200): FetchResponse => reply(status, JSON.stringify(value))

export function fakeShopify(options: FakeOptions = {}) {
  const calls: Call[] = []
  let pollIndex = 0
  const polls = options.polls ?? ['PROCESSING', 'PROCESSING', 'READY']

  const fetch: FetchLike = async (url, init) => {
    if (options.rejectWith) {
      calls.push({ url, init, operation: 'other' })
      throw options.rejectWith
    }
    const isAdmin = /^https:\/\/[^/]+\.myshopify\.com\/admin\/api\/[^/]+\/graphql\.json$/.test(url)
    if (!isAdmin) {
      calls.push({ url, init, operation: 'target' })
      return reply(options.targetStatus ?? 201, '')
    }
    const parsed = typeof init.body === 'string' ? (JSON.parse(init.body) as { query: string; variables?: Record<string, unknown> }) : null
    const query = parsed?.query ?? ''
    const operation: Operation = /stagedUploadsCreate/.test(query)
      ? 'staged'
      : /fileCreate/.test(query)
        ? 'create'
        : /node\(/.test(query)
          ? 'node'
          : 'other'
    calls.push({ url, init, operation, variables: parsed?.variables, query })

    if (options.rawBody !== undefined) return reply(options.graphqlStatus ?? 200, options.rawBody)
    if ((options.graphqlStatus ?? 200) !== 200) return reply(options.graphqlStatus as number, '{"errors":"nope"}')
    if (options.graphqlErrors) return json({ errors: options.graphqlErrors })

    if (operation === 'staged') {
      const stagedUrl = options.stagedUrl ?? TARGET_URL
      return json({
        data: {
          stagedUploadsCreate: {
            stagedTargets: options.userErrors?.staged?.length
              ? null
              : [
                  {
                    url: stagedUrl,
                    resourceUrl: options.resourceUrl ?? `${stagedUrl}photo.jpg`,
                    parameters: options.parameters ?? [
                      { name: 'key', value: 'tmp/12345/images/photo.jpg' },
                      { name: 'policy', value: 'made-up-policy' },
                      { name: 'x-goog-signature', value: 'made-up-signature' },
                    ],
                  },
                ],
            userErrors: options.userErrors?.staged ?? [],
          },
        },
      })
    }
    if (operation === 'create') {
      const alt = ((parsed?.variables?.files as { alt?: string }[] | undefined) ?? [])[0]?.alt ?? ''
      return json({
        data: {
          fileCreate: {
            files: options.userErrors?.create?.length ? null : [{ id: options.createdId ?? 'gid://shopify/MediaImage/1001', fileStatus: 'UPLOADED', alt }],
            userErrors: options.userErrors?.create ?? [],
          },
        },
      })
    }
    if (operation === 'node') {
      if (options.nodeNull) return json({ data: { node: null } })
      const status = polls[Math.min(pollIndex, polls.length - 1)]
      pollIndex += 1
      const imageUrl = options.imageUrl === undefined ? CDN_URL : options.imageUrl
      return json({
        data: {
          node: {
            id: 'gid://shopify/MediaImage/1001',
            fileStatus: status,
            image: status === 'READY' && imageUrl !== null ? { url: imageUrl } : null,
            fileErrors: options.fileErrors ?? [],
          },
        },
      })
    }
    return json({ data: {} })
  }

  const ofKind = (operation: Operation) => calls.filter((call) => call.operation === operation)
  return { fetch, calls, ofKind }
}

/** A sleep that does not wait, and remembers how long it was asked to. */
export function fakeSleep() {
  const waits: number[] = []
  return { sleep: async (ms: number) => void waits.push(ms), waits }
}

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)
const pad = (head: Uint8Array, total = 64): Uint8Array => {
  const out = new Uint8Array(Math.max(total, head.length))
  out.set(head)
  return out
}
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

/** The first bytes of each picture type the writer accepts, padded so each looks like a small file. */
export const PICTURES = {
  jpeg: pad(bytes(0xff, 0xd8, 0xff, 0xe0)),
  png: pad(bytes(0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a)),
  gif: pad(bytes(...ascii('GIF89a'))),
  webp: pad(bytes(...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'))),
  avif: pad(bytes(0, 0, 0, 0x1c, ...ascii('ftypavif'))),
  avis: pad(bytes(0, 0, 0, 0x1c, ...ascii('ftypavis'))),
  wave: pad(bytes(...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE'))),
  mp4: pad(bytes(0, 0, 0, 0x18, ...ascii('ftypisom'))),
  gif87: pad(bytes(...ascii('GIF87a'))),
  text: pad(bytes(...ascii('hello, this is not a picture'))),
}
