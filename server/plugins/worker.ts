import { gatewayConfig } from '../domain/config';
import { drainWorker, runWorkerTick } from '../domain/worker';
import { closeDb } from '../utils/db';

/**
 * Worker em processo: substitui fila + scheduler (queue:work / schedule:run do Laravel).
 * No desligamento, para de agendar, espera a rodada em andamento (uma entrega no meio do caminho não fica
 * presa até a reserva vencer) e só então fecha o pool do Postgres.
 */
export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return;

  const { workerEnabled, workerIntervalMs } = gatewayConfig();
  let timer: NodeJS.Timeout | null = null;

  if (workerEnabled) {
    timer = setInterval(() => {
      runWorkerTick({ wait: false }).catch(error => console.error('[worker]', error));
    }, workerIntervalMs);
  }

  nitroApp.hooks.hook('close', async () => {
    if (timer) clearInterval(timer);
    await drainWorker();
    await closeDb();
  });
});
