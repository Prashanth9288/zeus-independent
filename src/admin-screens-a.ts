// Person A's list of custom admin screens (guide section 4.4). Empty for now: Person B's src/admin-screens.ts (B-1.3)
// imports this list and joins it with B's own. A screen is a page of the admin at its own address, drawn by a React
// component registered by file path, as the admin components of contract C8 are.
export type AdminScreenA = {
  /** A short name, used as the key of the screen. */
  name: string
  /** The address inside the admin, starting with a slash. */
  path: `/${string}`
  /** The component's file path and export, as Payload registers it, for example '/components/admin/Foo#Foo'. */
  component: string
}

export const adminScreensA: readonly AdminScreenA[] = []
