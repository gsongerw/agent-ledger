import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://ledger:ledger@localhost:5432/ledger_e2e';
/** Set E2E_BASE_URL to run against an already running app (e.g. `pnpm dev` on :5173) instead of starting one. */
const EXTERNAL = process.env.E2E_BASE_URL;
export const BASE_URL = EXTERNAL ?? `http://localhost:${PORT}`;

/**
 * The suite runs against its own server and database (ledger_e2e), which is
 * rebuilt and reseeded every run. The server serves the production web build.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: BASE_URL,
    trace: 'off',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
  },
  projects: [
    { name: 'e2e', testIgnore: /screenshots\.spec\.ts/ },
    { name: 'screenshots', testMatch: /screenshots\.spec\.ts/ },
  ],
  webServer: EXTERNAL
    ? undefined
    : {
        command: 'pnpm --filter @agent-ledger/web build && node scripts/prepare-db.mjs && pnpm --filter @agent-ledger/server exec tsx src/index.ts',
        url: `${BASE_URL}/api/v1/healthz`,
        reuseExistingServer: false,
        timeout: 240_000,
        stdout: 'ignore',
        stderr: 'pipe',
        env: {
          PORT: String(PORT),
          DATABASE_URL,
          AUTH_MODE: 'dev',
          SESSION_SECRET: 'e2e-session-secret-not-for-production',
          LOG_LEVEL: 'warn',
        },
      },
});
