import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CONSENT_WORDING_VERSION, quoteFormSwitchedOn } from '@/features/quote-form'
import { ALERT_CONSENT_WORDING_VERSION, saveAlertsSwitchedOn } from '@/features/save-alerts'
import { isPlaceholderWording, realVisitorsCanReach, resetConsentGuardNotices } from '@/lib/consent-guard'

// B-6.6 and B-6.12 (guide finding 72): the save-and-alert form and the quote form stay closed for real visitors while
// their consent wording is still the marked placeholder that counsel never approved (AP-25, AP-40). "Real visitors"
// means the production build without the staging password; this computer, the tests and the password-protected
// staging site can still switch the forms on, so the forms can be looked at and shown to counsel.
// Made-up settings only.
const production = { NODE_ENV: 'production' }
const staging = { NODE_ENV: 'production', ZI_PAGE_GUARD: 'password' }
const APPROVED = 'counsel-2027-03'

describe('who counts as a real visitor', () => {
  it.each([
    [{ NODE_ENV: 'production' }, true],
    [{ NODE_ENV: 'production', ZI_PAGE_GUARD: '' }, true],
    [{ NODE_ENV: 'production', ZI_PAGE_GUARD: 'off' }, true], // "off" never applies in production (src/server/security/page-guard.ts)
    [{ NODE_ENV: 'production', ZI_PAGE_GUARD: 'signature' }, true],
    [{ NODE_ENV: 'production', ZI_PAGE_GUARD: 'password' }, false],
    [{ NODE_ENV: 'production', ZI_PAGE_GUARD: ' password ' }, false],
    [{ NODE_ENV: 'development' }, false],
    [{ NODE_ENV: 'test' }, false],
    [{}, false],
  ])('%j gives %s', (env, expected) => {
    expect(realVisitorsCanReach(env)).toBe(expected)
  })
})

describe('what counts as placeholder wording', () => {
  it.each(['placeholder-v0', 'Placeholder-v2', '  placeholder-v1 ', 'PLACEHOLDER', ''])('%j is a placeholder', (version) => {
    expect(isPlaceholderWording(version)).toBe(true)
  })
  it.each([APPROVED, 'v1', 'approved-placeholder-free', 'counsel-placeholder-checked-2027'])('%j is approved wording', (version) => {
    expect(isPlaceholderWording(version)).toBe(false)
  })
})

describe('the two wordings in the code are placeholders today', () => {
  it('so the guard is what keeps the forms closed for real visitors until counsel sends the text', () => {
    expect(isPlaceholderWording(ALERT_CONSENT_WORDING_VERSION)).toBe(true)
    expect(isPlaceholderWording(CONSENT_WORDING_VERSION)).toBe(true)
  })
})

describe.each([
  { name: 'save-and-alert', setting: 'ZI_SAVE_ALERTS', on: (env: Record<string, string>, v?: string) => saveAlertsSwitchedOn(env, v) },
  { name: 'the quote form', setting: 'ZI_QUOTE_FORM', on: (env: Record<string, string>, v?: string) => quoteFormSwitchedOn(env, v) },
])('$name', ({ setting, on }) => {
  let logged: string[]
  beforeEach(() => {
    resetConsentGuardNotices()
    logged = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stays closed for real visitors while the wording is a placeholder, and says why once', () => {
    const env = { ...production, [setting]: 'on' }
    expect(on(env, 'placeholder-v0')).toBe(false)
    expect(on(env, 'placeholder-v0')).toBe(false)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(setting)
    expect(logged[0]).toMatch(/placeholder/i)
    expect(logged[0]).toMatch(/AP-25/)
  })

  it('opens for real visitors once the wording is an approved version', () => {
    expect(on({ ...production, [setting]: 'on' }, APPROVED)).toBe(true)
    expect(logged).toEqual([])
  })

  it('can still be switched on, with the placeholder, on the staging site, so counsel can see it', () => {
    expect(on({ ...staging, [setting]: 'on' }, 'placeholder-v0')).toBe(true)
  })

  it('can still be switched on, with the placeholder, in development and in the tests', () => {
    expect(on({ NODE_ENV: 'development', [setting]: 'on' }, 'placeholder-v0')).toBe(true)
    expect(on({ NODE_ENV: 'test', [setting]: 'on' }, 'placeholder-v0')).toBe(true)
    expect(on({ [setting]: 'on' }, 'placeholder-v0')).toBe(true)
  })

  it('stays off, quietly, when the owner has not switched it on, whatever the wording', () => {
    for (const value of [undefined, '', 'off', 'yes', 'ON']) {
      const env: Record<string, string> = { ...production }
      if (value !== undefined) env[setting] = value
      expect(on(env, APPROVED)).toBe(false)
      expect(on(env, 'placeholder-v0')).toBe(false)
    }
    expect(logged).toEqual([])
  })

  it('reads the wording of the code when none is given', () => {
    expect(on({ ...production, [setting]: 'on' })).toBe(false)
    expect(on({ NODE_ENV: 'test', [setting]: 'on' })).toBe(true)
  })
})

describe('the routes use the guard', () => {
  beforeEach(() => {
    vi.resetModules()
    resetConsentGuardNotices()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('POST /api/quote-lead answers 404 on the production build while the wording is a placeholder, and opens no database', async () => {
    const opened = vi.fn()
    vi.doMock('@payload-config', () => ({ default: Promise.resolve({}) }))
    vi.doMock('payload', () => ({
      getPayload: async () => {
        opened()
        return {}
      },
    }))
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ZI_QUOTE_FORM', 'on')
    const { POST } = await import('@/app/api/quote-lead/route')
    const request = new Request('https://zi-app.example/api/quote-lead', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://zeuskicks.com', 'x-forwarded-for': '203.0.113.41' },
      body: JSON.stringify({ name: 'Test Visitor', country: 'AE', whatsapp: '+15550100123', email: 'visitor@example.test', consent: true, watch: 'fpj-cb' }),
    })
    expect((await POST(request)).status).toBe(404)
    expect(opened).not.toHaveBeenCalled()
  })

  it('POST /api/save-alert and the confirm link answer 404 on the production build while the wording is a placeholder', async () => {
    vi.doMock('@/server/alerts/live', () => ({
      liveStore: async () => {
        throw new Error('the store must not be opened')
      },
      liveMailer: async () => false,
      liveSecret: () => 'a-made-up-secret-of-enough-length-0123456789',
      liveBase: () => 'https://zi-app.example',
    }))
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ZI_SAVE_ALERTS', 'on')
    const save = await import('@/app/api/save-alert/route')
    const confirm = await import('@/app/api/save-alert/confirm/route')
    const post = new Request('https://zi-app.example/api/save-alert', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://zeuskicks.com', 'x-forwarded-for': '203.0.113.42' },
      body: JSON.stringify({ email: 'visitor@example.test', consent: true, watch: 'fpj-cb' }),
    })
    expect((await save.POST(post)).status).toBe(404)
    const link = new Request(`https://zi-app.example/api/save-alert/confirm?token=${'a'.repeat(43)}`, { method: 'POST' })
    expect((await confirm.POST(link)).status).toBe(404)
  })
})
