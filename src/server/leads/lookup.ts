import type { Payload, TypedUser } from 'payload'

import { can } from '@/access/roles'
import { isValidHandle } from '@/domain/rules/handle'

// B-2.12 (PRD LEAD-2): the code lookup for sales. A sales user types the code from a WhatsApp message and sees the
// watch, its photos and the enquiry clicks stored with that exact code (B-2.2). The codes are the ones
// src/domain/whatsapp/links.ts writes: ZI-{handle}, ZI-SELL-{handle}, ZI-SELL and ZI-PHOTO-{handle}.

export type LeadCodeKind = 'enquiry' | 'sell' | 'sell-general' | 'photo'
export type ParsedLeadCode = { kind: LeadCodeKind; handle?: string }

export type LookupPhoto = { url: string; alt: string }
export type LookupWatch = {
  id: number | string
  handle: string
  title: string
  reference: string | null
  status: string | null
  brand: { id: number | string; name: string } | null
}
// Only what the screen shows. A lead's name, contact, consent and assignee are personal data and never leave here.
export type LookupClick = {
  id: number | string
  createdAt: string
  type: string
  page: string | null
  country: string | null
  currency: string | null
  utmSource: string | null
}
export type LeadLookupResult = {
  code: string
  kind: LeadCodeKind
  watch: LookupWatch | null
  photos: LookupPhoto[]
  clicks: LookupClick[]
  // More clicks exist than were returned (newest MAX_CLICKS shown).
  truncated: boolean
}

export const MAX_CLICKS = 50
// Far longer than any real code; a longer input is refused before any parsing.
const MAX_CODE_LENGTH = 120

/**
 * Reads a typed code. The "ZI-" prefix may be in any case and surrounding spaces are ignored; the markers SELL and
 * PHOTO are upper case exactly as links.ts writes them (in lower case they would be part of a handle, which is
 * always lower case). Returns null for anything that is not one of the four code forms.
 */
export function parseLeadCode(code: string): ParsedLeadCode | null {
  if (typeof code !== 'string') return null
  const text = code.trim()
  if (text.length > MAX_CODE_LENGTH || !/^zi-/i.test(text)) return null
  const rest = text.slice(3)
  if (rest === 'SELL') return { kind: 'sell-general' }
  const [kind, handle]: [LeadCodeKind, string] = rest.startsWith('SELL-')
    ? ['sell', rest.slice(5)]
    : rest.startsWith('PHOTO-')
      ? ['photo', rest.slice(6)]
      : ['enquiry', rest]
  return isValidHandle(handle) ? { kind, handle } : null
}

/** The code exactly as links.ts writes it, which is what B-2.2 stores with a click. */
export function leadCodeOf(parsed: ParsedLeadCode): string {
  switch (parsed.kind) {
    case 'sell-general':
      return 'ZI-SELL'
    case 'sell':
      return `ZI-SELL-${parsed.handle}`
    case 'photo':
      return `ZI-PHOTO-${parsed.handle}`
    default:
      return `ZI-${parsed.handle}`
  }
}

type LookupPayload = Pick<Payload, 'find'>

/**
 * A watch's photos for the lookup screen. There is no images table on this branch yet: Person A's A-1.7 adds it.
 * Until then this returns no photos; A-1.7 (or a [for A] request) fills it in, showing only permitted photos.
 */
export async function listWatchPhotos(_payload: LookupPayload, _watchId: number | string): Promise<LookupPhoto[]> {
  return []
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

function toWatch(doc: Record<string, unknown>): LookupWatch {
  const brand = doc.brand
  return {
    id: doc.id as number | string,
    handle: String(doc.handle),
    title: String(doc.title ?? ''),
    reference: text(doc.reference),
    status: text(doc.status),
    brand:
      brand && typeof brand === 'object'
        ? { id: (brand as { id: number | string }).id, name: String((brand as { name?: unknown }).name ?? '') }
        : null,
  }
}

function toClick(doc: Record<string, unknown>): LookupClick {
  return {
    id: doc.id as number | string,
    createdAt: String(doc.createdAt ?? ''),
    type: String(doc.type ?? ''),
    page: text(doc.page),
    country: text(doc.country),
    currency: text(doc.currency),
    utmSource: text(doc.utmSource),
  }
}

/**
 * Finds the watch for a code (by handle, with its brand's name) and the clicks stored with that exact code, newest
 * first, at most 50. Reads as `user` with the access rules on (overrideAccess: false), so pass the signed-in caller.
 * ZI-SELL has no watch: only the general sell clicks. Returns null for a malformed code (nothing is read).
 */
export async function lookupLead(
  payload: LookupPayload,
  code: string,
  options: { user: TypedUser | null; limit?: number },
): Promise<LeadLookupResult | null> {
  const parsed = parseLeadCode(code)
  if (!parsed) return null
  const exact = leadCodeOf(parsed)
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? MAX_CLICKS) || MAX_CLICKS, 1), MAX_CLICKS)
  const asCaller = { user: options.user ?? undefined, overrideAccess: false } as const

  const watchFind = parsed.handle
    ? payload.find({
        collection: 'watches',
        where: { handle: { equals: parsed.handle } },
        depth: 1,
        limit: 1,
        select: { handle: true, title: true, reference: true, status: true, brand: true },
        populate: { brands: { name: true } },
        ...asCaller,
      })
    : null
  const leadFind = payload.find({
    collection: 'leads',
    where: { code: { equals: exact } },
    sort: '-createdAt',
    depth: 0,
    limit,
    select: { type: true, page: true, country: true, currency: true, utmSource: true, createdAt: true },
    ...asCaller,
  })
  const [watches, leads] = await Promise.all([watchFind, leadFind])

  const watchDoc = watches?.docs[0] as Record<string, unknown> | undefined
  const watch = watchDoc ? toWatch(watchDoc) : null
  return {
    code: exact,
    kind: parsed.kind,
    watch,
    photos: watch ? await listWatchPhotos(payload, watch.id) : [],
    clicks: leads.docs.map((doc) => toClick(doc as unknown as Record<string, unknown>)),
    truncated: Boolean(leads.hasNextPage),
  }
}

const json = (status: number, body: unknown): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/**
 * GET /api/lead-lookup?code=... (the route file only calls this). The caller is checked before the code is read:
 * signed out 401; signed in without 'lead:lookup' (editor, the importer) 403; a malformed code 400; no watch and no
 * clicks 404; otherwise 200 with the lookup. Nothing is cached.
 */
export async function leadLookupResponse(payload: Pick<Payload, 'auth' | 'find'>, request: Request): Promise<Response> {
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return json(401, { error: 'Sign in to look up a code.' })
  if (!can(user.role, 'lead:lookup'))
    return json(403, { error: 'You do not have access to the code lookup.' })

  const code = new URL(request.url).searchParams.get('code') ?? ''
  const result = await lookupLead(payload, code, { user })
  if (!result) return json(400, { error: 'That is not a ZI- code (for example ZI-fpj-cb, ZI-SELL-fpj-cb or ZI-SELL).' })
  if (!result.watch && result.clicks.length === 0) return json(404, { error: `No watch or click found for ${result.code}.` })
  return json(200, result)
}
