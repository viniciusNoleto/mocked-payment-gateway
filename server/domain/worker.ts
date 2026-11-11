import type { ISimulationTick } from '#shared/resources/simulation/models/SimulationTick';
import { autoPayDueCharges, expireDueCharges } from './charges';
import { deliverDueWebhooks } from './webhooks';
import { purgeOldRecordsIfDue } from './retention';

let current: Promise<ISimulationTick> | null = null;

/** Última rodada concluída, para o health check dizer se o worker está vivo. */
const heartbeat: { last_tick_at: string | null; last_errors: string[] } = { last_tick_at: null, last_errors: [] };

export function workerHeartbeat(): Readonly<typeof heartbeat> {
  return heartbeat;
}

/**
 * Roda uma etapa isolada: se ela falhar (banco instável, bug numa cobrança), o erro é registrado e as
 * outras etapas da rodada seguem. Antes, uma falha na expiração impedia a entrega de todos os webhooks.
 */
async function step(name: string, run: () => Promise<number>, errors: string[]): Promise<number> {
  try {
    return await run();
  } catch (error) {
    console.error(`[worker] ${name}`, error);
    errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
}

/**
 * Uma rodada do worker. A ordem importa: pagamentos automáticos antes da expiração,
 * e entregas por último para já levar os webhooks gerados nesta mesma rodada.
 */
async function tick(): Promise<ISimulationTick> {
  const errors: string[] = [];

  const autoPaid = await step('auto_pay', () => autoPayDueCharges(), errors);
  const expired = await step('expire', () => expireDueCharges(), errors);
  const webhooksAttempted = await step('deliver', () => deliverDueWebhooks(), errors);
  await step('retention', async () => (await purgeOldRecordsIfDue()) ? 1 : 0, errors);

  heartbeat.last_tick_at = new Date().toISOString();
  heartbeat.last_errors = errors;

  return { auto_paid: autoPaid, expired, webhooks_attempted: webhooksAttempted, errors };
}

/**
 * Executa uma rodada sem sobrepor outra no mesmo processo (equivalente ao withoutOverlapping).
 * `wait: false` pula a rodada se outra estiver em andamento; `wait: true` espera e roda em seguida.
 */
export async function runWorkerTick({ wait }: { wait: boolean }): Promise<ISimulationTick | null> {
  if (current && !wait) return null;

  while (current) await current.catch(() => undefined);

  current = tick();

  try {
    return await current;
  } finally {
    current = null;
  }
}

/** Espera a rodada em andamento terminar (desligamento gracioso). */
export async function drainWorker(): Promise<void> {
  while (current) await current.catch(() => undefined);
}
