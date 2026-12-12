import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { readServerUrl } from '@/lib/env'

const scripts = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts

// The login cookie is trusted only from the addresses in the allowlist, and those name port 3000. If the dev server
// quietly moved to 3001 because 3000 was busy, pages would load but every save would be treated as signed out.
describe('the dev server and the sign-in allowlist use the same port', () => {
  const ports = [...new Set(readServerUrl({}).csrf.map((origin) => new URL(origin).port))]

  it('the allowlist names exactly one port', () => {
    expect(ports).toEqual(['3000'])
  })
  it.each(['dev', 'devsafe'])('"%s" asks for that port, so a busy port stops it instead of moving it', (name) => {
    expect(scripts[name]).toMatch(new RegExp(`next dev -H 127\\.0\\.0\\.1 -p ${ports[0]}(\\s|$)`))
  })
})

// The VS Code debug launcher (F5) starts Next.js too. Without these settings it would listen on every network address
// and send usage statistics. launch.json allows // comments, so whole comment lines are dropped before parsing.
describe('the VS Code debug launcher uses the same safe settings as "pnpm dev"', () => {
  const launch = JSON.parse(readFileSync('.vscode/launch.json', 'utf8').replace(/^\s*\/\/.*$/gm, '')) as {
    configurations: { name: string; program?: string; args?: string[]; env?: Record<string, string> }[]
  }
  const nextLaunchers = launch.configurations.filter((c) => c.program?.includes('node_modules/next/'))

  it('has at least one launcher that starts Next.js', () => {
    expect(nextLaunchers.length).toBeGreaterThan(0)
  })
  it.each(nextLaunchers.map((c) => [c.name, c] as const))('"%s" runs next dev on 127.0.0.1 and port 3000', (_, c) => {
    expect(c.args).toEqual(['dev', '-H', '127.0.0.1', '-p', '3000'])
    expect(c.args?.[4]).toBe(new URL(readServerUrl({}).csrf[0]).port)
  })
  it.each(nextLaunchers.map((c) => [c.name, c] as const))('"%s" switches usage statistics off', (_, c) => {
    expect(c.env?.NEXT_TELEMETRY_DISABLED).toBe('1')
  })
})
