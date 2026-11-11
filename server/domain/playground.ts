import { randomInt } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../utils/db';
import { charges, playgroundWebhooks } from '../db/schema';
import { ApiError } from '../utils/api';
import { hmacSha256, safeEqual } from '../utils/crypto';
import { generateTxid } from '../utils/pix/ids';
import { EApiCode } from '#shared/constants/apiCode';
import { EWebhookAuthMode } from '#shared/resources/webhook/enums/WebhookAuthMode';
import type { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';
import type { IWebhookPayload } from '#shared/resources/webhook/models/Webhook';
import { EPlaygroundEvent } from '#shared/resources/playground/enums/PlaygroundEvent';
import { createCharge, findChargeWithMerchant } from './charges';
import { gatewayConfig } from './config';
import { publishPlaygroundEvent } from './realtime';
import { parseWebhookSignature } from './webhooks';
import type { ChargeRow, MerchantRow, PlaygroundWebhookRow } from './serializers';

/** Faixa do valor sorteado, em centavos: de R$ 1,00 a R$ 500,00. */
const MIN_AMOUNT = 100;
const MAX_AMOUNT = 50_000;
const EXPIRES_IN = 10 * 60;
/** Janela aceita entre o `t` da assinatura e o relógio de quem recebe: o que for mais velho é tratado como replay. */
export const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

/** Endpoint próprio da cobrança: o worker entrega os webhooks dela aqui, e não no sistema do cliente. */
export function playgroundWebhookUrl(txid: string): string {
  return `${gatewayConfig().internalBaseUrl}/api/central/playground/charges/${txid}/webhook`;
}

/**
 * Cobrança de valor aleatório para o cliente, com o webhook apontado para ela mesma. Os cenários de
 * simulação do cliente continuam valendo (modo do payload, autenticação, perda, atraso, duplicatas).
 */
export async function createPlaygroundCharge(merchant: MerchantRow): Promise<ChargeRow> {
  const txid = generateTxid();
  const { charge } = await createCharge(merchant, {
    txid,
    amount: randomInt(MIN_AMOUNT, MAX_AMOUNT + 1),
    expires_in: EXPIRES_IN,
    description: 'Playground',
    metadata: { playground: true },
    webhook_url: playgroundWebhookUrl(txid),
  }, null);

  return charge;
}

/** Só as cobranças com webhook próprio são do playground. */
export async function findPlaygroundCharge(txid: string): Promise<{ charge: ChargeRow; merchant: MerchantRow }> {
  const found = await findChargeWithMerchant(txid);
  if (!found.charge.webhook_url) throw new ApiError(404, EApiCode.NOT_FOUND);

  return found;
}

export async function listPlaygroundWebhooks(chargeId: string): Promise<PlaygroundWebhookRow[]> {
  return db.select().from(playgroundWebhooks).where(eq(playgroundWebhooks.charge_id, chargeId)).orderBy(asc(playgroundWebhooks.received_at));
}

export type PlaygroundWebhookRequest = {
  rawBody: string;
  /** Header `X-Webhook-Signature` (`t=<unix>,v1=<hex>`). */
  signature?: string;
  token?: string;
  deliveryId?: string;
  attempt?: string;
};

/**
 * Valida a origem como o sistema do cliente deve fazer: com token, compara o segredo; com HMAC, recalcula a
 * assinatura sobre `"<t>.<corpo cru>"` e recusa carimbos fora da janela (replay).
 */
function isAuthentic(merchant: MerchantRow, request: PlaygroundWebhookRequest, now = Date.now()): boolean {
  if (merchant.webhook_auth_mode === EWebhookAuthMode.TOKEN) return safeEqual(request.token ?? '', merchant.webhook_secret);

  const parsed = parseWebhookSignature(request.signature);
  if (!parsed) return false;
  if (Math.abs(Math.floor(now / 1000) - parsed.timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;

  return safeEqual(parsed.signature, hmacSha256(merchant.webhook_secret, `${parsed.timestamp}.${request.rawBody}`));
}

function parsePayload(rawBody: string): IWebhookPayload {
  try {
    const payload = JSON.parse(rawBody) as IWebhookPayload;
    if (typeof payload?.id === 'string' && typeof payload.event === 'string' && payload.data) return payload;
  } catch {
    // Cai no erro abaixo.
  }

  throw new ApiError(400, EApiCode.INVALID_PAYLOAD);
}

/**
 * O endpoint da cobrança do playground recebendo um webhook. Aceita só eventos dela mesma: um `txid`
 * diferente no corpo é recusado. Duplicatas (mesmo `id` de evento) são gravadas, marcadas como tal.
 */
export async function receivePlaygroundWebhook(txid: string, request: PlaygroundWebhookRequest): Promise<PlaygroundWebhookRow> {
  const { charge, merchant } = await findPlaygroundCharge(txid);

  if (!isAuthentic(merchant, request)) throw new ApiError(401, EApiCode.UNAUTHORIZED);

  const payload = parsePayload(request.rawBody);
  if (payload.data.txid !== charge.txid) throw new ApiError(422, EApiCode.WEBHOOK_TXID_MISMATCH);

  return db.transaction(async (tx) => {
    // Trava a cobrança para que duas cópias simultâneas não se vejam ambas como a primeira.
    await tx.select({ id: charges.id }).from(charges).where(eq(charges.id, charge.id)).for('update');

    const [seen] = await tx
      .select({ id: playgroundWebhooks.id })
      .from(playgroundWebhooks)
      .where(and(eq(playgroundWebhooks.charge_id, charge.id), eq(playgroundWebhooks.webhook_id, payload.id)))
      .limit(1);

    const [received] = await tx.insert(playgroundWebhooks).values({
      charge_id: charge.id,
      webhook_id: payload.id,
      delivery_id: request.deliveryId ?? null,
      event: payload.event,
      attempt: Number(request.attempt) || 1,
      duplicate: Boolean(seen),
      payload: payload as unknown as Record<string, unknown>,
    }).returning();

    await publishPlaygroundEvent(tx, {
      event: EPlaygroundEvent.WEBHOOK_RECEIVED,
      data: { txid: charge.txid, webhook_event: payload.event as EWebhookEvent, duplicate: received!.duplicate },
    });

    return received!;
  });
}
