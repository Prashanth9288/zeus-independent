/**
 * A-6.7 (PRD PUB-9, AP-7): which brands have complete evidence for the "Under retail" badge. It reads and prints; it
 * writes nothing. The owner switches a badge on brand by brand in the admin, through the owner-only fields.
 *
 *   pnpm tsx scripts/under-retail-evidence.ts
 *
 * A database on another computer is refused unless the owner is present and types the switch of AP-6. Exit code 1 when a
 * badge is on, or a percentage ticked, without complete evidence.
 */
import { pathToFileURL } from 'node:url'

import { badgeProblems, percentClaimProblems, type PercentClaim, type RetailerEvidence } from '../src/domain/rules/under-retail'
import { canBeUnderRetail, isUnderRetailWordingPending } from '../src/domain/rules/brand-policy'
import { OWNER_PRESENT_SWITCH, sourceDatabaseProblems } from '../src/lib/source-database'

export type EvidenceBrand = {
  handle: string
  country?: string | null
  underRetail?: boolean | null
  underRetailEvidence?: RetailerEvidence | null
}
export type EvidenceClaim = {
  watch: string
  reference: string | null
  brandHandle: string
  brandCountry?: string | null
  claim: PercentClaim
}
type Named = { handle: string; problems: string[] }

export type EvidenceReport = {
  /** Complete evidence, badge still off: the owner may switch it on. */
  ready: string[]
  on: string[]
  wronglyOn: Named[]
  /** Some evidence is filled in, not all of it. */
  notReady: Named[]
  never: string[]
  wordingPending: string[]
  withoutEvidence: number
  badClaims: { watch: string; problems: string[] }[]
}

export function evidenceReport(brands: EvidenceBrand[], claims: EvidenceClaim[], now: Date): EvidenceReport {
  const report: EvidenceReport = { ready: [], on: [], wronglyOn: [], notReady: [], never: [], wordingPending: [], withoutEvidence: 0, badClaims: [] }
  const proven = new Map<string, boolean>()
  for (const brand of [...brands].sort((a, b) => a.handle.localeCompare(b.handle))) {
    const { handle, underRetailEvidence: evidence } = brand
    const problems = badgeProblems(handle, evidence, now, { country: brand.country ?? null })
    proven.set(handle, brand.underRetail === true && problems.length === 0)
    if (brand.underRetail === true) {
      if (problems.length) report.wronglyOn.push({ handle, problems })
      else report.on.push(handle)
    } else if (!canBeUnderRetail(handle)) report.never.push(handle)
    else if (isUnderRetailWordingPending(handle, brand.country)) report.wordingPending.push(handle)
    else if (problems.length === 0) report.ready.push(handle)
    else if (evidence?.retailerName || evidence?.url || evidence?.checkedOn || evidence?.verified) report.notReady.push({ handle, problems })
    else report.withoutEvidence += 1
  }
  for (const claim of claims) {
    // Only a ticked percentage is ever shown, so only a ticked one can be wrong on a page.
    if (claim.claim?.verified !== true) continue
    const problems = percentClaimProblems(
      {
        brandHandle: claim.brandHandle,
        brandCountry: claim.brandCountry ?? null,
        brandUnderRetail: proven.get(claim.brandHandle) === true,
        watchReference: claim.reference,
        claim: claim.claim,
      },
      now,
    )
    if (problems.length) report.badClaims.push({ watch: claim.watch, problems })
  }
  return report
}

export function formatReport(report: EvidenceReport): string[] {
  const lines: string[] = []
  const names = (title: string, entries: string[]) => {
    lines.push(`${title}: ${entries.length}`, ...entries.map((entry) => `  ${entry}`))
  }
  const why = (entries: Named[]) => entries.map((e) => `${e.handle}: ${e.problems.join('; ')}`)
  names('SWITCHED ON WITHOUT COMPLETE EVIDENCE', why(report.wronglyOn))
  names('PERCENTAGES TICKED WITHOUT COMPLETE EVIDENCE', report.badClaims.map((c) => `${c.watch}: ${c.problems.join('; ')}`))
  names('May be switched on by the owner', report.ready)
  names('On, with complete evidence', report.on)
  names('Evidence started, not complete', why(report.notReady))
  names('Waiting for the owner to word it (AP-7)', report.wordingPending)
  names('Never allowed', report.never)
  lines.push(`Brands with no evidence yet: ${report.withoutEvidence}`)
  return lines
}

type Found = { docs: unknown[] }
export type EvidenceDeps = {
  getPayload: () => Promise<{ find: (query: Record<string, unknown>) => Promise<Found> }>
  log: (line: string) => void
  now?: () => Date
}

export async function underRetailEvidenceCommand(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  deps: EvidenceDeps,
): Promise<number> {
  const unknown = argv.filter((word) => word !== OWNER_PRESENT_SWITCH)
  const problems = unknown.length ? [`unknown argument: ${unknown[0]}`] : sourceDatabaseProblems(env.DATABASE_URL, argv)
  if (problems.length) {
    deps.log(`Refused: ${problems.join('; ')}`)
    return 1
  }
  try {
    const payload = await deps.getPayload()
    const all = { depth: 1, pagination: false, overrideAccess: true }
    const brands = (await payload.find({ collection: 'brands', ...all })).docs as EvidenceBrand[]
    const watches = (await payload.find({ collection: 'watches', where: { 'percentClaim.verified': { equals: true } }, ...all })).docs as {
      handle: string
      reference?: string | null
      brand?: { handle?: string; country?: string | null } | number | null
      percentClaim?: PercentClaim
    }[]
    const claims = watches.map((watch): EvidenceClaim => {
      const brand = typeof watch.brand === 'object' && watch.brand !== null ? watch.brand : {}
      return {
        watch: watch.handle,
        reference: watch.reference ?? null,
        brandHandle: brand.handle ?? '',
        brandCountry: brand.country ?? null,
        claim: watch.percentClaim ?? {},
      }
    })
    const report = evidenceReport(brands, claims, (deps.now ?? (() => new Date()))())
    deps.log(formatReport(report).join('\n'))
    return report.wronglyOn.length || report.badClaims.length ? 1 : 0
  } catch (error) {
    // The database's own message can hold its address, so only the kind of error is shown.
    deps.log(`Stopped: ${error instanceof Error ? error.name : 'unknown error'}`)
    return 1
  }
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (runDirectly) {
  void (async () => {
    await import('dotenv/config')
    const code = await underRetailEvidenceCommand(process.argv.slice(2), process.env, {
      getPayload: async () => {
        const [{ getPayload }, { default: config }] = await Promise.all([import('payload'), import('../src/payload.config')])
        return getPayload({ config }) as never
      },
      log: (line) => console.log(line),
    })
    process.exit(code)
  })()
}
