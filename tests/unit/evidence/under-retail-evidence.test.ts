import { describe, expect, it, vi } from 'vitest'

import {
  evidenceReport,
  formatReport,
  underRetailEvidenceCommand,
  type EvidenceBrand,
  type EvidenceClaim,
} from '../../../scripts/under-retail-evidence'

// A-6.7 (PUB-9, AP-7): the read-only check of which brands may show "Under retail". Every brand and retailer is made up.

const NOW = new Date('2026-12-23T12:00:00Z')
const proof = { retailerName: 'Sample Retailer', url: 'https://retailer.example.com/atelier', checkedOn: '2026-12-01T00:00:00.000Z', verified: true }
const brand = (handle: string, over: Partial<EvidenceBrand> = {}): EvidenceBrand => ({
  handle,
  country: 'Switzerland',
  underRetail: false,
  underRetailEvidence: proof,
  ...over,
})

describe('which brands may show the badge', () => {
  it('sorts each brand by its evidence and its switch', () => {
    const report = evidenceReport(
      [
        brand('ready-one'),
        brand('on-and-proven', { underRetail: true }),
        brand('on-without-proof', { underRetail: true, underRetailEvidence: { ...proof, verified: false } }),
        brand('half-done', { underRetailEvidence: { retailerName: 'Sample Retailer' } }),
        brand('nothing-yet', { underRetailEvidence: {} }),
      ],
      [],
      NOW,
    )
    expect(report.ready).toEqual(['ready-one'])
    expect(report.on).toEqual(['on-and-proven'])
    expect(report.wronglyOn).toEqual([{ handle: 'on-without-proof', problems: ['retailer evidence is not verified'] }])
    expect(report.notReady.map((b) => b.handle)).toEqual(['half-done'])
    expect(report.notReady[0].problems).toContain('retailer evidence needs an https link to the retailer page')
    expect(report.withoutEvidence).toBe(1)
  })

  it.each(['patek-philippe', 'audemars-piguet', 'richard-mille', 'rolex'])('never lets %s have it, whatever its evidence', (handle) => {
    const report = evidenceReport([brand(handle)], [], NOW)
    expect(report.ready).toEqual([])
    expect(report.never).toEqual([handle])
    expect(evidenceReport([brand(handle, { underRetail: true })], [], NOW).wronglyOn.map((b) => b.handle)).toEqual([handle])
  })

  it('holds back Indian brands and those sold in India outside Ethos until the owner words them', () => {
    const report = evidenceReport([brand('chopard'), brand('made-in-india', { country: 'India' })], [], NOW)
    expect(report.ready).toEqual([])
    expect(report.wordingPending).toEqual(['chopard', 'made-in-india'])
  })
})

describe('percentage claims', () => {
  const claim: EvidenceClaim = {
    watch: 'sample-watch',
    reference: 'SA-1',
    brandHandle: 'on-and-proven',
    claim: {
      percent: 10, reference: 'SA-1', mrp: 1000, comparedPrice: 900, currency: 'INR', verified: true, checkedOn: '2026-12-01',
      mrpUrl: 'https://brand.example.com/sa-1', comparedUrl: 'https://retailer.example.com/sa-1',
    },
  }
  const proven = [brand('on-and-proven', { underRetail: true })]

  it('passes a ticked claim for the exact reference and names a ticked one that does not hold', () => {
    expect(evidenceReport(proven, [claim], NOW).badClaims).toEqual([])
    const wrong = { ...claim, claim: { ...claim.claim, reference: 'SA-2' } }
    expect(evidenceReport(proven, [wrong], NOW).badClaims).toEqual([
      { watch: 'sample-watch', problems: ['the price evidence is for another reference'] },
    ])
  })

  it('looks only at claims someone ticked: an unticked one is shown nowhere', () => {
    const draft = { ...claim, claim: { ...claim.claim, verified: false, mrp: null } }
    expect(evidenceReport(proven, [draft], NOW).badClaims).toEqual([])
  })
})

describe('the command', () => {
  const env = { DATABASE_URL: 'postgres://made-up:made-up@localhost:5432/zi_made_up' }
  const store = (brands: unknown[], watches: unknown[] = []) => {
    const find = vi.fn(async ({ collection }: { collection: string }) => ({ docs: collection === 'brands' ? brands : watches }))
    const write = vi.fn(() => {
      throw new Error('this script writes nothing')
    })
    return { find, create: write, update: write, delete: write, updateGlobal: write }
  }
  const run = async (payload: ReturnType<typeof store>, argv: string[] = [], variables: Record<string, string> = env) => {
    const said: string[] = []
    const getPayload = vi.fn(async () => payload as never)
    const code = await underRetailEvidenceCommand(argv, variables, { getPayload, log: (line) => said.push(line), now: () => NOW })
    return { code, said: said.join('\n'), getPayload }
  }

  it('reads, prints and writes nothing; 0 when every badge that is on is proven', async () => {
    const payload = store([brand('ready-one'), brand('on-and-proven', { underRetail: true })])
    const { code, said } = await run(payload)
    expect(code).toBe(0)
    expect(said).toContain('May be switched on by the owner: 1')
    expect(said).toContain('  ready-one')
    expect(payload.create).not.toHaveBeenCalled()
    expect(payload.update).not.toHaveBeenCalled()
  })

  it('ends with 1 when a badge is on without complete evidence', async () => {
    const { code, said } = await run(store([brand('bad', { underRetail: true, underRetailEvidence: {} })]))
    expect(code).toBe(1)
    expect(said).toContain('SWITCHED ON WITHOUT COMPLETE EVIDENCE: 1')
  })

  it('takes a claim from the watch with its brand handle', async () => {
    const watches = [{ handle: 'w', reference: 'SA-1', brand: { handle: 'on-and-proven', country: null }, percentClaim: { verified: true } }]
    const { code, said } = await run(store([brand('on-and-proven', { underRetail: true })], watches))
    expect(code).toBe(1)
    expect(said).toContain('  w: ')
  })

  it('refuses a database on another computer before opening it', async () => {
    const { code, said, getPayload } = await run(store([]), [], { DATABASE_URL: 'postgres://u:p@db.example.com:5432/zi?sslmode=require' })
    expect(code).toBe(1)
    expect(getPayload).not.toHaveBeenCalled()
    expect(said).not.toContain('db.example.com')
  })

  it('refuses a word it does not know', async () => {
    const { code, getPayload } = await run(store([]), ['--apply'])
    expect(code).toBe(1)
    expect(getPayload).not.toHaveBeenCalled()
  })
})

describe('the report text', () => {
  it('says plainly when there is nothing to switch on', () => {
    expect(formatReport(evidenceReport([], [], NOW)).join('\n')).toContain('May be switched on by the owner: 0')
  })
})
