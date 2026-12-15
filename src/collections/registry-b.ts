import type { CollectionConfig } from 'payload'

import { Brands } from './Brands'
import { Redirects } from './Redirects'
import { Users } from './Users'
import { WatchCollections } from './WatchCollections'
import { Watches } from './Watches'

// Person B's collections. Person A's list is registry-a.ts; index.ts joins the two. Each person edits only their own.
// Users comes first: the admin signs in with it.
export const collectionsB: CollectionConfig[] = [Users, Brands, WatchCollections, Watches, Redirects]
