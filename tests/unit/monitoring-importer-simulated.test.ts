import { describe, expect, it } from 'vitest'

import { createImporterChecks } from '@/server/importer-alerts'
import type { Alert } from '@/server/monitoring/checks'
import { runChecks } from '@/server/monitoring/run'

// B-5.7 (guide: "prove with a simulated failed importer run that one alert arrives"): the importer checks of A-5.7,
// fed one made-up failed run of yesterday and nothing else, go through the daily run (runChecks) to the one sender.
// The readers are stand-ins: no database, no throttle file, no email.
const NOW = new Date('2026-12-28T06:00:00Z')
const quiet = { readUsage: async () => [], listBlocked: async () => [], now: () => NOW }

describe('a simulated failed importer run sends exactly one alert (B-5.7)', () => {
  it('one failed run yesterday: one critical alert from importer-runs, nothing else', async () => {
    const checks = createImporterChecks({
      ...quiet,
      listRuns: async () => [
        { id: 7, status: 'failed', brand: 'Made-up Brand', source: 'made-up site', startedAt: '2026-12-27T02:00:00Z', finishedAt: '2026-12-27T02:05:00Z' },
      ],
    })
    const sent: Alert[] = []
    const summary = await runChecks(checks, async (a) => void sent.push(a), () => {})
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ check: 'importer-runs', severity: 'critical' })
    expect(sent[0].title + sent[0].detail).toContain('Made-up Brand')
    expect(summary.alerts).toBe(1)
  })

  it('a quiet day sends nothing', async () => {
    const sent: Alert[] = []
    await runChecks(createImporterChecks({ ...quiet, listRuns: async () => [] }), async (a) => void sent.push(a), () => {})
    expect(sent).toEqual([])
  })
})
