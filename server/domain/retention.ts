import { and, inArray, lt } from 'drizzle-orm';
import { db } from '../utils/db';
import { playgroundWebhooks, webhookDeliveries } from '../db/schema';
import { EWebhookDeliveryStatus } from '#shared/resources/webhook-delivery/enums/WebhookDeliveryStatus';
import { gatewayConfig } from './config';

/** A limpeza roda no máximo uma vez por hora: não há pressa, e cada rodada varre tabelas inteiras. */
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
let lastPurgeAt = 0;

export type PurgeResult = { webhook_deliveries: number; playground_webhooks: number };

/**
 * Apaga o histórico de webhooks mais velho que `NUXT_RETENTION_DAYS`: entregas já resolvidas (entregues,
 * falhas ou perdidas, com as tentativas junto, por cascade) e o que o playground recebeu. Entregas pendentes
 * ficam, porque o worker ainda vai tentar. Cobranças e Pix não são apagados: são a fonte da verdade da API.
 */
export async function purgeOldRecords(now = new Date()): Promise<PurgeResult> {
  const { retentionDays } = gatewayConfig();
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  const deliveries = await db.delete(webhookDeliveries).where(and(
    lt(webhookDeliveries.created_at, cutoff),
    inArray(webhookDeliveries.status, [EWebhookDeliveryStatus.DELIVERED, EWebhookDeliveryStatus.FAILED, EWebhookDeliveryStatus.DROPPED]),
  )).returning({ id: webhookDeliveries.id });

  const playground = await db.delete(playgroundWebhooks).where(lt(playgroundWebhooks.received_at, cutoff)).returning({ id: playgroundWebhooks.id });

  return { webhook_deliveries: deliveries.length, playground_webhooks: playground.length };
}

/** Versão do worker: só limpa se a última limpeza tiver mais de uma hora. */
export async function purgeOldRecordsIfDue(now = Date.now()): Promise<PurgeResult | null> {
  if (now - lastPurgeAt < PURGE_INTERVAL_MS) return null;
  lastPurgeAt = now;
  return purgeOldRecords(new Date(now));
}
