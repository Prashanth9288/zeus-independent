// A-2.6 (PRD ADM-3, PIPE-3): the shared photo uploader. It puts a picture into Shopify Files, from a file or from a web
// address, keeps its alt text, credit and source, and returns only the link for the photos table: the database never
// holds pixels. The admin upload screen (A-2.7) and the photo copier (A-5.4) call this module.
//
// What it will not do:
//  - upload anything in a dry run (no --apply) or without a token: uploadPhoto refuses before any request;
//  - take a file that is not a plain picture (JPEG, PNG, GIF, WebP or AVIF, checked from its first bytes, up to 20 MB), a
//    file name that is not plain, or an address that is not a plain https address of a public site;
//  - accept a link back from Shopify that is not on cdn.shopify.com (and, with the shop folder set, not in this shop's
//    own folder), so another shop's file can never be recorded as ours;
//  - keep a picture without alt text, a credit and a source link (R9: no credit and no link, no photo).
// Which store it writes to is decided by write-guard.ts; this file only does what the guard allows.
//
// A copy from an address hands the address to Shopify, which fetches it itself: this server never downloads the picture.
// Whether the brand's site allows that, and who may use the photo, is A-5.4's and AP-25's to settle before they copy.
import { imageLinkProblem } from '../../domain/rules/image-link'
import { isValidHandle } from '../../domain/rules/handle'
import { isWebLink } from '../../domain/rules/web-link'
import {
  ShopifyFilesError,
  createFilesClient,
  redactSecrets,
  type FetchLike,
} from '../shopify/files-api'
import type { WriteTarget } from './write-guard'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_ALT = 512
const MAX_CREDIT = 200
const MAX_ADDRESS = 2000

/** Raised when the picture or its details are not acceptable. The message never repeats an address or a file name. */
export class PhotoRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PhotoRefused'
  }
}

export type PhotoSource = { kind: 'file'; filename: string; bytes: Uint8Array } | { kind: 'address'; url: string }
export type PhotoRequest = { brand: string; source: PhotoSource; alt: string; credit: string; sourceUrl: string }

/** What is handed to the photos table: the link and what must stay with it. Never pixels, never a token. */
export type SavedImage = { url: string; alt: string; credit: string; sourceUrl: string }
export type UploadResult = SavedImage & { fileId: string }

export type UploadPlan = {
  mode: 'dev' | 'live'
  shop: string
  brand: string
  action: 'upload-file' | 'copy-address'
  filename: string | null
  mimeType: string | null
  bytes: number | null
  address: string | null
  alt: string
  credit: string
  sourceUrl: string
}

export type UploadDeps = {
  fetch: FetchLike
  sleep?: (ms: number) => Promise<void>
  /** This shop's folder on cdn.shopify.com (ZI_SHOP_FILES_PREFIX); left out, any cdn.shopify.com file is accepted. */
  shopPrefix?: string
  /** Where the link is recorded (the photos table). Left out, the caller records it from the result. */
  saveImage?: (image: SavedImage) => Promise<void>
  pollAttempts?: number
  pollDelayMs?: number
}

const EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
}
const FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/

const text = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to))
const startsWith = (bytes: Uint8Array, ...head: number[]): boolean => head.every((value, index) => bytes[index] === value)

/** The picture type the first bytes show, or null when they show none that is accepted. */
function sniff(bytes: Uint8Array): string | null {
  if (startsWith(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (startsWith(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  const sixBytes = text(bytes, 0, 6)
  if (sixBytes === 'GIF87a' || sixBytes === 'GIF89a') return 'image/gif'
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'image/webp'
  if (text(bytes, 4, 8) === 'ftyp' && ['avif', 'avis'].includes(text(bytes, 8, 12))) return 'image/avif'
  return null
}

const tidy = (value: string): string => value.replace(/\s+/g, ' ').trim()

function hasControlOrSpace(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x20 || code === 0x7f) return true
  }
  return false
}

const isPlainWebAddress = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_ADDRESS &&
  value.startsWith('https://') &&
  !hasControlOrSpace(value) &&
  isWebLink(value)

type Checked = {
  brand: string
  alt: string
  credit: string
  sourceUrl: string
  source: { kind: 'file'; filename: string; bytes: Uint8Array; mimeType: string } | { kind: 'address'; url: string }
}

/** The one place a picture and its details are judged, for a dry run and for an upload alike. */
function check(request: PhotoRequest): Checked {
  if (!isValidHandle(request.brand)) throw new PhotoRefused('The brand must be a plain handle.')
  const alt = typeof request.alt === 'string' ? tidy(request.alt) : ''
  if (alt === '' || alt.length > MAX_ALT) throw new PhotoRefused(`The alt text is missing or longer than ${MAX_ALT} characters.`)
  const credit = typeof request.credit === 'string' ? tidy(request.credit) : ''
  if (credit === '' || credit.length > MAX_CREDIT) throw new PhotoRefused(`The credit is missing or longer than ${MAX_CREDIT} characters.`)
  if (!isPlainWebAddress(request.sourceUrl)) {
    throw new PhotoRefused('The source must be a plain https web link of a public site (no link, no photo).')
  }
  const base = { brand: request.brand, alt, credit, sourceUrl: request.sourceUrl }

  const source = request.source
  if (source.kind === 'address') {
    if (!isPlainWebAddress(source.url)) {
      throw new PhotoRefused('The picture address must be a plain https address of a public website (no spaces, login part, IP address or this computer).')
    }
    return { ...base, source: { kind: 'address', url: source.url } }
  }

  const { filename, bytes } = source
  const extension = typeof filename === 'string' ? (filename.split('.').pop() ?? '').toLowerCase() : ''
  if (typeof filename !== 'string' || !FILENAME.test(filename) || !filename.includes('.') || !Object.hasOwn(EXTENSIONS, extension)) {
    throw new PhotoRefused('The file name must be plain (letters, digits, dot, dash, underscore) and end in .jpg, .jpeg, .png, .gif, .webp or .avif.')
  }
  if (!(bytes instanceof Uint8Array)) throw new PhotoRefused('The file must be given as bytes.')
  if (bytes.length === 0) throw new PhotoRefused('The file is empty.')
  if (bytes.length > MAX_FILE_BYTES) throw new PhotoRefused(`The file is larger than ${MAX_FILE_BYTES / (1024 * 1024)} MB.`)
  const mimeType = sniff(bytes)
  if (mimeType === null) throw new PhotoRefused('The file is not a supported picture (JPEG, PNG, GIF, WebP or AVIF).')
  if (mimeType !== EXTENSIONS[extension]) throw new PhotoRefused('The file name does not match what the file is: the extension and the picture type differ.')
  return { ...base, source: { kind: 'file', filename, bytes, mimeType } }
}

/** A dry run: judges the picture exactly as an upload would, makes no request, and says what would be done. */
export function planUpload(request: PhotoRequest, target: WriteTarget): UploadPlan {
  const checked = check(request)
  const { source } = checked
  return {
    mode: target.mode,
    shop: target.shop,
    brand: checked.brand,
    action: source.kind === 'file' ? 'upload-file' : 'copy-address',
    filename: source.kind === 'file' ? source.filename : null,
    mimeType: source.kind === 'file' ? source.mimeType : null,
    bytes: source.kind === 'file' ? source.bytes.length : null,
    address: source.kind === 'address' ? source.url : null,
    alt: checked.alt,
    credit: checked.credit,
    sourceUrl: checked.sourceUrl,
  }
}

export async function uploadPhoto(request: PhotoRequest, target: WriteTarget, deps: UploadDeps): Promise<UploadResult> {
  if (!target.apply) throw new PhotoRefused('This is a dry run: nothing is uploaded without --apply.')
  if (target.token === null) throw new PhotoRefused('There is no write token for this run, so nothing can be uploaded.')
  const checked = check(request)

  const client = createFilesClient({ shop: target.shop, token: target.token, fetch: deps.fetch, sleep: deps.sleep })
  let originalSource: string
  if (checked.source.kind === 'file') {
    const { filename, mimeType, bytes } = checked.source
    const staged = await client.stagedUpload({ filename, mimeType, fileSize: bytes.length })
    await client.putToTarget(staged, { filename, mimeType, bytes })
    originalSource = staged.resourceUrl
  } else {
    originalSource = checked.source.url
  }

  const created = await client.createImage({ originalSource, alt: checked.alt })
  const ready = await client.waitForImage(created.id, { attempts: deps.pollAttempts, delayMs: deps.pollDelayMs })

  // Whatever Shopify says is judged again by our own rule before it is trusted as a photo link.
  const problem = imageLinkProblem(ready.url, 200, 'image/jpeg', deps.shopPrefix)
  if (problem) {
    throw new ShopifyFilesError(`Shopify reported a photo link that cannot be used (it must be an https address on cdn.shopify.com): ${problem}`)
  }

  const saved: SavedImage = { url: ready.url, alt: checked.alt, credit: checked.credit, sourceUrl: checked.sourceUrl }
  if (deps.saveImage) {
    try {
      await deps.saveImage(saved)
    } catch (error) {
      const why = redactSecrets(error instanceof Error ? error.message : 'unknown error', [target.token]).slice(0, 200)
      throw new Error(`The picture is in Shopify Files but was not saved in the photos table. Its link is ${saved.url} (${why}).`)
    }
  }
  return { ...saved, fileId: created.id }
}
