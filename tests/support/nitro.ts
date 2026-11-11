import { vi } from 'vitest';

/**
 * Globais que o Nitro injeta (auto-import) e que o código do servidor usa direto. Nos testes, o
 * `runtimeConfig` é um objeto comum: cada teste pode mudar um campo e o `beforeEach` o restaura.
 */
export const DEFAULT_RUNTIME_CONFIG = {
  centralEnabled: true,
  publicBaseUrl: 'http://gateway.test/',
  internalBaseUrl: 'http://127.0.0.1:3999/',
  workerEnabled: false,
  workerIntervalMs: 1000,
  webhookTimeoutMs: 1500,
  webhookRetrySchedule: '1,2',
  retentionDays: 30,
};

export const runtimeConfig: Record<string, unknown> = { ...DEFAULT_RUNTIME_CONFIG };

vi.stubGlobal('useRuntimeConfig', () => runtimeConfig);
vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin);

beforeEach(() => {
  for (const key of Object.keys(runtimeConfig)) Reflect.deleteProperty(runtimeConfig, key);
  Object.assign(runtimeConfig, DEFAULT_RUNTIME_CONFIG);
});
