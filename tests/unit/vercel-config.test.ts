// B-2.9: vercel.json, the hosting settings kept in the repository. Functions run in Singapore (sin1), next to the
// database; only a phase branch builds a deployment (never main, an a/ or b/ branch or any other); and the file holds
// no environment values, which the owner enters in Vercel's own settings.
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const text = readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')
const config = JSON.parse(text) as Record<string, unknown>

describe('vercel.json', () => {
  it('names the schema and runs every function in Singapore only', () => {
    expect(config.$schema).toBe('https://openapi.vercel.sh/vercel.json')
    expect(config.regions).toEqual(['sin1'])
  })

  // Vercel builds a branch when any rule that matches it is true, so everything is off and only phase branches are on.
  it('builds only the phase branches: never main, a personal branch or any other branch', () => {
    expect(config.git).toEqual({ deploymentEnabled: { '**': false, 'phase-*': true, 'phase-*/**': true } })
  })

  it('holds no environment values, build overrides or schedules', () => {
    for (const key of ['env', 'build', 'crons', 'buildCommand', 'installCommand', 'functions', 'routes', 'rewrites']) {
      expect(config, key).not.toHaveProperty(key)
    }
    expect(Object.keys(config).sort()).toEqual(['$schema', 'git', 'regions'])
  })
})
