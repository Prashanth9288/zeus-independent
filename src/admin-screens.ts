import type { AdminViewConfig } from 'payload'

import { adminScreensA } from './admin-screens-a'
import { adminScreensB } from './admin-screens-b'

// B-1.3: every custom admin screen, read once by payload.config.ts. Person A adds to admin-screens-a.ts, Person B to
// admin-screens-b.ts; a name used by both is refused here, so neither list can hide the other's screen.
const clash = Object.keys(adminScreensA).filter((name) => Object.hasOwn(adminScreensB, name))
if (clash.length > 0) throw new Error(`admin screen names used by both lists: ${clash.join(', ')}`)

export const adminScreens: Record<string, AdminViewConfig> = { ...adminScreensA, ...adminScreensB }
