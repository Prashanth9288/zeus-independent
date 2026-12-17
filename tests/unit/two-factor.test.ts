import { describe, expect, it } from 'vitest'

import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  TOTP_STEP_SECONDS,
  totpCode,
  verifyTotp,
} from '@/auth/two-factor/totp'
import { consumeRecoveryCode, generateRecoveryCodes, hashRecoveryCode, RECOVERY_CODE_COUNT } from '@/auth/two-factor/recovery'
import { isTwoFactorOn, readLoginCode } from '@/auth/two-factor/switch'

// B-2.5 (decision D4, PRD ADM-7): the pure parts of two-factor login. The database and login parts are in
// tests/integration/two-factor.int.test.ts.

// RFC 6238 appendix B: the SHA-1 test key is the ASCII text "12345678901234567890".
const RFC_KEY = base32Encode(Buffer.from('12345678901234567890', 'ascii'))
const at = (seconds: number) => seconds * 1000

describe('base32 (RFC 4648)', () => {
  it('encodes the RFC 6238 test key', () => {
    expect(RFC_KEY).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  })

  it('reads its own output back, ignoring case, spaces and padding', () => {
    expect(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq==').toString('ascii')).toBe('12345678901234567890')
  })

  it('refuses a character that is not base32', () => {
    expect(() => base32Decode('GEZD1')).toThrow(/base32/i)
  })
})

describe('totpCode (RFC 6238, SHA-1, 6 digits, 30 seconds)', () => {
  // The last six digits of the RFC's eight-digit SHA-1 vectors.
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('at %i seconds the code is %s', (seconds, code) => {
    expect(totpCode(RFC_KEY, at(seconds))).toBe(code)
  })

  it('a step is 30 seconds', () => {
    expect(TOTP_STEP_SECONDS).toBe(30)
  })
})

describe('verifyTotp', () => {
  const now = at(1234567890)
  const step = Math.floor(1234567890 / 30)

  it('accepts the current code and returns its step', () => {
    expect(verifyTotp(RFC_KEY, '005924', now)).toBe(step)
  })

  it('accepts the code of one step before or after (clock drift), never two', () => {
    expect(verifyTotp(RFC_KEY, totpCode(RFC_KEY, now - 30_000), now)).toBe(step - 1)
    expect(verifyTotp(RFC_KEY, totpCode(RFC_KEY, now + 30_000), now)).toBe(step + 1)
    expect(verifyTotp(RFC_KEY, totpCode(RFC_KEY, now - 60_000), now)).toBeNull()
  })

  it('refuses a code already used: its step must be after the last one used', () => {
    expect(verifyTotp(RFC_KEY, '005924', now, step)).toBeNull()
    expect(verifyTotp(RFC_KEY, '005924', now, step - 1)).toBe(step)
  })

  it.each(['', '00592', '0059244', 'abcdef', ' 005924', '005 924', undefined, null, 5924])('refuses %j', (code) => {
    expect(verifyTotp(RFC_KEY, code as unknown as string, now)).toBeNull()
  })

  it('refuses every code when the secret is not valid base32', () => {
    expect(verifyTotp('not base32!', '005924', now)).toBeNull()
  })
})

describe('generateTotpSecret and otpauthUri', () => {
  it('makes a 160-bit secret, different each time', () => {
    const a = generateTotpSecret()
    expect(base32Decode(a)).toHaveLength(20)
    expect(generateTotpSecret()).not.toBe(a)
  })

  it('builds the address an authenticator app reads, with the account and issuer escaped', () => {
    expect(otpauthUri(RFC_KEY, 'a+b@example.test')).toBe(
      `otpauth://totp/Zeus%20Independent:a%2Bb%40example.test?secret=${RFC_KEY}&issuer=Zeus%20Independent&algorithm=SHA1&digits=6&period=30`,
    )
  })
})

describe('recovery codes', () => {
  const pepper = 'test-pepper-that-is-long-enough-000000'

  it('makes ten different codes of the form xxxx-xxxx-xxxx', () => {
    const codes = generateRecoveryCodes()
    expect(RECOVERY_CODE_COUNT).toBe(10)
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    for (const code of codes) expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/)
  })

  it('stores a hash, never the code, and reads the code without dashes, spaces or capitals', () => {
    const hash = hashRecoveryCode('abcd-efgh-ijkl', pepper)
    expect(hash).not.toContain('abcd')
    expect(hashRecoveryCode(' ABCD EFGH-IJKL ', pepper)).toBe(hash)
    expect(hashRecoveryCode('abcd-efgh-ijkl', 'another-pepper-that-is-long-0000000')).not.toBe(hash)
  })

  it('a code works once: it is removed from the list', () => {
    const codes = generateRecoveryCodes()
    const hashes = codes.map((c) => hashRecoveryCode(c, pepper))
    const left = consumeRecoveryCode(hashes, codes[3], pepper)
    expect(left).toHaveLength(9)
    expect(left).not.toContain(hashes[3])
    expect(consumeRecoveryCode(left!, codes[3], pepper)).toBeNull()
  })

  it.each(['', 'wxyz-wxyz-wxyz', undefined])('an unknown code (%j) is refused', (code) => {
    const hashes = generateRecoveryCodes().map((c) => hashRecoveryCode(c, pepper))
    expect(consumeRecoveryCode(hashes, code as unknown as string, pepper)).toBeNull()
  })

  it('a list that is not a list of strings counts as empty', () => {
    expect(consumeRecoveryCode(null as unknown as string[], 'abcd-efgh-ijkl', pepper)).toBeNull()
  })
})

describe('the switch and the login code', () => {
  it('is on only when ZI_TWO_FACTOR is exactly "on"', () => {
    expect(isTwoFactorOn({ ZI_TWO_FACTOR: 'on' })).toBe(true)
    for (const value of [undefined, '', 'off', 'ON', 'true', '1']) expect(isTwoFactorOn({ ZI_TWO_FACTOR: value })).toBe(false)
  })

  it('reads the code or the recovery code from the login request, as text only', () => {
    expect(readLoginCode({ twoFactorCode: ' 005924 ' })).toEqual({ code: '005924' })
    expect(readLoginCode({ recoveryCode: 'abcd-efgh-ijkl' })).toEqual({ recoveryCode: 'abcd-efgh-ijkl' })
    expect(readLoginCode({ twoFactorCode: 5924 })).toEqual({})
    expect(readLoginCode(undefined)).toEqual({})
  })
})
