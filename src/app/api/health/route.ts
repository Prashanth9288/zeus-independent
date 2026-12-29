import { healthResponse } from './health'

// B-2.9: GET /api/health, the host's uptime and Node version check (what it answers is in ./health.ts). Worked out
// on every request, never at build time, so it reports the Node the server runs on, not the one that built it. Only
// GET is exported: Next.js answers HEAD (from GET) and OPTIONS itself, and 405 for every other method.
export const dynamic = 'force-dynamic'

export function GET(): Response {
  return healthResponse()
}
