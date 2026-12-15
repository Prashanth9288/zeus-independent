import type { AdminViewConfig } from 'payload'

// Person B's custom admin screens (B-2.12 code lookup, B-2.5 two-factor, B-5.3 market-note queue, B-5.4 stale data),
// keyed by name. Empty until those packages add theirs. admin-screens.ts joins it with Person A's list.
export const adminScreensB: Record<string, AdminViewConfig> = {}
