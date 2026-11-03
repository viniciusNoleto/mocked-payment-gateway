import { defineConfig, devices } from '@playwright/test';
import { testDatabaseEnv } from './tests/support/database.ts';

/**
 * Testes e2e contra o gateway compilado (`.output-e2e`), numa porta própria e no banco `<POSTGRES_DB>_e2e`.
 * O worker roda a cada 200 ms e as retentativas de webhook esperam 1 s, para os fluxos assíncronos caberem no teste.
 *
 *   npm run test:e2e                     compila, prepara o banco e roda tudo
 *   E2E_SKIP_BUILD=1 npm run test:e2e    reaproveita o último build
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const build = process.env.E2E_SKIP_BUILD ? '' : 'npx nuxt build && ';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'api', testMatch: 'api/**/*.spec.ts' },
    { name: 'ui', testMatch: 'ui/**/*.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 960 }, permissions: ['clipboard-read', 'clipboard-write'] } },
  ],
  webServer: {
    command: `${build}npx tsx tests/support/prepareE2eDatabase.ts && node .output-e2e/server/index.mjs`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      ...testDatabaseEnv('e2e'),
      E2E_BUILD: '1',
      PORT: String(PORT),
      NUXT_CENTRAL_ENABLED: 'true',
      NUXT_PUBLIC_BASE_URL: BASE_URL,
      NUXT_INTERNAL_BASE_URL: BASE_URL,
      NUXT_WORKER_ENABLED: 'true',
      NUXT_WORKER_INTERVAL_MS: '200',
      NUXT_WEBHOOK_TIMEOUT_MS: '2000',
      NUXT_WEBHOOK_RETRY_SCHEDULE: '1,1,1',
    },
  },
});
