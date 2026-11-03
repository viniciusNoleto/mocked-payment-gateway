import type { EWebhookEvent } from '../../webhook/enums/WebhookEvent';

/** Um webhook que a cobrança do playground recebeu no próprio endpoint. */
export interface IPlaygroundWebhook {
  id: string;
  /** `X-Webhook-Id`: igual entre duplicatas e retentativas do mesmo evento. */
  webhook_id: string;
  delivery_id: string | null;
  event: EWebhookEvent;
  attempt: number;
  /** Já tinha chegado um webhook com o mesmo `webhook_id`: um sistema idempotente o ignora. */
  duplicate: boolean;
  payload: Record<string, unknown>;
  received_at: string;
}
