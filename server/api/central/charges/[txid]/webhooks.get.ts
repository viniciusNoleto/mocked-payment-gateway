import { getRouterParam } from 'h3';
import { defineCentralHandler } from '../../../../utils/auth';
import { apiOk } from '../../../../utils/api';
import { findChargeWithMerchant } from '../../../../domain/charges';
import { listChargeDeliveries } from '../../../../domain/webhooks';
import { serializeWebhookDelivery } from '../../../../domain/serializers';

/** Central: as entregas de webhook da cobrança, com as tentativas (status HTTP, corpo, erro, duração). */
export default defineCentralHandler(async (event) => {
  const { charge, merchant } = await findChargeWithMerchant(getRouterParam(event, 'txid')!);
  const deliveries = await listChargeDeliveries(merchant.id, charge.txid);

  return apiOk(event, deliveries.map(({ delivery, attempts }) => serializeWebhookDelivery(delivery, attempts)));
});
