import { defineConfig, devices } from '@playwright/test'

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
import 'dotenv/config'

import { E2E_PORT, e2eServerEnv, portAnswers } from './scripts/e2e-guard'

// B-1.1: the end-to-end tests run against the guarded test database only (scripts/e2e-guard.ts). The checks run once,
// in Playwright's main process before it starts its server: its worker processes load this file again while that
// server is running, and set TEST_WORKER_INDEX.
const mainProcess = process.env.TEST_WORKER_INDEX === undefined
// Throws (and so stops the run) unless the test database settings pass the integration tests' checks.
const serverEnv = e2eServerEnv(process.env)
if (mainProcess && (await portAnswers(E2E_PORT))) {
  throw new Error(
    `pnpm test:e2e did not start: something already answers on port ${E2E_PORT}. Stop the dev server first; the ` +
      'end-to-end run starts its own server against the test database.',
  )
}

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests/e2e',
  // The live test database must pass the same live check as the integration tests before any test runs.
  globalSetup: './scripts/e2e-guard.ts',
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chromium' },
    },
  ],
  webServer: {
    command: 'pnpm dev',
    // Never reuse a server already running: it would be on the development database.
    reuseExistingServer: false,
    url: `http://127.0.0.1:${E2E_PORT}`,
    // B-2.4: the page guard is open only when told so; a run may still ask for "signature" or "password".
    env: { ...serverEnv, ZI_PAGE_GUARD: serverEnv.ZI_PAGE_GUARD || 'off' },
  },
})
