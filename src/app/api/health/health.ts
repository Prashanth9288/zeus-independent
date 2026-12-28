// B-2.9: what GET /api/health answers. Public (the request guard lets it through on staging and in production), so
// the reply says only whether all is well: no version number, no setting, and no database call that a stranger could
// use to load the database. The exact Node version goes only to the host's log, and only when it is wrong.

// The oldest supported Node. The team runs 22.23.5 until the owner answers AP-5, then 22.24.0: change this one line.
// Vercel offers only the major version (22.x) and rolls patches itself, so any later 22.x is accepted too.
export const MIN_NODE = '22.23.5'

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/

function parts(version: string): [number, number, number] | undefined {
  const match = VERSION.exec(version.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
}

/** True for `minimum` itself and any later release with the same major version; false for anything else. */
export function nodeIsSupported(version: string, minimum: string = MIN_NODE): boolean {
  const have = parts(version)
  const need = parts(minimum)
  if (!have || !need || have[0] !== need[0]) return false
  if (have[1] !== need[1]) return have[1] > need[1]
  return have[2] >= need[2]
}

export function healthResponse(version: string = process.versions.node): Response {
  const headers = { 'Cache-Control': 'no-store' }
  if (nodeIsSupported(version)) return Response.json({ status: 'ok', node: 'ok' }, { status: 200, headers })
  console.error(`[health] Node ${version} is not supported: it needs ${MIN_NODE} or a later ${MIN_NODE.split('.')[0]}.x`)
  return Response.json({ status: 'wrong-node', node: 'unsupported' }, { status: 503, headers })
}
