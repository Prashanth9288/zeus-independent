import { describe, expect, it } from 'vitest'

import { MIN_PASSWORD_LENGTH, passwordProblem } from '@/access/password-policy'

describe('password policy (PRD security: strong passwords)', () => {
  it('asks for at least 12 characters', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12)
  })
  it.each(['a', 'abc12345', 'abcdefghijk', 'a'.repeat(11)])('refuses %s and names the number', (password) => {
    expect(passwordProblem(password)).toMatch(/12/)
  })
  it.each(['a'.repeat(12), 'long-enough-password-1', 'correct horse battery staple'])('accepts %s', (password) => {
    expect(passwordProblem(password)).toBeUndefined()
  })
  it('counts characters, not code units, so a few emoji do not pass as a long password', () => {
    expect(passwordProblem('😀'.repeat(6))).toMatch(/12/)
    expect(passwordProblem('😀'.repeat(12))).toBeUndefined()
  })
  it.each([undefined, null, ''])('leaves a missing password to Payload, which requires one: %s', (password) => {
    expect(passwordProblem(password)).toBeUndefined()
  })
  it.each([123456789012345, ['a'.repeat(20)], { length: 20 }, true])('refuses a password that is not text: %s', (password) => {
    expect(passwordProblem(password)).toMatch(/12/)
  })
  it.each([' '.repeat(12), ' '.repeat(40), '\t'.repeat(12), ' \n '.repeat(6), ' '.repeat(12)])(
    'refuses a password that is only blank space, because payload would never let it sign in: %j',
    (password) => {
      expect(passwordProblem(password)).toMatch(/blank/i)
      expect(passwordProblem(password)).not.toMatch(/12/)
    },
  )
  it('names the length first when a blank password is also too short', () => {
    expect(passwordProblem(' '.repeat(11))).toMatch(/12/)
  })
  it('accepts a long password that has spaces in it, or starts or ends with one', () => {
    expect(passwordProblem('  two leading spaces ok')).toBeUndefined()
    expect(passwordProblem('trailing space here   ')).toBeUndefined()
  })
  it('never repeats the password it refused', () => {
    expect(passwordProblem('s3cr3t-pw')).not.toContain('s3cr3t')
  })
})
