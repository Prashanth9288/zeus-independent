import type { Plugin } from 'payload'

import { auditPlugin } from '../hooks/audit'
import { adminMenuPlugin } from './admin-menu'
import { authHardeningPlugin } from './auth-hardening'
import { revalidatePlugin } from './revalidate'

// B-1.3: the Payload plugins, read once by payload.config.ts. B-1.7 (audit log) and B-2.3 (cache purge) only add to
// this list; nobody edits the plugins array in payload.config.ts again.
// B-1.7: the audit log on every editable table (PRD ADM-6). B-2.3: purge the page cache after a catalogue save.
// B-2.4: the sign-in cookie and token (go-live item 1). B-1.3 follow-up: the menu of the custom admin screens.
export const plugins: Plugin[] = [auditPlugin, revalidatePlugin, authHardeningPlugin, adminMenuPlugin]
