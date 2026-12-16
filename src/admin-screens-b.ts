import type { AdminViewConfig } from 'payload'

// Person B's custom admin screens, keyed by name; admin-screens.ts joins it with Person A's list. Each component is
// named by its path and calls requireScreen( (src/access/require-screen.ts), because Payload does not send a
// signed-out visitor away from a custom screen. B-2.12 adds the code lookup; B-2.5 (two-factor), B-5.3 (market-note
// queue) and B-5.4 (stale data) add theirs here.
export const adminScreensB: Record<string, AdminViewConfig> = {
  // B-2.12 (PRD LEAD-2): /admin/lead-lookup, owner and sales only ('lead:lookup').
  leadLookup: { Component: '/components/admin/LeadLookup#LeadLookup', path: '/lead-lookup' },
}
