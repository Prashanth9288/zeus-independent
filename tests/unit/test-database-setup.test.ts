import { createHash, createHmac } from 'node:crypto'
import { expect, it } from 'vitest'

import { scramVerifier } from '../../scripts/test-database-setup'

// The worked example in RFC 7677, section 3: user "user", password "pencil".
const salt = 'W22ZaJ0SNY7soEsUEjb6gQ=='
const nonce = 'rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0'
const exchange = `n=user,r=rOprNGfwEbeRWgbNEkqO,r=${nonce},s=${salt},i=4096,c=biws,r=${nonce}`
const hmac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest()

it('turns a password into the SCRAM verifier PostgreSQL stores', () => {
  const verifier = scramVerifier('pencil', Buffer.from(salt, 'base64'))
  const [head, saltPart, keys] = verifier.split('$')
  expect([head, saltPart]).toEqual(['SCRAM-SHA-256', `4096:${salt}`])
  const [storedKey, serverKey] = keys.split(':').map((part) => Buffer.from(part, 'base64'))
  // The server signs the exchange with its key; the RFC gives that signature.
  expect(hmac(serverKey, exchange).toString('base64')).toBe('6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=')
  // The client's proof, which the RFC also gives, must match the stored key.
  const proof = Buffer.from('dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=', 'base64')
  const signature = hmac(storedKey, exchange)
  const clientKey = Buffer.from(proof.map((byte, i) => byte ^ signature[i]))
  expect(createHash('sha256').update(clientKey).digest()).toEqual(storedKey)
})
it('does not contain the password, and is salted afresh each time', () => {
  const first = scramVerifier('a-test-password-1')
  expect(first).not.toContain('a-test-password-1')
  expect(scramVerifier('a-test-password-1')).not.toBe(first)
})
it('refuses a password the server would rewrite before hashing it', () => {
  expect(() => scramVerifier('pässword-with-an-umlaut')).toThrow(/plain/)
})
