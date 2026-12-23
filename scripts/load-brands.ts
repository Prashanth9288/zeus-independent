/**
 * A-1.12 (guide slice 13.1): loads brands.jsonl into the brands table.
 *
 *   pnpm tsx scripts/load-brands.ts --file <path to brands.jsonl>            (dry run: says what it would do, writes nothing)
 *   pnpm tsx scripts/load-brands.ts --file <path to brands.jsonl> --apply    (writes)
 *
 * New brands arrive as drafts with no badge. A brand that is already there is only given its missing Shopify handle,
 * visibility and source; where the access rules do not allow that, it is listed for the owner. On the real database only
 * Person B runs this, in the B-1.12 session with the owner beside them
 * (AP-6, AP-12): first without --apply, then with it.
 */

import { readFile } from 'node:fs/promises'

import { findImporterAccount, loadBrands, parseBrandsFile, type LoadReport, type ParsedBrands } from '../src/server/migration/load-brands'

export type Options = { file: string; apply: boolean }

export function parseLoadOptions(args: readonly string[]): Options {
  const options: Options = { file: '', apply: false }
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (seen.has(arg)) throw new Error(`refused: ${arg} may be given only once`)
    seen.add(arg)
    if (arg === '--file') {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error('refused: --file needs the path of brands.jsonl after it')
      options.file = value
    } else if (arg === '--apply') {
      options.apply = true
    } else {
      throw new Error(`refused: unknown argument ${JSON.stringify(arg)} (only --file and --apply)`)
    }
  }
  if (!options.file) throw new Error('refused: give the file with --file')
  return options
}

/** What the person at the screen reads before saying OK to --apply. */
export function reportLines(report: LoadReport, parsed: ParsedBrands): string[] {
  const { applied } = report
  const lines = [applied ? 'Applied.' : 'Dry run: nothing was written. Add --apply to write.']
  lines.push(`Brands ${applied ? 'created' : 'to create'}: ${report.create.length} (facts: ${report.facts})`)
  for (const handle of report.create) lines.push(`  ${handle}`)
  lines.push(`Brands ${applied ? 'whose empty fields were filled' : 'whose empty fields would be filled'}: ${report.fill.length}`)
  for (const entry of report.fill) lines.push(`  ${entry.handle}: ${entry.fields.join(', ')}`)
  const section = (title: string, entries: string[]) => {
    lines.push(`${title}: ${entries.length}`)
    for (const entry of entries) lines.push(`  ${entry}`)
  }
  section(applied ? 'Brands skipped' : 'Brands to skip', report.skip.map((e) => `${e.handle}: ${e.reason}`))
  section('Brands left for the owner', report.forOwner.map((e) => `${e.handle}: ${e.reason}`))
  section('Brands that failed', report.failed.map((e) => `${e.handle}: ${e.reason}`))
  section('Lines rejected', parsed.rejected.map((e) => `line ${e.line}: ${e.reason}`))
  section('Facts left out', parsed.droppedFacts.map((e) => `line ${e.line} (${e.handle}): ${e.reason}`))
  return lines
}

async function main(): Promise<number> {
  const options = parseLoadOptions(process.argv.slice(2))
  const parsed = parseBrandsFile(await readFile(options.file, 'utf8'))
  await import('dotenv/config')
  const { getPayload } = await import('payload')
  const { default: config } = await import('../src/payload.config')
  const payload = await getPayload({ config })
  const user = await findImporterAccount(payload)
  const report = await loadBrands(payload, parsed.brands, { user, apply: options.apply })
  console.log(reportLines(report, parsed).join('\n'))
  return report.failed.length > 0 || parsed.rejected.length > 0 ? 1 : 0
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/load-brands.ts')
if (runDirectly) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    },
  )
}
