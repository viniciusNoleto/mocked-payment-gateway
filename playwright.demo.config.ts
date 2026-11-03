import { defineConfig, devices } from '@playwright/test';
import { testDatabaseEnv } from './tests/support/database.ts';

/**
 * Vídeo de apresentação: um único teste e2e longo que passa por todas as telas do painel e grava a tela
 * com o `recordVideo` do Playwright. Roda contra o mesmo build dos e2e (`.output-e2e`), mas numa porta e num
 * banco próprios (`<POSTGRES_DB>_demo`), esvaziado no começo do teste: o vídeo mostra o gateway recém-instalado.
 *
 *   npm run demo:video                     compila, prepara o banco e grava em videos/
 *   E2E_SKIP_BUILD=1 npm run demo:video    reaproveita o último build
 */
const PORT = Number(process.env.DEMO_PORT ?? 3200);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const build = process.env.E2E_SKIP_BUILD ? '' : 'npx nuxt build && ';

export default defineConfig({
  testDir: 'tests/demo',
  testMatch: '**/*.demo.ts',
  outputDir: 'test-results-demo',
  // A gravação inteira é um teste só.
  timeout: 20 * 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    colorScheme: 'light',
    // Cada ação um pouco mais lenta, para ser acompanhada no vídeo.
    launchOptions: { slowMo: 60 },
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `${build}npx tsx tests/support/prepareE2eDatabase.ts demo && node .output-e2e/server/index.mjs`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: true,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      ...testDatabaseEnv('demo'),
      E2E_BUILD: '1',
      PORT: String(PORT),
      NUXT_CENTRAL_ENABLED: 'true',
      NUXT_PUBLIC_BASE_URL: BASE_URL,
      NUXT_INTERNAL_BASE_URL: BASE_URL,
      NUXT_WORKER_ENABLED: 'true',
      NUXT_WORKER_INTERVAL_MS: '300',
      NUXT_WEBHOOK_TIMEOUT_MS: '3000',
      NUXT_WEBHOOK_RETRY_SCHEDULE: '5,10,30',
    },
  },
});
