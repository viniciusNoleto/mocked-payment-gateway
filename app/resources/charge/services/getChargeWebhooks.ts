import { appClient } from '~/utils/appClient';
import type { IWebhookDelivery } from '#shared/resources/webhook-delivery/models/WebhookDelivery';
import type { QueryFnCtx } from '#shared/types/tanstack';

export const GET_CHARGE_WEBHOOKS_KEY = (txid: string) => ['get-charge-webhooks', txid];

export function getChargeWebhooksService({ signal, txid }: QueryFnCtx & { txid: string }) {
  return appClient.get<IWebhookDelivery[]>(`/api/central/charges/${txid}/webhooks`, { signal });
}
