import type { Plugin } from 'payload'

// B-1.3 follow-up: the menu of the custom admin screens (src/components/admin/AdminMenu.tsx), after Payload's own links
// in the sidebar. A plugin, because payload.config.ts is frozen.
export const adminMenuPlugin: Plugin = (config) => ({
  ...config,
  admin: {
    ...config.admin,
    components: {
      ...config.admin?.components,
      afterNavLinks: [...(config.admin?.components?.afterNavLinks ?? []), '/components/admin/AdminMenu#AdminMenu'],
    },
  },
})
