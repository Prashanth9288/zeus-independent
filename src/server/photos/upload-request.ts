// A-2.7 (PRD ADM-3): what the upload endpoint does with a request, kept apart from route.ts so it can be tested without a
// database, a running server or a store. It takes a file or a picture address from the photo screen, puts the picture
// into Shopify Files through the A-2.6 service and answers with the link only. The screen puts that link into the photo
// record, and the editor's Save stores it (where the link check of A-1.7 judges it again).
//
// It writes to the DEV store only: the guard is always asked with live: false, whatever the form or the settings say.
// Uploading to the live store from this screen is a later decision of the owner's (AP-19, AP-41).
//
// Order matters (guide section 8.2): the caller is judged first, from the request headers, before the body is read.
// 401 means nobody is signed in, 403 means someone is but may not upload photos.
import { can, type Role } from '../../access/roles'
import { ShopifyFilesError, type FetchLike } from '../shopify/files-api'
import { readShopFilesPrefix } from './shop-prefix'
import type { Caller } from './take-down'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_TEXT } from './upload-limit'
import { PhotoRefused, uploadPhoto, type PhotoSource } from './uploader'
import { resolveWriteTarget, type WriteTarget } from './write-guard'

export type PhotoUploadDeps = {
  /** Payload's own sign-in check for these headers (login cookie and the CSRF rules included). Null: nobody. */
  authenticate: (headers: Headers) => Promise<Caller | null>
  /** The brand's handle, looked up as the caller, or null when there is no such brand. */
  findBrandHandle: (brandId: number, user: Caller) => Promise<string | null>
  env: Record<string, string | undefined>
  fetch: FetchLike
  sleep?: (ms: number) => Promise<void>
}

/** The form around the picture: its text fields and the multipart boundaries. */
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 64 * 1024

const TOO_LARGE = `The picture is larger than ${MAX_UPLOAD_TEXT}.`
const SHOPIFY_FAILED = 'Shopify did not accept the picture. Try again, and tell the owner if it keeps failing.'
const FAILED = 'The photo could not be uploaded. Try again, and tell the owner if it keeps failing.'

export const canUploadPhotos = (role: Role | null | undefined): boolean =>
  can(role, 'catalogue:write') && can(role, 'admin:login')

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const refuse = (status: number, error: string): Response => answer(status, { error })

const wholeNumber = (value: FormDataEntryValue | null): number | null => {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) return null
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : null
}

const isMultipart = (contentType: string | null): boolean =>
  (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'multipart/form-data'

/**
 * The name Shopify is given. The service accepts only letters, digits, dot, dash and underscore, and everyday file names
 * have spaces and brackets, so anything else becomes a dash. Whether the picture is what its extension says is the
 * service's check, not this one's.
 */
export function plainFileName(name: string): string {
  const plain = (text: string): string =>
    text
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 100)
  const dot = name.lastIndexOf('.')
  if (dot < 0) return plain(name) || 'photo'
  return `${plain(name.slice(0, dot)) || 'photo'}.${name.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '')}`
}

/**
 * The form in the body, or 'too large' as soon as more than MAX_BODY_BYTES have arrived. The bytes are counted because a
 * request sent in pieces has no Content-Length (issue 121). Throws when the body is not a readable form.
 */
async function readForm(request: Request): Promise<FormData | 'too large'> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return 'too large'
  let size = 0
  const counted = request.body?.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(piece, controller) {
        size += piece.byteLength
        // An error here also stops the sender: nothing more is read.
        if (size > MAX_BODY_BYTES) controller.error(new Error('too large'))
        else controller.enqueue(piece)
      },
    }),
  )
  try {
    return await new Response(counted, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData()
  } catch (error) {
    if (size > MAX_BODY_BYTES) return 'too large'
    throw error
  }
}

async function upload(request: Request, deps: PhotoUploadDeps): Promise<Response> {
  const user = await deps.authenticate(request.headers)
  if (!user) return refuse(401, 'Sign in to upload a photo.')
  if (!canUploadPhotos(user.role)) return refuse(403, 'Only an owner or an editor can upload a photo.')

  if (!isMultipart(request.headers.get('content-type'))) return refuse(415, 'Send the photo as a form.')
  let form: FormData | 'too large'
  try {
    form = await readForm(request)
  } catch {
    return refuse(400, 'The upload could not be read. Try again.')
  }
  if (form === 'too large') return refuse(413, TOO_LARGE)

  const brandId = wholeNumber(form.get('brandId'))
  if (brandId === null) return refuse(400, 'brandId must be a whole number from 1 up.')
  const file = form.get('file')
  const address = form.get('address')
  const hasFile = file instanceof File
  const hasAddress = typeof address === 'string' && address !== ''
  if (hasFile === hasAddress) return refuse(400, 'Send either a file or a picture address, not both.')
  if (hasFile && file.size > MAX_UPLOAD_BYTES) return refuse(413, TOO_LARGE)

  const brand = await deps.findBrandHandle(brandId, user)
  if (brand === null) return refuse(404, 'There is no brand with that number.')

  let target: WriteTarget
  let shopPrefix: string | undefined
  try {
    target = resolveWriteTarget({ brand, live: false, apply: true }, deps.env)
    shopPrefix = readShopFilesPrefix(deps.env)
  } catch (error) {
    // Both refusals name the setting that is wrong and never repeat its value.
    return refuse(503, `Photo upload is not set up on this server. ${(error as Error).message}`)
  }

  const source: PhotoSource = hasFile
    ? { kind: 'file', filename: plainFileName(file.name), bytes: new Uint8Array(await file.arrayBuffer()) }
    : { kind: 'address', url: address as string }
  const field = (name: string): string => {
    const value = form.get(name)
    return typeof value === 'string' ? value : ''
  }
  try {
    const saved = await uploadPhoto(
      { brand, source, alt: field('alt'), credit: field('credit'), sourceUrl: field('sourceUrl') },
      target,
      { fetch: deps.fetch, sleep: deps.sleep, shopPrefix },
    )
    return answer(200, { ok: true, url: saved.url })
  } catch (error) {
    if (error instanceof PhotoRefused) return refuse(422, error.message)
    if (error instanceof ShopifyFilesError) {
      // The client has already taken the token out of this message.
      console.error('photo upload: Shopify:', error.message)
      return refuse(502, SHOPIFY_FAILED)
    }
    throw error
  }
}

export async function handlePhotoUpload(request: Request, deps: PhotoUploadDeps): Promise<Response> {
  try {
    return await upload(request, deps)
  } catch (error) {
    // The reason can hold a database address or a password; it stays out of the reply and out of the log.
    console.error('photo upload failed:', error instanceof Error ? error.name : 'unknown error')
    return refuse(500, FAILED)
  }
}
