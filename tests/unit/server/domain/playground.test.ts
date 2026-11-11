import { createHmac, randomUUID } from 'node:crypto';
import {
  createPlaygroundCharge,
  findPlaygroundCharge,
  listPlaygroundWebhooks,
  playgroundWebhookUrl,
  receivePlaygroundWebhook,
} from '../../../../server/domain/playground';
import { makeCharge, makeMerchant } from './fixtures';

function webhookBody(txid: string, event = 'charge.paid', id = randomUUID()) {
  return JSON.stringify({ id, event, created_at: new Date().toISOString(), data: { txid } });
}

/** `X-Webhook-Signature`: `t=<unix>,v1=<hmac de "t.corpo">`, como o worker manda. */
const sign = (secret: string, body: string, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

describe('playground domain', () => {
  it('playgroundWebhookUrl points to the internal base url', () => {
    expect(playgroundWebhookUrl('abc')).toBe('http://127.0.0.1:3999/api/central/playground/charges/abc/webhook');
  });

  it('createPlaygroundCharge creates a random-amount charge with its own webhook', async () => {
    const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });

    const charges = await Promise.all(Array.from({ length: 10 }, () => createPlaygroundCharge(merchant)));

    for (const charge of charges) {
      expect(charge.amount).toBeGreaterThanOrEqual(100);
      expect(charge.amount).toBeLessThanOrEqual(50_000);
      expect(charge).toMatchObject({ description: 'Playground', metadata: { playground: true }, expires_in: 600, status: 'pending' });
      expect(charge.webhook_url).toBe(playgroundWebhookUrl(charge.txid));
    }
  });

  it('findPlaygroundCharge only finds charges with their own webhook', async () => {
    const { merchant } = await makeMerchant();
    const playground = await createPlaygroundCharge(merchant);
    const regular = await makeCharge(merchant);

    expect((await findPlaygroundCharge(playground.txid)).charge.id).toBe(playground.id);
    await expect(findPlaygroundCharge(regular.txid)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  describe('receivePlaygroundWebhook', () => {
    it('accepts an HMAC-signed webhook and flags repeated event ids as duplicates', async () => {
      const { merchant, webhookSecret } = await makeMerchant();
      const charge = await createPlaygroundCharge(merchant);
      const body = webhookBody(charge.txid);

      const first = await receivePlaygroundWebhook(charge.txid, { rawBody: body, signature: sign(webhookSecret, body), deliveryId: 'd1', attempt: '2' });
      const copy = await receivePlaygroundWebhook(charge.txid, { rawBody: body, signature: sign(webhookSecret, body) });

      expect(first).toMatchObject({ charge_id: charge.id, delivery_id: 'd1', event: 'charge.paid', attempt: 2, duplicate: false });
      expect(copy).toMatchObject({ delivery_id: null, attempt: 1, duplicate: true });
      expect((await listPlaygroundWebhooks(charge.id)).map(row => row.id)).toEqual([first.id, copy.id]);
    });

    it('accepts the secret as token in token mode', async () => {
      const { merchant, webhookSecret } = await makeMerchant({ webhook_auth_mode: 'token' as never });
      const charge = await createPlaygroundCharge(merchant);

      const received = await receivePlaygroundWebhook(charge.txid, { rawBody: webhookBody(charge.txid), token: webhookSecret });

      expect(received.duplicate).toBe(false);
      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: webhookBody(charge.txid), token: 'wrong' })).rejects.toMatchObject({ status: 401 });
    });

    it('rejects a missing or wrong signature', async () => {
      const { merchant } = await makeMerchant();
      const charge = await createPlaygroundCharge(merchant);
      const body = webhookBody(charge.txid);

      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: body })).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: body, signature: sign('other', body) })).rejects.toMatchObject({ status: 401 });
    });

    it('rejects a valid signature with a timestamp outside the tolerance window (replay)', async () => {
      const { merchant, webhookSecret } = await makeMerchant();
      const charge = await createPlaygroundCharge(merchant);
      const body = webhookBody(charge.txid);
      const stale = Math.floor(Date.now() / 1000) - 10 * 60;

      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: body, signature: sign(webhookSecret, body, stale) })).rejects.toMatchObject({ status: 401 });
      // A assinatura legada (só do corpo) não vale aqui: sem o carimbo, não há como recusar replay.
      const legacy = createHmac('sha256', webhookSecret).update(body).digest('hex');
      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: body, signature: legacy })).rejects.toMatchObject({ status: 401 });
    });

    it('rejects a body that is not a webhook, and a webhook of another charge', async () => {
      const { merchant, webhookSecret } = await makeMerchant();
      const charge = await createPlaygroundCharge(merchant);
      const other = await createPlaygroundCharge(merchant);

      for (const raw of ['not json', '{"id":1}', JSON.stringify({ id: 'x', event: 'charge.paid' })]) {
        await expect(receivePlaygroundWebhook(charge.txid, { rawBody: raw, signature: sign(webhookSecret, raw) })).rejects.toMatchObject({ status: 400, code: 'invalid_payload' });
      }

      const foreign = webhookBody(other.txid);
      await expect(receivePlaygroundWebhook(charge.txid, { rawBody: foreign, signature: sign(webhookSecret, foreign) })).rejects.toMatchObject({ status: 422, code: 'webhook_txid_mismatch' });
      expect(await listPlaygroundWebhooks(charge.id)).toEqual([]);
    });

    it('returns 404 for a charge that is not from the playground', async () => {
      const { merchant, webhookSecret } = await makeMerchant();
      const regular = await makeCharge(merchant);
      const body = webhookBody(regular.txid);

      await expect(receivePlaygroundWebhook(regular.txid, { rawBody: body, signature: sign(webhookSecret, body) })).rejects.toMatchObject({ status: 404 });
    });
  });
});
