import type { Config, Plugin } from 'payload'

import { readEmailSettings, resendAdapter } from '../lib/email'

// B-2.4, go-live item 1 (Task 7 evidence, list B). The accounts table (src/collections/Users.ts) keeps the token out
// of every answer and sets the cookie flags below; this plugin sets the two config-wide parts, so payload.config.ts
// stays frozen:
//   - the cookie is zi-token, not payload-token, which every Payload app on the same host would share;
//   - only that cookie signs a request in: a token in an Authorization header (JWT or Bearer) is ignored. The
//     importer's API key is a separate strategy and keeps working.
// The admin's address (ZI_SERVER_URL) and the two local addresses the cookie is accepted from are already read by
// payload.config.ts (src/lib/env.ts, Task 7).
export const COOKIE_PREFIX = 'zi'

type Env = Record<string, string | undefined>

/** HttpOnly is Payload's own. Secure once the admin has an https address, or in production; always SameSite=Lax. */
export function authCookieSettings(env: Env): { secure: boolean; sameSite: 'Lax' } {
  const https = (env.ZI_SERVER_URL ?? '').startsWith('https://')
  return { secure: https || env.NODE_ENV === 'production', sameSite: 'Lax' }
}

/**
 * The config-wide part: the cookie prefix, the cookie-only token order and (go-live item 3) the email service, which
 * is Resend once RESEND_API_KEY is set (src/lib/email.ts) and otherwise left to Payload's console stand-in.
 */
export function hardenConfig(config: Config, env: Env): Config {
  const email = readEmailSettings(env)
  return {
    ...config,
    cookiePrefix: COOKIE_PREFIX,
    auth: { ...config.auth, jwtOrder: ['cookie'] },
    ...(email ? { email: resendAdapter(email) } : {}),
  }
}

// The environment is read when Payload builds the config, after Next.js (or a script's dotenv) has loaded it.
export const authHardeningPlugin: Plugin = (config: Config): Config => hardenConfig(config, process.env)
