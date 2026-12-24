import { fileURLToPath } from 'node:url'

import { ESLint } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

// Runs the project's real eslint.config.mjs on code strings, so these tests pin the
// layer rules exactly as `pnpm lint` applies them. No file is written to disk.
const root = fileURLToPath(new URL('../..', import.meta.url))
const eslint = new ESLint({ cwd: root })

const DOMAIN_RULE = 'no-restricted-imports'
const DYNAMIC_RULE = 'no-restricted-syntax'
const FEATURE_RULE = 'zi-boundaries/feature-index-only'

async function problems(filePath: string, code: string, ruleId: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.filter((m) => m.ruleId === ruleId)
}

// The first run loads the Next.js and TypeScript configs: about 50 s on its own, more while the jsdom test files
// run beside it in `pnpm test:unit` (B-2.1, 15 Dec 2026: 60 s timed out twice). The warm-up asserts nothing.
beforeAll(async () => {
  await eslint.lintText('export {}\n', { filePath: 'src/domain/warm-up.ts' })
}, 180_000)

describe('src/domain stays free of Payload, Next.js and React', () => {
  it.each([
    "import { getPayload } from 'payload'",
    "import type { CollectionConfig } from 'payload'",
    "import { APIError } from 'payload/shared'",
    "import { withPayload } from '@payloadcms/next/withPayload'",
    "import { NextResponse } from 'next/server'",
    "import next from 'next'",
    "import { useState } from 'react'",
    "export { cache } from 'react'",
  ])('refuses %s', async (line) => {
    const found = await problems('src/domain/rules/bad.ts', `${line}\n`, DOMAIN_RULE)
    expect(found).toHaveLength(1)
    expect(found[0].severity).toBe(2)
    expect(found[0].message).toContain('src/domain must not import Payload, Next.js or React')
  })

  // Found by the independent check, 13 Dec 2026: the Payload config alias and import() got through.
  it.each(["import config from '@payload-config'", "export { default } from '@payload-config'"])(
    'refuses the Payload config alias: %s',
    async (line) => {
      const found = await problems('src/domain/rules/bad.ts', `${line}\n`, DOMAIN_RULE)
      expect(found).toHaveLength(1)
      expect(found[0].severity).toBe(2)
      expect(found[0].message).toContain('src/domain must not import Payload, Next.js or React')
    },
  )

  it.each([
    "const m = import('payload')",
    "const m = import('payload/shared')",
    "const m = import('@payloadcms/db-postgres')",
    "const m = import('next')",
    "const m = import('next/server')",
    "const m = import('react')",
    "const m = import('react-dom')",
    "const m = import('react-dom/client')",
    "const m = import('@payload-config')",
    'const m = import(`payload`)',
    'const m = import(`@payload-config`)',
  ])('refuses a dynamic import: %s', async (line) => {
    const found = await problems('src/domain/rules/bad.ts', `export {}\n${line}\n`, DYNAMIC_RULE)
    expect(found).toHaveLength(1)
    expect(found[0].severity).toBe(2)
    expect(found[0].message).toContain('src/domain must not import Payload, Next.js or React')
  })

  it.each(["const m = import('./web-link')", "const m = import('./next')", "const m = import('payload-helper')"])(
    'allows a dynamic import of a plain module: %s',
    async (line) => {
      expect(await problems('src/domain/rules/ok.ts', `export {}\n${line}\n`, DYNAMIC_RULE)).toEqual([])
    },
  )

  it('leaves code outside src/domain free to import Payload later', async () => {
    const code = "export {}\nconst m = import('payload')\nconst c = import('@payload-config')\n"
    expect(await problems('src/collections/Example.ts', code, DYNAMIC_RULE)).toEqual([])
  })

  it('allows plain imports inside the domain', async () => {
    const code = "import { isHttpsUrl } from './web-link'\nimport policy from './brand-policy.json'\n"
    expect(await problems('src/domain/rules/ok.ts', code, DOMAIN_RULE)).toEqual([])
  })

  it('leaves code outside src/domain free to use Payload', async () => {
    const code = "import { getPayload } from 'payload'\n"
    expect(await problems('src/collections/Example.ts', code, DOMAIN_RULE)).toEqual([])
  })
})

describe('outside a src/features/<name>/ folder only its index may be imported', () => {
  const page = 'src/app/(frontend)/page.tsx'

  it.each([
    "import { Card } from '@/features/hub/Card'",
    "import { Card } from '@/features/hub/parts/Card'",
    "import { Card } from '../../features/hub/Card'",
    "import { Card } from 'src/features/hub/Card'",
    "export { Card } from '@/features/hub/Card'",
    "export * from '@/features/hub/Card'",
    "const m = import('@/features/hub/Card')",
  ])('refuses a deep import from another folder: %s', async (line) => {
    const found = await problems(page, `${line}\n`, FEATURE_RULE)
    expect(found).toHaveLength(1)
    expect(found[0].severity).toBe(2)
    expect(found[0].message).toContain("import 'src/features/hub' (its index.ts)")
  })

  it.each([
    "import { Hub } from '@/features/hub'",
    "import { Hub } from '@/features/hub/index'",
    "import { Hub } from '@/features/hub/index.ts'",
    "import { Hub } from '../../features/hub'",
  ])('allows the index: %s', async (line) => {
    expect(await problems(page, `${line}\n`, FEATURE_RULE)).toEqual([])
  })

  it('lets a feature import its own files', async () => {
    const code = [
      "import { Card } from './parts/Card'",
      "import { Row } from '../Row'",
      "import { Pill } from '@/features/hub/parts/Pill'",
    ].join('\n')
    expect(await problems('src/features/hub/parts/List.tsx', code, FEATURE_RULE)).toEqual([])
  })

  it('stops one feature reaching into another', async () => {
    const found = await problems(
      'src/features/hub/Hub.tsx',
      "import { Card } from '../brand-gallery/Card'\nimport { Gallery } from '../brand-gallery'\n",
      FEATURE_RULE,
    )
    expect(found).toHaveLength(1)
    expect(found[0].line).toBe(1)
    expect(found[0].message).toContain("import 'src/features/brand-gallery' (its index.ts)")
  })

  it('ignores packages and non-feature paths', async () => {
    const code = "import { cn } from '@/lib/cn'\nimport React from 'react'\nimport x from 'features/hub/Card'\n"
    expect(await problems(page, code, FEATURE_RULE)).toEqual([])
  })
})
