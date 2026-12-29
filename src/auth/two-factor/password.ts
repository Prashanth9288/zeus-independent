import { pbkdf2, timingSafeEqual } from 'node:crypto'

// B-1.16 pre-gate finding 5: the two-factor check runs before Payload checks the password (service.ts says why), so
// it checks the password itself first; until the password is right it says nothing about two-factor. Payload does
// not export its own check (payload/dist/auth/strategies/local/authenticate.js), so this is the same check, for the
// hash formats Payload 3.95 writes (generatePasswordSaltHash.js): "pbkdf2-sha256-100k-v1:" (100,000 rounds) and
// "pbkdf2-sha256-v1:" (600,000 rounds), 32-byte keys, and the older unprefixed 25,000 rounds with 512-byte keys. A
// format this does not know reads as "no match": the login then gets Payload's own answer, and the second guard
// (twoFactorBeforeLogin) still refuses a sign-in that skipped the code, so an unknown format fails closed.

const FORMATS: ReadonlyArray<{ prefix: string; iterations: number; keyLength: number }> = [
  { prefix: 'pbkdf2-sha256-100k-v1:', iterations: 100_000, keyLength: 32 },
  { prefix: 'pbkdf2-sha256-v1:', iterations: 600_000, keyLength: 32 },
]
const LEGACY = { iterations: 25_000, keyLength: 512 }
const HEX = /^[0-9a-f]+$/i

const derive = (password: string, salt: string, iterations: number, keyLength: number) =>
  new Promise<Buffer>((resolve, reject) =>
    pbkdf2(password, salt, iterations, keyLength, 'sha256', (error, key) => (error ? reject(error) : resolve(key))),
  )

/** Whether `password` is the account's password, from the stored hash and salt; anything unreadable is "no". */
export async function passwordMatches(account: { hash?: unknown; salt?: unknown }, password: unknown): Promise<boolean> {
  const { hash, salt } = account
  if (typeof hash !== 'string' || typeof salt !== 'string' || typeof password !== 'string' || password === '') return false
  const format = FORMATS.find((f) => hash.startsWith(f.prefix))
  const stored = format ? hash.slice(format.prefix.length) : hash
  const { iterations, keyLength } = format ?? LEGACY
  if (!HEX.test(stored) || stored.length !== keyLength * 2) return false
  try {
    const key = await derive(password, salt, iterations, keyLength)
    return timingSafeEqual(key, Buffer.from(stored, 'hex'))
  } catch {
    return false
  }
}
