import type { Config } from 'payload'
import { expect, it } from 'vitest'

import { LinkChecks } from '@/collections/LinkChecks'
import { auditAfterChange, auditAfterDelete, auditPlugin } from '@/hooks/audit'

// B-5.4 review: link-checks is written only by the daily job (nobody may write it through the API), and every run
// changes every row's lastChecked. Audited, it would add one audit row per address per day and bury the change
// history the owner reads. A table opts out only with custom.audit === false; every other table is still audited.
it('the audit plugin leaves link-checks out, and still hooks a table that does not opt out', async () => {
  const out = await auditPlugin({ collections: [LinkChecks, { slug: 'watches', fields: [] }] } as unknown as Config)
  const checks = out.collections!.find((c) => c.slug === 'link-checks')!
  expect(checks.hooks?.afterChange ?? []).not.toContain(auditAfterChange)
  expect(checks.hooks?.afterDelete ?? []).not.toContain(auditAfterDelete)
  expect(out.collections!.find((c) => c.slug === 'watches')!.hooks?.afterChange).toEqual([auditAfterChange])
})

it('only an explicit false opts out: a missing or other value is still audited', async () => {
  const out = await auditPlugin({
    collections: [{ slug: 'a', fields: [], custom: {} }, { slug: 'b', fields: [], custom: { audit: 'no' } }],
  } as unknown as Config)
  for (const c of out.collections!) expect(c.hooks?.afterChange).toEqual([auditAfterChange])
})
