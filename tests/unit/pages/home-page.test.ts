import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = () => readFileSync('src/app/(frontend)/page.tsx', 'utf8')
const layout = () => readFileSync('src/app/(frontend)/layout.tsx', 'utf8')

// A-2.3: the checks of Task 7's starter page, kept word for word for the real home page. What the page shows is tested in
// hub.test.tsx.
describe('the public home page', () => {
  it('the home page shows no file path from this computer and nothing from the admin', () => {
    expect(page()).not.toMatch(/vscode:\/\/|file:\/\/|import\.meta\.url|payload|user\.email/i)
  })
  it('loads nothing from another site and links nowhere', () => {
    expect(page()).not.toMatch(/https?:\/\//i)
    expect(page()).not.toMatch(/next\/image|<a[\s>]|href=/)
  })
  it('does not open the database or look at who is signed in', () => {
    expect(page()).not.toMatch(/getPayload|payload\.config|headers\(|\.auth\(/)
  })
  it('the tab title and description no longer describe the starter template', () => {
    expect(layout()).not.toMatch(/Payload|blank template/i)
    expect(layout()).toMatch(/title:\s*'Zeus Independent'/)
  })
  it('keeps pages indexable: the plan says never noindex, and the shared layout would pass it to every page', () => {
    expect(layout()).not.toMatch(/robots|noindex|index:\s*false/i)
    expect(page()).not.toMatch(/robots|noindex|index:\s*false/i)
  })
})
