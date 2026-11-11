import { sql } from 'drizzle-orm';
import { defineApiHandler, apiOk, ApiError } from '../utils/api';
import { EApiCode } from '#shared/constants/apiCode';
import { db } from '../utils/db';
import { gatewayConfig } from '../domain/config';
import { workerHeartbeat } from '../domain/worker';
import { realtimeListenerStatus } from '../domain/realtime';

/** Rodadas perdidas antes de o worker ser dado como travado (com um piso, para intervalos muito curtos). */
const STALE_TICKS = 10;
const STALE_FLOOR_MS = 30_000;

/**
 * Saúde do serviço. Responde 503 só quando o banco não responde (nada funciona sem ele). Worker parado ou
 * LISTEN caído deixam a API de pé, mas webhooks e painel ao vivo param: `status: degraded`, com o motivo
 * em `checks`, para quem investiga "o webhook não chegou" começar por aqui.
 */
export default defineApiHandler(async (event) => {
  const { workerEnabled, workerIntervalMs } = gatewayConfig();

  let database: 'ok' | 'down' = 'ok';
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    console.error('[health] database', error);
    database = 'down';
  }

  const heartbeat = workerHeartbeat();
  const lastTickAt = heartbeat.last_tick_at ? new Date(heartbeat.last_tick_at).getTime() : null;
  const staleAfterMs = Math.max(workerIntervalMs * STALE_TICKS, STALE_FLOOR_MS);
  // Logo após subir ainda não houve rodada: isso não é falha.
  const workerStale = workerEnabled && lastTickAt !== null && Date.now() - lastTickAt > staleAfterMs;
  const worker = !workerEnabled ? 'disabled' : workerStale || heartbeat.last_errors.length > 0 ? 'degraded' : 'ok';

  const realtime = realtimeListenerStatus().listening ? 'ok' : 'down';

  const status = database === 'down' ? 'down' : worker === 'degraded' || realtime === 'down' ? 'degraded' : 'ok';

  const report = {
    status,
    time: new Date().toISOString(),
    checks: {
      database,
      worker: { status: worker, last_tick_at: heartbeat.last_tick_at, last_errors: heartbeat.last_errors },
      realtime,
    },
  };

  if (database === 'down') throw new ApiError(503, EApiCode.SERVER_ERROR, report);

  return apiOk(event, report);
});
