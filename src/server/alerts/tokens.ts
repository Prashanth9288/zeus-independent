import { createHash, createHmac, randomBytes } from 'node:crypto'

// B-6.6: the link in every alert email (confirm, unsubscribe). Each contact keeps a random value (tokenNonce); the
// link's token is made from it with the server's secret (PAYLOAD_SECRET), so the same working link can be put in every
// later email, and a copy of the table alone cannot make one. The table keeps only the token's hash to find the
// contact. Changing PAYLOAD_SECRET makes every link already sent stop working.

export const newAlertNonce = (): string => randomBytes(32).toString('base64url')

/** The link token: 43 characters of base64url. */
export const alertToken = (secret: string, nonce: string): string =>
  createHmac('sha256', secret).update(`zi-alert:${nonce}`).digest('base64url')

export const hashAlertToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export const isAlertToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

/** The two links, on the public address (readPublicBase(): the store's /apps/zi in production). */
export const alertLinks = (base: string, token: string): { confirm: string; unsubscribe: string } => ({
  confirm: `${base}/api/save-alert/confirm?token=${token}`,
  unsubscribe: `${base}/api/save-alert/unsubscribe?token=${token}`,
})
