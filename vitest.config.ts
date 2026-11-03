import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { testDatabaseEnv } from './tests/support/database.ts';

const rootDir = import.meta.dirname;

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/unit/server/domain/**'],
          setupFiles: ['tests/support/nitro.ts'],
        },
      },
      {
        // Domínio contra um Postgres de verdade, no banco `<POSTGRES_DB>_test` (o do .env não é tocado).
        extends: true,
        test: {
          name: 'domain',
          include: ['tests/unit/server/domain/**/*.test.ts'],
          setupFiles: ['tests/support/nitro.ts', 'tests/unit/server/domain/setup.ts'],
          globalSetup: ['tests/support/domainSetup.ts'],
          env: testDatabaseEnv('test'),
          // Os arquivos compartilham o banco e o limpam entre os testes.
          fileParallelism: false,
        },
      },
    ],
  },
  resolve: {
    alias: [
      { find: '#shared', replacement: path.resolve(rootDir, 'shared') },
      { find: '~', replacement: path.resolve(rootDir, 'app') },
    ],
  },
});
