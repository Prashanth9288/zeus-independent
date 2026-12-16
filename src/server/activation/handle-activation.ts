import { canActivateBrands } from '../../domain/rules/activation-batch'
import { activateBrand, previewBrandActivation, type ActingUser, type ActivationPayload } from './activate-brand'

// A-1.13: what the activation endpoint does with a request, kept apart from route.ts so it can be tested without a
// database or a running server. route.ts only supplies Payload's own sign-in check and the Payload object.
// The request and the reply are written down in team/contracts/pages-and-photos.md (C8).
//
// Order matters (guide section 8.2): the caller is judged first, from the headers, before the body is read.
// 401: nobody is signed in. 403: someone is, but only the owner may preview or activate a brand.

export type ActivationDeps = {
  /** Payload's own sign-in check for these headers (login cookie and the CSRF rules included). Null: nobody. */
  authenticate: (headers: Headers) => Promise<ActingUser | null>
  payload: ActivationPayload
}

const answer = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

const NOT_OWNER = 'Only the owner can activate a brand.'

// Brand numbers are whole numbers from 1 up: a number, or the same in plain digits (no sign, no spaces, no leading zero).
function readBrandId(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null
  if (typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value)) {
    const number = Number(value)
    return Number.isSafeInteger(number) ? number : null
  }
  return null
}

const isJson = (contentType: string | null): boolean =>
  (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json'

export async function handleActivation(request: Request, deps: ActivationDeps): Promise<Response> {
  const user = await deps.authenticate(request.headers)
  if (!user) return answer(401, { error: 'Sign in to activate a brand.' })
  if (!canActivateBrands(user.role)) return answer(403, { error: NOT_OWNER })

  // A form post from another site cannot send a JSON content type without a permission check by the browser.
  if (!isJson(request.headers.get('content-type'))) return answer(415, { error: 'Send the request as JSON.' })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return answer(400, { error: 'The request body is not valid JSON.' })
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return answer(400, { error: 'The request body must be an object.' })
  const { brandId: rawBrandId, mode, includeNotLive } = body as { brandId?: unknown; mode?: unknown; includeNotLive?: unknown }

  const brandId = readBrandId(rawBrandId)
  if (brandId === null) return answer(400, { error: 'brandId must be a whole number from 1 up.' })
  if (mode !== 'preview' && mode !== 'confirm') return answer(400, { error: 'mode must be "preview" or "confirm".' })
  if (includeNotLive !== undefined && typeof includeNotLive !== 'boolean') {
    return answer(400, { error: 'includeNotLive must be true or false.' })
  }
  const options = { includeNotLive: includeNotLive === true }

  try {
    const result =
      mode === 'preview'
        ? await previewBrandActivation(deps.payload, brandId, user, options)
        : await activateBrand(deps.payload, brandId, user, options)

    if (result.ok && 'plan' in result) {
      return answer(200, {
        ok: true,
        mode: 'preview',
        brand: result.brand,
        counts: result.plan.counts,
        reasons: result.plan.reasons,
      })
    }
    if (result.ok) {
      return answer(200, {
        ok: true,
        mode: 'confirm',
        brandActivated: result.brandActivated,
        activated: result.activated.length,
        refused: result.refused,
        counts: result.counts,
        reasons: result.reasons,
      })
    }
    switch (result.reason) {
      case 'forbidden':
        return answer(403, { error: NOT_OWNER })
      case 'brand_not_found':
        return answer(404, { error: 'There is no brand with that number.' })
      case 'brand_excluded':
        return answer(409, { error: 'This brand is excluded and cannot be activated.' })
      case 'brand_archived':
        return answer(409, { error: 'This brand is archived. Restore it before activating it.' })
      case 'brand_refused':
        return answer(422, { error: result.message })
      case 'incomplete':
        return answer(500, {
          error: `The activation stopped part of the way: ${result.activated.length} watches are active and ${result.remaining} are left. Press Activate again to finish.`,
          brandActivated: result.brandActivated,
          activated: result.activated.length,
          remaining: result.remaining,
        })
    }
  } catch (error) {
    // The reason can hold a database address or a password; it stays out of the reply and out of the log.
    console.error('brand activation failed:', error instanceof Error ? error.name : 'unknown error')
    return answer(500, { error: 'The brand could not be activated. Try again, and tell the owner if it keeps failing.' })
  }
}
