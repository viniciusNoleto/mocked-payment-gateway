import { appClient } from '~/utils/appClient';
import type { IWebhookDelivery } from '#shared/resources/webhook-delivery/models/WebhookDelivery';

export function resendWebhookService({ deliveryId }: { deliveryId: string }) {
  return appClient.post<IWebhookDelivery>(`/api/central/webhooks/${deliveryId}/resend`, { body: {} });
}
