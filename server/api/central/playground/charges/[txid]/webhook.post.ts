import { getHeader, getRouterParam, readRawBody } from 'h3';
import { defineCentralHandler } from '../../../../../utils/auth';
import { apiOk } from '../../../../../utils/api';
import { receivePlaygroundWebhook } from '../../../../../domain/playground';
import { serializePlaygroundWebhook } from '../../../../../domain/serializers';
import { EApiCode } from '#shared/constants/apiCode';

/** Playground: endpoint do webhook da cobrança, chamado pelo worker do próprio gateway. */
export default defineCentralHandler(async (event) => {
  const received = await receivePlaygroundWebhook(getRouterParam(event, 'txid')!, {
    rawBody: (await readRawBody(event, 'utf8')) ?? '',
    signature: getHeader(event, 'x-webhook-signature'),
    token: getHeader(event, 'x-webhook-token'),
    deliveryId: getHeader(event, 'x-webhook-delivery-id'),
    attempt: getHeader(event, 'x-webhook-attempt'),
  });

  return apiOk(event, serializePlaygroundWebhook(received), EApiCode.WEBHOOK_RECEIVED);
});
