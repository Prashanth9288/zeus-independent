import type { AdminViewConfig } from 'payload'

// Person B's custom admin screens, keyed by name; admin-screens.ts joins it with Person A's list. Each component is
// named by its path and calls requireScreen( (src/access/require-screen.ts), because Payload does not send a
// signed-out visitor away from a custom screen. B-2.12 adds the code lookup; B-2.5 (two-factor), B-5.3 (market-note
// queue) and B-5.4 (stale data) add theirs here. meta.title is the screen's name in the browser's tab and in the menu
// (src/components/admin/AdminMenu.tsx); a new screen needs its line there too.
export const adminScreensB: Record<string, AdminViewConfig> = {
  // B-2.12 (PRD LEAD-2): /admin/lead-lookup, owner and sales only ('lead:lookup').
  leadLookup: { Component: '/components/admin/LeadLookup#LeadLookup', path: '/lead-lookup', meta: { title: 'Code lookup' } },
  // B-2.5 (decision D4): /admin/two-factor (set up or switch off; the owner's reset) and /admin/sign-in (the sign-in
  // page with a code field, for when the owner switches two-factor on: Payload's login page has no code field).
  twoFactor: { Component: '/components/admin/TwoFactor#TwoFactor', path: '/two-factor', meta: { title: 'Two-factor login' } },
  twoFactorSignIn: { Component: '/components/admin/TwoFactor#TwoFactorSignIn', path: '/sign-in', meta: { title: 'Sign in' } },
  // B-5.4 (PRD ADM-8): /admin/stale-data, the stale-data report. Staff who may read the catalogue ('catalogue:read').
  staleData: { Component: '/components/admin/StaleReport#StaleReport', path: '/stale-data', meta: { title: 'Stale data' } },
  // B-5.3 (PRD ADM-5): /admin/market-queue, the market-note queue. Staff who may read the catalogue ('catalogue:read');
  // the link to correct a note only for those who may change it ('catalogue:write').
  marketQueue: { Component: '/components/admin/MarketQueue#MarketQueue', path: '/market-queue', meta: { title: 'Market-note queue' } },
  // B-3.5 (P3-03, rule R9): /admin/photo-rights, the photo-rights report. Staff who may read the catalogue
  // ('catalogue:read'). It only reads; a photo's state is changed on the photo itself.
  photoRights: { Component: '/components/admin/PhotoRights#PhotoRights', path: '/photo-rights', meta: { title: 'Photo rights' } },
}
