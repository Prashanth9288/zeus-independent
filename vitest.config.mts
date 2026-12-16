import { fileURLToPath } from 'node:url'

import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    projects: [
      {
        extends: true,
        // Unit tests run without a database, so the page-data functions are their B-1.4 sample stand-ins here
        // (B-2.3). Only the exact import `@/server/queries` is swapped; its submodules (cache-tags, shape, read) are not.
        resolve: {
          alias: [
            { find: /^@\/server\/queries$/, replacement: fileURLToPath(new URL('./src/server/queries/stand-ins.ts', import.meta.url)) },
          ],
        },
        test: { name: 'unit', environment: 'node', include: ['tests/unit/**/*.test.{ts,tsx}'] },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.int.test.ts'],
          setupFiles: ['./tests/integration/setup.ts'],
          // One file at a time: each one erases and rebuilds the same test database.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
