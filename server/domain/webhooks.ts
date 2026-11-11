import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import { db, type DbExecutor } from '../utils/db';
import { charges, merchants, webhookAttempts, webhookDeliveries } from '../db/schema';
import { hmacSha256 } from '../utils/crypto';
import { ApiError } from '../utils/api';
import { EApiCode } from '#shared/constants/apiCode';
import { resolvesToBlockedAddress } from '../utils/network';
import { EWebhookAuthMode } from '#shared/resources/webhook/enums/WebhookAuthMode';
import { EWebhookPayloadMode } from '#shared/resources/webhook/enums/WebhookPayloadMode';
import type { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';
import { EWebhookDeliveryStatus } from '#shared/resources/webhook-delivery/enums/WebhookDeliveryStatus';
import type { IWebhookPayload } from '#shared/resources/webhook/models/Webhook';
import { gatewayConfig } from './config';
import type { MerchantRow, WebhookAttemptRow, WebhookDeliveryRow } from './serializers';

/**
 * Folga da reserva além do timeout da requisição: cobre a resolução de DNS e a gravação do resultado.
 * A reserva precisa durar mais que a tentativa inteira; senão outra instância retoma a entrega no meio
 * dela e o merchant recebe o mesmo webhook duas vezes.
 */
const CLAIM_LEASE_MARGIN_MS = 30_000;
const RESPONSE_BODY_LIMIT = 2_000;

export type EnqueueWebhookOptions = {
  txid?: string | null;
  /** Webhook próprio da cobrança (playground): substitui a URL do cliente. */
  url?: string | null;
  /** Corpo enviado no modo `full`. */
  fullData: Record<string, unknown>;
  /** Corpo enviado no modo `minimal`: só identificadores, o merchant consulta a API para saber o estado. */
  minimalData: Record<string, unknown>;
  /** Força a perda do webhook (simulação). */
  skip?: boolean;
  delaySeconds?: number;
  /** Entregas extras com o mesmo `id` de evento, para testar idempotência do merchant. */
  duplicates?: number;
};

/**
 * Grava o evento no outbox. Deve ser chamado dentro da mesma transação que mudou o estado,
 * para que o webhook exista se, e somente se, a mudança foi gravada.
 */
export async function enqueueWebhook(
  executor: DbExecutor,
  merchant: MerchantRow,
  event: EWebhookEvent,
  options: EnqueueWebhookOptions,
): Promise<WebhookDeliveryRow[]> {
  const url = options.url ?? merchant.webhook_url;
  if (!url) return [];

  const settings = merchant.simulation_settings;
  const eventId = randomUUID();
  const now = new Date();

  const payload: IWebhookPayload = {
    id: eventId,
    event,
    created_at: now.toISOString(),
    data: merchant.webhook_payload_mode === EWebhookPayloadMode.MINIMAL ? options.minimalData : options.fullData,
  };

  const dropped = options.skip || settings.webhook_drop;
  const delaySeconds = (options.delaySeconds ?? 0) + settings.webhook_delay_seconds;
  const copies = 1 + Math.max(0, options.duplicates ?? 0) + settings.webhook_duplicates;

  const rows = Array.from({ length: copies }, (_, index) => ({
    merchant_id: merchant.id,
    event,
    txid: options.txid ?? null,
    url,
    payload: payload as unknown as Record<string, unknown>,
    status: dropped ? EWebhookDeliveryStatus.DROPPED : EWebhookDeliveryStatus.PENDING,
    max_attempts: gatewayConfig().webhookRetrySchedule.length + 1,
    // Duplicatas saem com um pequeno espaçamento para chegarem como requisições separadas.
    next_attempt_at: dropped ? null : new Date(now.getTime() + delaySeconds * 1000 + index * 500),
  }));

  return executor.insert(webhookDeliveries).values(rows).returning();
}

/** Assinatura legada (`X-Signature`): HMAC só do corpo. Mantida por compatibilidade; não protege contra replay. */
export function signWebhookBody(secret: string, body: string): string {
  return hmacSha256(secret, body);
}

/**
 * Assinatura com carimbo de tempo (`X-Webhook-Signature: t=<unix>,v1=<hex>`), no formato do Stripe:
 * HMAC-SHA256 de `"<t>.<corpo cru>"`. Como o `t` entra no HMAC, o merchant pode recusar webhooks velhos
 * (replay) sem confiar num header que qualquer um poderia trocar.
 */
export function signWebhookPayload(secret: string, body: string, timestamp: number): string {
  return `t=${timestamp},v1=${hmacSha256(secret, `${timestamp}.${body}`)}`;
}

/** Lê `t=…,v1=…`. Devolve `null` se o header estiver malformado. */
export function parseWebhookSignature(header: string | undefined): { timestamp: number; signature: string } | null {
  if (!header) return null;

  const parts = Object.fromEntries(header.split(',').map(part => part.trim().split('=', 2) as [string, string]));
  const timestamp = Number(parts.t);

  if (!Number.isInteger(timestamp) || !parts.v1) return null;
  return { timestamp, signature: parts.v1 };
}

function buildHeaders(merchant: MerchantRow, delivery: WebhookDeliveryRow, body: string, attempt: number): Record<string, string> {
  const sentAt = new Date();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'MockedPaymentGateway-Webhook/1.0',
    'X-Webhook-Id': String((delivery.payload as { id?: string }).id ?? delivery.id),
    'X-Webhook-Delivery-Id': delivery.id,
    'X-Webhook-Event': delivery.event,
    'X-Webhook-Attempt': String(attempt),
    'X-Webhook-Timestamp': sentAt.toISOString(),
  };

  if (merchant.webhook_auth_mode === EWebhookAuthMode.TOKEN) {
    headers['X-Webhook-Token'] = merchant.webhook_secret;
  } else {
    headers['X-Webhook-Signature'] = signWebhookPayload(merchant.webhook_secret, body, Math.floor(sentAt.getTime() / 1000));
    headers['X-Signature'] = signWebhookBody(merchant.webhook_secret, body);
  }

  return headers;
}

/** Reserva entregas vencidas com SKIP LOCKED: várias instâncias podem rodar o worker sem entregar duas vezes. */
async function claimDueDeliveries(limit: number): Promise<WebhookDeliveryRow[]> {
  const now = new Date();
  const leaseMs = gatewayConfig().webhookTimeoutMs + CLAIM_LEASE_MARGIN_MS;

  const due = db
    .select({ id: webhookDeliveries.id })
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.status, EWebhookDeliveryStatus.PENDING), lte(webhookDeliveries.next_attempt_at, now)))
    .orderBy(asc(webhookDeliveries.next_attempt_at))
    .limit(limit)
    .for('update', { skipLocked: true });

  return db
    .update(webhookDeliveries)
    .set({ next_attempt_at: new Date(now.getTime() + leaseMs), updated_at: now })
    .where(inArray(webhookDeliveries.id, due))
    .returning();
}

async function attemptDelivery(delivery: WebhookDeliveryRow): Promise<void> {
  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, delivery.merchant_id)).limit(1);
  if (!merchant) return;

  const { webhookTimeoutMs, webhookRetrySchedule } = gatewayConfig();
  const attempt = delivery.attempts + 1;
  const body = JSON.stringify(delivery.payload);
  const startedAt = Date.now();

  let statusCode: number | null = null;
  let responseBody: string | null = null;
  let error: string | null = null;
  /** Destino proibido (SSRF): não adianta tentar de novo, a entrega falha de vez. */
  let blocked = false;

  try {
    if (await resolvesToBlockedAddress(delivery.url)) {
      blocked = true;
      throw new Error('blocked_destination: o host resolve para um endereço link-local, não especificado ou multicast');
    }

    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: buildHeaders(merchant, delivery, body, attempt),
      body,
      signal: AbortSignal.timeout(webhookTimeoutMs),
      redirect: 'manual',
    });

    statusCode = response.status;
    responseBody = (await response.text().catch(() => '')).slice(0, RESPONSE_BODY_LIMIT);
  } catch (err) {
    error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }

  const durationMs = Date.now() - startedAt;
  const delivered = statusCode !== null && statusCode >= 200 && statusCode < 300;
  const exhausted = blocked || attempt >= delivery.max_attempts;
  const now = new Date();
  const retryDelaySeconds = webhookRetrySchedule[Math.min(attempt - 1, webhookRetrySchedule.length - 1)]!;

  await db.transaction(async (tx) => {
    // A tentativa aconteceu de fato, então é registrada mesmo se a reserva tiver sido perdida.
    await tx.insert(webhookAttempts).values({
      delivery_id: delivery.id,
      attempt,
      url: delivery.url,
      status_code: statusCode,
      response_body: responseBody,
      error: error ?? (delivered ? null : `HTTP ${statusCode}`),
      duration_ms: durationMs,
    });

    const updated = await tx.update(webhookDeliveries).set({
      attempts: attempt,
      status: delivered ? EWebhookDeliveryStatus.DELIVERED : exhausted ? EWebhookDeliveryStatus.FAILED : EWebhookDeliveryStatus.PENDING,
      next_attempt_at: delivered || exhausted ? null : new Date(now.getTime() + retryDelaySeconds * 1000),
      last_status_code: statusCode,
      last_error: delivered ? null : error ?? `HTTP ${statusCode}`,
      delivered_at: delivered ? now : null,
      updated_at: now,
    }).where(and(
      eq(webhookDeliveries.id, delivery.id),
      // Só grava se ninguém mexeu na entrega desde a reserva (outra instância ou um reenvio pela central).
      eq(webhookDeliveries.attempts, delivery.attempts),
      eq(webhookDeliveries.status, EWebhookDeliveryStatus.PENDING),
    )).returning({ id: webhookDeliveries.id });

    if (updated.length === 0) console.warn('[webhook] reserva perdida, resultado da tentativa não aplicado', { delivery_id: delivery.id, attempt });
  });
}

/** Entrega os webhooks vencidos. Retorna quantas tentativas foram feitas. */
export async function deliverDueWebhooks(limit = 20): Promise<number> {
  const claimed = await claimDueDeliveries(limit);
  await Promise.all(claimed.map(delivery => attemptDelivery(delivery).catch(error => console.error('[webhook]', error))));
  return claimed.length;
}

export type DeliveryWithAttempts = { delivery: WebhookDeliveryRow; attempts: WebhookAttemptRow[] };

/**
 * Central: as entregas de webhook de uma cobrança, das mais novas para as mais velhas, cada uma com as
 * tentativas. É o que responde "o webhook saiu? o que o meu servidor devolveu? quando é a próxima?".
 * Duas consultas fixas (entregas e tentativas), seja qual for o número de entregas.
 */
export async function listChargeDeliveries(merchantId: string, txid: string): Promise<DeliveryWithAttempts[]> {
  const deliveries = await db
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.merchant_id, merchantId), eq(webhookDeliveries.txid, txid)))
    .orderBy(desc(webhookDeliveries.created_at), asc(webhookDeliveries.id));

  if (deliveries.length === 0) return [];

  const attempts = await db
    .select()
    .from(webhookAttempts)
    .where(inArray(webhookAttempts.delivery_id, deliveries.map(delivery => delivery.id)))
    .orderBy(asc(webhookAttempts.attempt), asc(webhookAttempts.created_at));

  return deliveries.map(delivery => ({ delivery, attempts: attempts.filter(attempt => attempt.delivery_id === delivery.id) }));
}

/**
 * Central: reenvia uma entrega já resolvida (perdida, falha ou até entregue). Cria uma entrega nova com o mesmo
 * evento (mesmo `X-Webhook-Id`, então o sistema do cliente pode deduplicar) e deixa a original intacta no
 * histórico. O destino é o atual: o webhook próprio da cobrança (playground) ou a URL de hoje do cliente,
 * porque reenviar costuma vir depois de corrigir o endpoint. Uma entrega pendente não é reenviada: o worker
 * ainda vai tentar.
 */
export async function resendDelivery(deliveryId: string): Promise<WebhookDeliveryRow> {
  const [found] = await db
    .select({ delivery: webhookDeliveries, merchant: merchants })
    .from(webhookDeliveries)
    .innerJoin(merchants, eq(merchants.id, webhookDeliveries.merchant_id))
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1);

  if (!found) throw new ApiError(404, EApiCode.NOT_FOUND);

  const { delivery, merchant } = found;
  if (delivery.status === EWebhookDeliveryStatus.PENDING) throw new ApiError(409, EApiCode.WEBHOOK_NOT_RESENDABLE);

  const chargeUrl = delivery.txid
    ? (await db.select({ url: charges.webhook_url }).from(charges).where(eq(charges.txid, delivery.txid)).limit(1))[0]?.url
    : null;
  const url = chargeUrl ?? merchant.webhook_url ?? delivery.url;

  const [resent] = await db.insert(webhookDeliveries).values({
    merchant_id: delivery.merchant_id,
    event: delivery.event,
    txid: delivery.txid,
    url,
    payload: delivery.payload,
    status: EWebhookDeliveryStatus.PENDING,
    max_attempts: gatewayConfig().webhookRetrySchedule.length + 1,
    next_attempt_at: new Date(),
    resent_from: delivery.id,
  }).returning();

  return resent!;
}
