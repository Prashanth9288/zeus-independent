// A-2.6 (PRD ADM-3, PIPE-3): the small Shopify Admin client the photo writer uses. It makes four kinds of request and
// no other: stagedUploadsCreate (a place to put a file), the upload to that place, fileCreate (make the Shopify file) and
// a poll of the file until it is READY. Needs the write_files permission on the app that owns the token.
//
// It is given its fetch, so tests never touch the network, and it is built for a token that must never leak:
//  - the token goes only to the shop's own Admin API address, never to the staged upload address;
//  - no request follows a redirect (a redirect could carry the token to another host);
//  - nothing is repeated on its own: a repeated fileCreate could make a second file;
//  - every message that leaves this file has the token cut out of it, and no error keeps the original as its cause.
import { isWebLink } from '../../domain/rules/web-link'

/** The Admin API version the writer is written against (the document of fileCreate this was checked on is 2026-10). */
export const SHOPIFY_API_VERSION = '2026-10'

export type FetchInit = {
  method: 'POST'
  headers: Record<string, string>
  body: string | FormData
  redirect: 'manual'
  signal: AbortSignal
}
export type FetchResponse = { status: number; text(): Promise<string> }
/** The part of fetch this client uses; the global fetch fits it. */
export type FetchLike = (url: string, init: FetchInit) => Promise<FetchResponse>

export class ShopifyFilesError extends Error {
  /** True only when it is certain that this request left no usable file in the store, so it may be made again. */
  readonly nothingMade: boolean
  /** True when Shopify answered and the trouble is this one picture, so it says nothing about the next one. */
  readonly onlyThisPicture: boolean
  constructor(message: string, nothingMade = false, onlyThisPicture = false) {
    super(message)
    this.name = 'ShopifyFilesError'
    this.nothingMade = nothingMade
    this.onlyThisPicture = onlyThisPicture
  }
}

export type StagedTarget = { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }

export type FilesClient = {
  stagedUpload(file: { filename: string; mimeType: string; fileSize: number }): Promise<StagedTarget>
  putToTarget(target: StagedTarget, file: { filename: string; mimeType: string; bytes: Uint8Array }): Promise<void>
  createImage(input: { originalSource: string; alt: string }): Promise<{ id: string; status: string }>
  waitForImage(id: string, options?: { attempts?: number; delayMs?: number }): Promise<{ url: string }>
}

const ADMIN_TIMEOUT_MS = 30_000
const UPLOAD_TIMEOUT_MS = 120_000
const DEFAULT_ATTEMPTS = 20
const DEFAULT_DELAY_MS = 1_500

const SHOP = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/
const MEDIA_IMAGE_ID = /^gid:\/\/shopify\/MediaImage\/[0-9]+$/
// A header value: visible ASCII only, so a token cannot carry a line break into the request.
const TOKEN_SHAPE = /^[\x21-\x7e]{1,512}$/

/** The text with every secret cut out of it. */
export function redactSecrets(text: string, secrets: (string | null | undefined)[]): string {
  let clean = text
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join('[token]')
  }
  return clean
}

const sleepFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const STAGED = `mutation($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) {
    stagedTargets { url resourceUrl parameters { name value } }
    userErrors { field message }
  }
}`
const CREATE = `mutation($files: [FileCreateInput!]!) {
  fileCreate(files: $files) {
    files { id fileStatus alt }
    userErrors { field message }
  }
}`
const POLL = `query($id: ID!) {
  node(id: $id) {
    ... on MediaImage { id fileStatus image { url } fileErrors { code message } }
  }
}`

type UserError = { message?: unknown }
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function createFilesClient(options: {
  shop: string
  token: string
  fetch: FetchLike
  sleep?: (ms: number) => Promise<void>
}): FilesClient {
  const { shop, fetch } = options
  const sleep = options.sleep ?? sleepFor
  if (!SHOP.test(shop)) {
    throw new ShopifyFilesError('The shop must be exactly <name>.myshopify.com (lower-case letters, digits and hyphens).')
  }
  const token = options.token.trim()
  if (token === '') throw new ShopifyFilesError('The write token is missing.', true)
  if (!TOKEN_SHAPE.test(token)) throw new ShopifyFilesError('The write token is not written the way a token is (visible characters only).', true)

  const clean = (text: string): string => redactSecrets(text, [token, options.token])
  const reason = (error: unknown): string => clean(error instanceof Error ? error.message : 'unknown error').slice(0, 200)
  const said = (errors: unknown): string =>
    clean(
      (Array.isArray(errors) ? (errors as UserError[]) : [])
        .map((error) => (typeof error?.message === 'string' ? error.message : ''))
        .filter(Boolean)
        .join('; '),
    ).slice(0, 300)

  async function admin(query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    let response: FetchResponse
    try {
      response = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
        redirect: 'manual',
        signal: AbortSignal.timeout(ADMIN_TIMEOUT_MS),
      })
    } catch (error) {
      throw new ShopifyFilesError(`Shopify could not be reached: ${reason(error)}`)
    }
    const { status } = response
    if (status === 401 || status === 403) {
      throw new ShopifyFilesError('Shopify refused the write token. It must belong to this shop\'s app and have the write_files permission.', true)
    }
    if (status === 429) throw new ShopifyFilesError('Shopify asked us to slow down. Try again in a minute.', true)
    if (status >= 300 && status < 400) throw new ShopifyFilesError('Shopify answered with a redirect, which is never followed.', true)
    if (status !== 200) throw new ShopifyFilesError(`Shopify answered with status ${status}.`)

    let body: unknown
    try {
      body = JSON.parse(await response.text())
    } catch {
      throw new ShopifyFilesError('Shopify\'s answer was not JSON, so it could not be understood.')
    }
    if (!isRecord(body)) throw new ShopifyFilesError('Shopify\'s answer could not be understood.')
    if (body.errors !== undefined) {
      const errors = body.errors
      const throttled = Array.isArray(errors) && errors.some((e) => isRecord(e) && isRecord(e.extensions) && e.extensions.code === 'THROTTLED')
      if (throttled) throw new ShopifyFilesError('Shopify asked us to slow down. Try again in a minute.', true)
      throw new ShopifyFilesError(`Shopify reported an error: ${said(errors) || 'no details'}`)
    }
    if (!isRecord(body.data)) throw new ShopifyFilesError('Shopify\'s answer held no data.')
    return body.data
  }

  const safeAddress = (value: unknown): value is string => typeof value === 'string' && value.startsWith('https://') && isWebLink(value)

  return {
    async stagedUpload(file) {
      const data = await admin(STAGED, {
        input: [
          {
            resource: 'IMAGE',
            filename: file.filename,
            mimeType: file.mimeType,
            httpMethod: 'POST',
            fileSize: String(file.fileSize),
          },
        ],
      })
      const payload = isRecord(data.stagedUploadsCreate) ? data.stagedUploadsCreate : {}
      const refusal = said(payload.userErrors)
      if (refusal) throw new ShopifyFilesError(`Shopify refused the upload request: ${refusal}`)
      const targets = Array.isArray(payload.stagedTargets) ? payload.stagedTargets : []
      const target = isRecord(targets[0]) ? targets[0] : null
      if (!target) throw new ShopifyFilesError('Shopify gave no place to upload the file to.')
      // The pixels go to this address, so it must be a plain https address of a public site.
      if (!safeAddress(target.url) || !safeAddress(target.resourceUrl)) {
        throw new ShopifyFilesError('Shopify gave an upload address that is not safe to use, so nothing was sent.')
      }
      // A POST upload to Shopify's storage always comes with a list of form fields (key, policy, signature ...); without
      // them the upload cannot work, so a missing, empty or malformed list is refused before any pixel is sent.
      const parameters: unknown[] = Array.isArray(target.parameters) ? target.parameters : []
      const checked = parameters.map((p) => (isRecord(p) && typeof p.name === 'string' && typeof p.value === 'string' ? { name: p.name, value: p.value } : null))
      if (checked.length === 0 || checked.some((p) => p === null)) {
        throw new ShopifyFilesError('Shopify gave upload details that could not be understood.')
      }
      return { url: target.url, resourceUrl: target.resourceUrl, parameters: checked as { name: string; value: string }[] }
    },

    async putToTarget(target, file) {
      const form = new FormData()
      for (const parameter of target.parameters) form.append(parameter.name, parameter.value)
      form.append('file', new Blob([file.bytes], { type: file.mimeType }), file.filename)
      let response: FetchResponse
      try {
        // No token here: the staged address is Shopify's storage, and its form already holds what it needs.
        response = await fetch(target.url, {
          method: 'POST',
          headers: {},
          body: form,
          redirect: 'manual',
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        })
      } catch (error) {
        throw new ShopifyFilesError(`The upload to Shopify's storage could not be sent: ${reason(error)}`)
      }
      if (response.status !== 200 && response.status !== 201 && response.status !== 204) {
        throw new ShopifyFilesError(`The upload to Shopify's storage failed (status ${response.status}).`)
      }
    },

    async createImage(input) {
      const data = await admin(CREATE, {
        files: [
          {
            originalSource: input.originalSource,
            contentType: 'IMAGE',
            alt: input.alt,
            // Never REPLACE: a new picture must not overwrite a file that already has the same name.
            duplicateResolutionMode: 'APPEND_UUID',
          },
        ],
      })
      const payload = isRecord(data.fileCreate) ? data.fileCreate : {}
      const refusal = said(payload.userErrors)
      if (refusal) throw new ShopifyFilesError(`Shopify refused the file: ${refusal}`, true, true)
      const files = Array.isArray(payload.files) ? payload.files : []
      const file = isRecord(files[0]) ? files[0] : null
      if (!file || typeof file.id !== 'string' || !MEDIA_IMAGE_ID.test(file.id)) {
        throw new ShopifyFilesError('Shopify did not say which file it made.')
      }
      return { id: file.id, status: typeof file.fileStatus === 'string' ? file.fileStatus : 'UNKNOWN' }
    },

    async waitForImage(id, waiting = {}) {
      if (!MEDIA_IMAGE_ID.test(id)) throw new ShopifyFilesError('That is not the id of a Shopify image file.')
      const attempts = waiting.attempts ?? DEFAULT_ATTEMPTS
      const delayMs = waiting.delayMs ?? DEFAULT_DELAY_MS
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        // The file exists by now, so no failure of this question may say that nothing was made.
        const data = await admin(POLL, { id }).catch((error: unknown) => {
          throw new ShopifyFilesError(reason(error))
        })
        const node = isRecord(data.node) ? data.node : null
        if (!node) throw new ShopifyFilesError('Shopify has no such file.')
        if (node.fileStatus === 'READY') {
          const image = isRecord(node.image) ? node.image : null
          if (!image || typeof image.url !== 'string' || image.url === '') {
            throw new ShopifyFilesError('Shopify says the file is ready but gave no image link.')
          }
          return { url: image.url }
        }
        if (node.fileStatus === 'FAILED') {
          const why = said(node.fileErrors)
          throw new ShopifyFilesError(`Shopify could not process the file${why ? `: ${why}` : '.'}`, true, true)
        }
        if (attempt < attempts) await sleep(delayMs)
      }
      // Not onlyThisPicture: a store that is slow for everything looks exactly like this, one picture after another.
      throw new ShopifyFilesError(
        `The file was not ready after ${attempts} checks. It may still finish in Shopify; look in Files before trying again.`,
      )
    },
  }
}
