import type { CollectionConfig } from 'payload'

import { Images } from './Images'

// Person A's list of tables (guide section 4.4). Person B's src/collections/index.ts (B-1.3) imports this list once
// and joins it with B's own, so payload.config.ts never changes again and neither person edits the other's list.
// A new table of A's is added here, and only here.
export const collectionsA: CollectionConfig[] = [Images]
