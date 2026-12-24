import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import { PRICE_QUOTE_HOLD, missingForActivation } from '@/domain/rules/activation'

// B-1.6, contract C5: the price-quote hold text lives in one exported constant, and its exact words are in the data
// contract, where Person A's loader (A-1.10) compares its own copy.
it('C5: the price-quote hold text is one constant, written word for word in the data contract', () => {
  expect(PRICE_QUOTE_HOLD).toBe('description quotes a price not yet checked')
  const contract = readFileSync('team/contracts/data-model.md', 'utf8')
  expect(contract).toMatch(/C5/)
  expect(contract).toContain(`\`${PRICE_QUOTE_HOLD}\``)
})
it('the hold stops a watch going live', () => {
  const ready = { title: 'One', reference: null, brandHandle: 'halios', sourceUrl: 'https://example.com/w' }
  expect(missingForActivation(ready)).toEqual([])
  expect(missingForActivation({ ...ready, holds: [PRICE_QUOTE_HOLD] })).toEqual([PRICE_QUOTE_HOLD])
})
