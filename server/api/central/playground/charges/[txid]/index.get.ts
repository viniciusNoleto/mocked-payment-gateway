import { getRouterParam } from 'h3';
import { defineCentralHandler } from '../../../../../utils/auth';
import { apiOk } from '../../../../../utils/api';
import { findPlaygroundCharge, listPlaygroundWebhooks } from '../../../../../domain/playground';
import { findPixByChargeId } from '../../../../../domain/pix';
import { serializePlaygroundCharge } from '../../../../../domain/serializers';

/** Playground: a cobrança e os webhooks que o endpoint dela já recebeu. */
export default defineCentralHandler(async (event) => {
  const { charge, merchant } = await findPlaygroundCharge(getRouterParam(event, 'txid')!);
  const [pix, webhooks] = await Promise.all([findPixByChargeId(charge.id), listPlaygroundWebhooks(charge.id)]);

  return apiOk(event, serializePlaygroundCharge(charge, merchant, pix, webhooks));
});
