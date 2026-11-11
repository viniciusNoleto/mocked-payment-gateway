import { getRouterParam } from 'h3';
import { defineCentralHandler } from '../../../../utils/auth';
import { apiOk } from '../../../../utils/api';
import { assertUuid } from '../../../../utils/validation';
import { resendDelivery } from '../../../../domain/webhooks';
import { serializeWebhookDelivery } from '../../../../domain/serializers';
import { EApiCode } from '#shared/constants/apiCode';

/** Central: reenvia uma entrega perdida, falha ou entregue, como nova entrega do mesmo evento. */
export default defineCentralHandler(async (event) => {
  const resent = await resendDelivery(assertUuid(getRouterParam(event, 'delivery_id')));

  return apiOk(event, serializeWebhookDelivery(resent, []), EApiCode.WEBHOOK_RESENT, 201);
});
