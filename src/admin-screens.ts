import type { AdminViewConfig } from 'payload'

import { adminScreensA } from './admin-screens-a'
import { adminScreensB } from './admin-screens-b'

// B-1.3: every custom admin screen, read once by payload.config.ts. Person A adds to admin-screens-a.ts, Person B to
// admin-screens-b.ts; a name used by both is refused here, so neither list can hide the other's screen.
// Person A's list is an array of { name, path, component } (team/contracts/pages-and-photos.md, A-1.3); Person B's is
// already keyed as Payload wants it. Person A's entries become keyed views here.
const screensA: Record<string, AdminViewConfig> = {}
for (const screen of adminScreensA) {
  if (Object.hasOwn(screensA, screen.name)) throw new Error(`admin screen name used twice in Person A's list: ${screen.name}`)
  screensA[screen.name] = { Component: screen.component, path: screen.path }
}

const clash = Object.keys(screensA).filter((name) => Object.hasOwn(adminScreensB, name))
if (clash.length > 0) throw new Error(`admin screen names used by both lists: ${clash.join(', ')}`)

export const adminScreens: Record<string, AdminViewConfig> = { ...screensA, ...adminScreensB }
