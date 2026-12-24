import { canTakeDownPhotos, takeDownPhoto, type Caller, type PhotosPayload } from './take-down'

// A-1.8: what the take-down endpoint does with a request, kept apart from route.ts so it can be tested without a
// database or a running server. route.ts only supplies Payload's own sign-in check and the Payload object.
//
// Order matters (guide section 8.2): the caller is judged first, from the request headers, before the body is read.
// 401 means nobody is signed in, 403 means someone is but may not take photos down.

export type TakeDownDeps = {
  /** Payload's own sign-in check for these headers (login cookie and the CSRF rules included). Null: nobody. */
  authenticate: (headers: Headers) => Promise<Caller | null>
  payload: PhotosPayload
}

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

// Photo numbers are whole numbers from 1 up. Text is accepted too (the admin form may hold the number as text), but
// only plain digits: no sign, no spaces, no leading zero, and never more than a number can hold exactly.
function readPhotoId(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null
  if (typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value)) {
    const number = Number(value)
    return Number.isSafeInteger(number) ? number : null
  }
  return null
}

const isJson = (contentType: string | null): boolean =>
  (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json'

export async function handleTakeDown(request: Request, deps: TakeDownDeps): Promise<Response> {
  const user = await deps.authenticate(request.headers)
  if (!user) return answer(401, { error: 'Sign in to take a photo down.' })
  if (!canTakeDownPhotos(user.role)) return answer(403, { error: 'Only an owner or an editor can take a photo down.' })

  // A form post from another site cannot send a JSON content type without a permission check by the browser.
  if (!isJson(request.headers.get('content-type'))) return answer(415, { error: 'Send the request as JSON.' })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return answer(400, { error: 'The request body is not valid JSON.' })
  }
  const photoId = readPhotoId(typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { photoId?: unknown }).photoId : undefined)
  if (photoId === null) return answer(400, { error: 'photoId must be a whole number from 1 up.' })

  try {
    const result = await takeDownPhoto(deps.payload, photoId, user)
    if (result.ok) return answer(200, { ok: true, status: result.status })
    if (result.reason === 'forbidden') return answer(403, { error: 'Only an owner or an editor can take a photo down.' })
    return answer(404, { error: 'There is no photo with that number.' })
  } catch (error) {
    // The reason can hold a database address or a password; it stays out of the reply and out of the log.
    console.error('photo take-down failed:', error instanceof Error ? error.name : 'unknown error')
    return answer(500, { error: 'The photo could not be taken down. Try again, and tell the owner if it keeps failing.' })
  }
}
