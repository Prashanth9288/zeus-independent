import { createHmac, randomBytes } from 'node:crypto'

import { base32Encode } from './totp'

// B-2.5: one-time recovery codes, for a lost phone. Shown once when two-factor is switched on; only their keyed
// hashes are stored (HMAC-SHA-256 with the app's secret as the key), and a code is removed from the list when used.

export const RECOVERY_CODE_COUNT = 10

/** Ten new codes of the form xxxx-xxxx-xxxx (lower-case base32: 60 random bits each). */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>()
  while (codes.size < count) {
    const text = base32Encode(randomBytes(8)).slice(0, 12).toLowerCase()
    codes.add(`${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8, 12)}`)
  }
  return [...codes]
}

const normalise = (code: string) => code.toLowerCase().replace(/[\s-]/g, '')

export function hashRecoveryCode(code: string, pepper: string): string {
  return createHmac('sha256', pepper).update(normalise(code)).digest('hex')
}

/** The list without the given code, or null if the code is not in it (or is not a code). */
export function consumeRecoveryCode(hashes: string[], code: string, pepper: string): string[] | null {
  if (!Array.isArray(hashes) || typeof code !== 'string' || normalise(code) === '') return null
  const hash = hashRecoveryCode(code, pepper)
  const index = hashes.findIndex((h) => h === hash)
  if (index === -1) return null
  return hashes.filter((_, n) => n !== index)
}
