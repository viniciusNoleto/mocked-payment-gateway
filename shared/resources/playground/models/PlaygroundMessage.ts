import type { EPlaygroundEvent } from '../enums/PlaygroundEvent';
import type { EWebhookEvent } from '../../webhook/enums/WebhookEvent';

/** Aviso de que o endpoint da cobrança do playground recebeu um webhook. */
export interface IPlaygroundMessage {
  id: string;
  event: EPlaygroundEvent;
  created_at: string;
  data: {
    txid: string;
    webhook_event: EWebhookEvent;
    duplicate: boolean;
  };
}
