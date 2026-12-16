import type { Plugin } from 'payload'

// B-1.3: the Payload plugins, read once by payload.config.ts. B-1.7 (audit log) and B-2.3 (cache purge) only add to
// this list; nobody edits the plugins array in payload.config.ts again.
export const plugins: Plugin[] = []
