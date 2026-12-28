// B-3.2 (P3-02, AP-25): the review pack for the owner's lawyer and accountant (ops/legal/review-pack.md) must show
// counsel exactly what the site says and keeps. This test holds the pack to the code: every sentence of the one wording
// file (src/features/legal/wording.ts) and of the consent boxes is quoted word for word beside its name, every
// photo-permission state is listed with whether it shows, and the retention limits, the backup keep rule and the
// unconfirmed-alert period are the ones the code uses. When the code changes, this test fails until the pack is brought
// up to date, so counsel never reviews an old text. The pack leaves the team, so it must hold no personal data.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { Images } from '@/collections/Images'
import { type PhotoPermission, isPhotoVisible } from '@/domain/rules/image-rights'
import * as wording from '@/features/legal/wording'
import { CONSENT_TEXT, CONSENT_WORDING_VERSION } from '@/features/quote-form/consent'
import { RETENTION_HARD_MAX, RETENTION_MAX_DAYS, RETENTION_MIN_DAYS } from '@/server/leads/retention'
import { RETENTION as BACKUP_KEEP } from '../../scripts/backup-production'

const file = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url))
const pack = readFileSync(file('ops/legal/review-pack.md'), 'utf8')
// Markdown may wrap a long line; a quote is compared with its spaces and line breaks made single spaces.
const flat = pack.replace(/\s+/g, ' ')
const one = (text: string) => text.replace(/\s+/g, ' ')
const quoted = (sentence: string) => flat.includes(`"${one(sentence)}"`)

describe('B-3.2 the legal and tax review pack', () => {
  it('quotes every sentence of src/features/legal/wording.ts word for word, each right beside its name', () => {
    const entries = Object.entries(wording)
    expect(entries.length).toBeGreaterThan(0)
    for (const [name, value] of entries) {
      expect(pack, `${name} is not named in the pack`).toContain(`\`${name}\``)
      if (typeof value === 'string') {
        expect(flat, `${name} is not quoted word for word beside its name`).toContain(`\`${name}\`: "${one(value)}"`)
      } else {
        // A list holds sentences, or (B-6.3's FAQ) question-and-answer pairs: every question and every answer is
        // quoted word for word. Any other shape fails, so a new kind of value is never skipped.
        expect(Array.isArray(value), `${name} is neither a sentence nor a list`).toBe(true)
        for (const item of value as readonly unknown[]) {
          const sentences =
            typeof item === 'string'
              ? [item]
              : typeof item === 'object' && item !== null && 'question' in item && 'answer' in item
                ? [item.question, item.answer]
                : []
          const shape = `${name}: an item that is neither a sentence nor a question and answer`
          expect(sentences.length, shape).toBeGreaterThan(0)
          for (const sentence of sentences) {
            expect(typeof sentence, `${name}: ${String(sentence)}`).toBe('string')
            expect(quoted(sentence as string), `${name}: ${String(sentence)}`).toBe(true)
          }
        }
      }
    }
  })

  it('lists in its wording table exactly the names wording.ts exports: none missing, none left over', () => {
    const listed = [...pack.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map((m) => m[1]).sort()
    expect(listed).toEqual(Object.keys(wording).sort())
  })

  // The two promises the owner approved (AP-17) go into wording.ts with B-2.8. The pack holds whichever pull request
  // merges first: it quotes each sentence the code has, and never says the list is empty.
  it('quotes every footer promise in the code word for word, and never claims the list is empty', () => {
    for (const sentence of wording.TRUST_PROMISES) expect(quoted(sentence), sentence).toBe(true)
    expect(flat).not.toMatch(/`TRUST_PROMISES` is empty/)
  })

  it('quotes the quote form consent box word for word, with the version every stored lead records', () => {
    expect(quoted(CONSENT_TEXT)).toBe(true)
    expect(pack).toContain(`\`${CONSENT_WORDING_VERSION}\``)
  })

  // The save-and-alert files arrive with pull request #93. From the day they are on the branch, they are checked too.
  const alertConsent = 'src/features/save-alerts/consent.ts'
  it.runIf(existsSync(file(alertConsent)))('quotes the save-and-alert consent box and its periods as the code has them', async () => {
    const consent = (await import(/* @vite-ignore */ file(alertConsent))) as Record<string, string>
    expect(quoted(consent.ALERT_CONSENT_TEXT)).toBe(true)
    expect(pack).toContain(`\`${consent.ALERT_CONSENT_WORDING_VERSION}\``)
    const retention = (await import(/* @vite-ignore */ file('src/server/alerts/retention.ts'))) as { UNCONFIRMED_DAYS: number }
    expect(flat).toContain(`an unconfirmed request after ${retention.UNCONFIRMED_DAYS} days`)
  })

  it('lists every photo-permission state the photo table uses, each shown or never shown as rule R9 decides', () => {
    const field = Images.fields.find((f) => 'name' in f && f.name === 'permission') as { options: { value: string }[] }
    const rows = [...pack.matchAll(/^\| `([a-z_]+)` \| (shown|never shown) \|/gm)].map((m) => [m[1], m[2]] as const)
    expect(rows.map(([state]) => state).sort()).toEqual(field.options.map((o) => o.value).sort())
    for (const [state, shown] of rows) {
      const visible = isPhotoVisible({ permission: state as PhotoPermission, credit: 'Brand archive', sourceUrl: 'https://example.com/photo' })
      expect(shown, state).toBe(visible ? 'shown' : 'never shown')
    }
  })

  it('states the retention limits the deletion jobs accept', () => {
    expect(flat).toContain(`from ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS} days`)
    expect(flat).toContain(`deletes at most ${RETENTION_HARD_MAX} records, whatever the settings say`)
  })

  it('names what is kept with no deletion job: the audit log, and deleted records inside the backups for their keep rule', () => {
    expect(pack).toMatch(/^\| Audit log \| Kept with no end date/m)
    expect(pack).toMatch(/^\| Backups \|/m)
    expect(flat).toContain(`the newest copy of each of the last ${BACKUP_KEEP.daily} days, ${BACKUP_KEEP.weekly} weeks and ${BACKUP_KEEP.monthly} months`)
  })

  it('asks questions and gives no answers: every question is numbered for the lawyer (L) or the accountant (T) and asks', () => {
    const rows = (letter: string) => [...pack.matchAll(new RegExp(`^\\| ${letter}(\\d+) \\| ([^|]+) \\|`, 'gm'))]
    const lawyer = rows('L')
    const accountant = rows('T')
    expect(lawyer.length).toBeGreaterThanOrEqual(10)
    expect(accountant.length).toBeGreaterThanOrEqual(4)
    for (const list of [lawyer, accountant]) {
      // Numbered 1, 2, 3 ... with no gap and no repeat, so an answer can name its question.
      expect(list.map((m) => Number(m[1]))).toEqual(list.map((_, i) => i + 1))
      for (const m of list) expect(m[2], `question ${m[1]} does not ask`).toContain('?')
    }
    expect(pack).toContain('This pack asks questions. It gives no legal or tax advice')
  })

  it('holds no personal data, address or setting value: it leaves the team', () => {
    expect(pack).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i) // an email address
    expect(pack).not.toMatch(/\+\d[\d ()-]{7,}/) // a phone number
    expect(pack).not.toMatch(/postgres(ql)?:\/\//i)
    expect(pack).not.toMatch(/[\w-]+\.(onrender\.com|myshopify\.com|vercel\.app)/i)
    expect(pack).not.toMatch(/\b[A-Z][A-Z0-9_]{2,}=\S/) // a setting with its value
  })
})
