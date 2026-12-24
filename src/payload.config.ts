import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { adminScreens } from './admin-screens'
import { collections } from './collections'
import { readEnv, readServerUrl } from './lib/env'
import { assertResetAllowed } from './lib/test-database'
import { plugins } from './plugins'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
// Before anything connects: erasing or rebuilding is refused unless the tests have checked the database.
assertResetAllowed(process.env, process.argv)
const env = readEnv()
// Where the admin lives, and so which sites may send the login cookie. Empty means this computer only.
const { serverURL, csrf } = readServerUrl()

export default buildConfig({
  admin: {
    user: 'users',
    importMap: {
      baseDir: path.resolve(dirname),
    },
    // B-1.3: every custom screen comes from admin-screens.ts (Person A's list and Person B's).
    components: { views: adminScreens },
  },
  // B-1.3: every collection comes from collections/index.ts (registry-a.ts and registry-b.ts); nobody edits this
  // array, the plugins array or the screens again. Document locking stays on for every table (never lockDocuments: false).
  collections,
  // A login cookie sent from any other site is ignored (cross-site request forgery).
  csrf,
  editor: lexicalEditor(),
  secret: env.payloadSecret,
  serverURL,
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: {
      connectionString: env.databaseUrl,
      // Without this, a date typed on a database set to Indian time is stored a day early.
      options: '-c timezone=UTC',
    },
    // A misspelled database name must stop the app, not quietly create an empty database.
    disableCreateDatabase: true,
    // Only the integration tests set this. The real database changes through reviewed migrations only.
    push: process.env.ZI_DB_PUSH === 'true',
  }),
  graphQL: { disable: true },
  telemetry: false,
  sharp,
  plugins,
})
