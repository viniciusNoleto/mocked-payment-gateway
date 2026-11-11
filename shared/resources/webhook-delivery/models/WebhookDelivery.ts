import type { EWebhookEvent } from '../../webhook/enums/WebhookEvent';
import type { EWebhookDeliveryStatus } from '../enums/WebhookDeliveryStatus';

/** Uma tentativa de entrega: o que o sistema do cliente respondeu (ou o erro de rede). */
export interface IWebhookAttempt {
  attempt: number;
  status_code: number | null;
  /** Até 2.000 caracteres do corpo da resposta. */
  response_body: string | null;
  error: string | null;
  duration_ms: number;
  created_at: string;
}

/** Uma entrega de webhook (linha do outbox), com o histórico de tentativas. */
export interface IWebhookDelivery {
  id: string;
  /** `X-Webhook-Id`: o id do evento, igual entre duplicatas, retentativas e reenvios. */
  webhook_id: string;
  event: EWebhookEvent;
  url: string;
  status: EWebhookDeliveryStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string | null;
  last_status_code: number | null;
  last_error: string | null;
  delivered_at: string | null;
  /** Entrega original, quando esta é um reenvio feito pela central. */
  resent_from: string | null;
  created_at: string;
  history: IWebhookAttempt[];
}
