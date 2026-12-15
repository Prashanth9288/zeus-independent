import type { CollectionConfig } from 'payload'

import { collectionsA } from './registry-a'
import { collectionsB } from './registry-b'

// B-1.3: every collection, registered once in payload.config.ts. Nobody edits the collections array there again:
// Person A adds to registry-a.ts (Images, ...), Person B to registry-b.ts.
export const collections: CollectionConfig[] = [...collectionsB, ...collectionsA]
