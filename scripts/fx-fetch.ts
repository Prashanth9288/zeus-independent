/**
 * A-2.8: fetch today's exchange rates once, by hand, until B-3.3 schedules it.
 *
 *   pnpm tsx scripts/fx-fetch.ts
 *
 * Stores the dated rows in the database named by the settings, and prints what the site would now show. It stops
 * without touching anything while no rate source is approved (AP-21). On the real database only Person B runs it,
 * with the owner present (AP-6). Exit code 1: nothing approved, or a rate came back stale.
 */
async function main(): Promise<void> {
  await import('dotenv/config')
  const { runFxFetch } = await import('../src/server/fx')
  const rates = await runFxFetch()
  for (const { currency, perUsd, date, stale } of rates) console.log(`${currency}  ${perUsd}  ${date}${stale ? '  stale' : ''}`)
  if (rates.some((rate) => rate.stale)) process.exitCode = 1
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'the exchange-rate job failed')
    process.exitCode = 1
  })
  // The database pool keeps the process alive, so it is ended here.
  .finally(() => process.exit())
