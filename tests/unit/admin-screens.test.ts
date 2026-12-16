import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

// Independent check, 15 Dec 2026: Payload's admin does not send a signed-out visitor to the login page on a custom
// screen (a custom view is exempt from that redirect). So every screen in either list (admin-screens-a.ts,
// admin-screens-b.ts) must check the signed-in user itself: its component file calls requireScreen( (B-2.12 adds
// that helper with the first screen), which refuses anyone without the screen's action in src/access/roles.ts.
it('every custom admin screen checks who is signed in', async () => {
  const { adminScreens } = await import('@/admin-screens')
  for (const [name, view] of Object.entries(adminScreens)) {
    const component = (view as { Component?: unknown }).Component
    const path = typeof component === 'string' ? component : (component as { path?: string } | undefined)?.path
    expect(path, `screen ${name} names its component by path`).toMatch(/^\/[\w/.-]+(#\w+)?$/)
    const file = path!.split('#')[0]
    const source = ['.tsx', '.ts'].map((ext) => {
      try {
        return readFileSync(join(process.cwd(), 'src', `${file}${ext}`), 'utf8')
      } catch {
        return ''
      }
    }).join('')
    expect(source, `screen ${name} (${file}) calls requireScreen(`).toMatch(/\brequireScreen\(/)
  }
})
