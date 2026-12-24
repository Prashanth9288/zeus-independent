import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// B-2.5 (decision D4): authenticator-app codes, RFC 6238 (TOTP: SHA-1, 6 digits, 30-second steps, the defaults every
// authenticator app uses) over RFC 4226 (HOTP), with the secret in RFC 4648 base32. Node's crypto only: no library.

export const TOTP_STEP_SECONDS = 30
const DIGITS = 6
// One step either side, for a phone clock that is up to 30 seconds off.
const DRIFT_STEPS = 1
const ISSUER = 'Zeus Independent'
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** Reads base32, ignoring case, spaces and padding; throws on any other character. */
export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of clean) {
    const index = ALPHABET.indexOf(char)
    if (index === -1) throw new Error('the secret is not base32')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** A new secret: 160 random bits (RFC 4226's recommended length), as base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

function hotp(key: Buffer, counter: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', key).update(message).digest()
  const offset = digest[digest.length - 1] & 15
  const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS
  return String(number).padStart(DIGITS, '0')
}

const stepAt = (timeMs: number) => Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS)

/** The code an authenticator app shows at this time. */
export function totpCode(secret: string, timeMs: number): string {
  return hotp(base32Decode(secret), stepAt(timeMs))
}

/**
 * The step of a valid code (current step, or one either side), or null. A code whose step is not after
 * `lastUsedStep` is refused, so a code that was seen once cannot be used again. Wrong-shaped input is null, never
 * an error.
 */
export function verifyTotp(secret: string, code: string, timeMs: number, lastUsedStep?: number | null): number | null {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null
  let key: Buffer
  try {
    key = base32Decode(secret)
  } catch {
    return null
  }
  if (key.length === 0) return null
  const now = stepAt(timeMs)
  const given = Buffer.from(code)
  for (let step = now - DRIFT_STEPS; step <= now + DRIFT_STEPS; step++) {
    if (typeof lastUsedStep === 'number' && step <= lastUsedStep) continue
    if (timingSafeEqual(Buffer.from(hotp(key, step)), given)) return step
  }
  return null
}

/** The otpauth:// address an authenticator app reads (typed in by hand, or shown as a QR code by a later screen). */
export function otpauthUri(secret: string, account: string): string {
  const label = `${encodeURIComponent(ISSUER)}:${encodeURIComponent(account)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=${TOTP_STEP_SECONDS}`
}
