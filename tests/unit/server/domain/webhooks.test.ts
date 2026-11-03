import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { webhookAttempts, webhookDeliveries } from '../../../../server/db/schema';
import { deliverDueWebhooks, enqueueWebhook, signWebhookBody } from '../../../../server/domain/webhooks';
import { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';
import { startWebhookReceiver, type WebhookReceiver } from '../../../support/webhookReceiver';
import { runtimeConfig } from '../../../support/nitro';
import { deliveriesOf, makeDeliveriesDue, makeMerchant } from './fixtures';

const OPTIONS = { txid: 'tx1', fullData: { txid: 'tx1', full: true }, minimalData: { txid: 'tx1' } };

async function attemptsOf(deliveryId: string) {
  return db.select().from(webhookAttempts).where(eq(webhookAttempts.delivery_id, deliveryId)).orderBy(webhookAttempts.attempt);
}

async function reloadDelivery(id: string) {
  const [row] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
  return row!;
}

describe('webhooks domain', () => {
  describe('enqueueWebhook', () => {
    it('does nothing when neither the merchant nor the charge has a url', async () => {
      const { merchant } = await makeMerchant();

      expect(await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS)).toEqual([]);
    });

    it('writes a pending delivery with the full payload, due now', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });

      const [delivery] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);
      const payload = delivery!.payload as any;

      expect(delivery).toMatchObject({ merchant_id: merchant.id, event: 'charge.paid', txid: 'tx1', url: 'http://merchant/hook', status: 'pending', attempts: 0, max_attempts: 3 });
      expect(Math.abs(delivery!.next_attempt_at!.getTime() - Date.now())).toBeLessThan(2000);
      expect(payload).toEqual({ id: expect.any(String), event: 'charge.paid', created_at: expect.any(String), data: { txid: 'tx1', full: true } });
    });

    it('uses the minimal payload when the merchant asked for it, and the charge url over the merchant one', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook', webhook_payload_mode: 'minimal' as never });

      const [delivery] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, { ...OPTIONS, url: 'http://charge/hook' });

      expect(delivery!.url).toBe('http://charge/hook');
      expect((delivery!.payload as any).data).toEqual({ txid: 'tx1' });
    });

    it('drops the webhook by option or by the merchant scenario', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const { merchant: dropping } = await makeMerchant({ webhook_url: 'http://merchant/hook' }, { webhook_drop: true });

      const [skipped] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, { ...OPTIONS, skip: true });
      const [byScenario] = await enqueueWebhook(db, dropping, EWebhookEvent.CHARGE_PAID, OPTIONS);

      for (const row of [skipped!, byScenario!]) expect(row).toMatchObject({ status: 'dropped', next_attempt_at: null });
    });

    it('adds the option and scenario delays and duplicates, keeping one event id', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' }, { webhook_delay_seconds: 30, webhook_duplicates: 1 });
      const now = Date.now();

      const rows = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, { ...OPTIONS, delaySeconds: 10, duplicates: 2 });

      expect(rows).toHaveLength(4);
      expect(new Set(rows.map(row => (row.payload as any).id)).size).toBe(1);
      const offsets = rows.map(row => row.next_attempt_at!.getTime() - now).sort((a, b) => a - b);
      expect(offsets[0]).toBeGreaterThanOrEqual(39_000);
      expect(offsets[3]! - offsets[0]!).toBeGreaterThanOrEqual(1400);
    });
  });

  it('signWebhookBody is the hex HMAC-SHA256 of the raw body', () => {
    expect(signWebhookBody('s3cret', '{"a":1}')).toBe(createHmac('sha256', 's3cret').update('{"a":1}').digest('hex'));
  });

  describe('deliverDueWebhooks', () => {
    let receiver: WebhookReceiver;

    beforeAll(async () => {
      receiver = await startWebhookReceiver();
    });

    afterEach(() => receiver.clear());

    afterAll(async () => {
      await receiver.close();
    });

    it('posts the payload with signed headers and marks it delivered', async () => {
      const { merchant, webhookSecret } = await makeMerchant({ webhook_url: receiver.url() });
      const [delivery] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);

      expect(await deliverDueWebhooks()).toBe(1);

      const [request] = receiver.received;
      expect(request!.method).toBe('POST');
      expect(request!.body).toEqual(delivery!.payload);
      expect(request!.headers).toMatchObject({
        'content-type': 'application/json',
        'user-agent': 'MockedPaymentGateway-Webhook/1.0',
        'x-webhook-id': (delivery!.payload as any).id,
        'x-webhook-delivery-id': delivery!.id,
        'x-webhook-event': 'charge.paid',
        'x-webhook-attempt': '1',
        'x-signature': createHmac('sha256', webhookSecret).update(request!.rawBody).digest('hex'),
      });
      expect(request!.headers['x-webhook-token']).toBeUndefined();
      expect(new Date(String(request!.headers['x-webhook-timestamp'])).getTime()).not.toBeNaN();

      const stored = await reloadDelivery(delivery!.id);
      expect(stored).toMatchObject({ status: 'delivered', attempts: 1, next_attempt_at: null, last_status_code: 204, last_error: null });
      expect(stored.delivered_at).toBeInstanceOf(Date);
      expect(await attemptsOf(delivery!.id)).toEqual([expect.objectContaining({ attempt: 1, status_code: 204, error: null, url: receiver.url() })]);
    });

    it('sends the secret in X-Webhook-Token in token mode', async () => {
      const { merchant, webhookSecret } = await makeMerchant({ webhook_url: receiver.url(), webhook_auth_mode: 'token' as never });
      await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);

      await deliverDueWebhooks();

      expect(receiver.received[0]!.headers['x-webhook-token']).toBe(webhookSecret);
      expect(receiver.received[0]!.headers['x-signature']).toBeUndefined();
    });

    it('retries on non-2xx following the schedule, then gives up as failed', async () => {
      const { merchant } = await makeMerchant({ webhook_url: receiver.url() });
      const [delivery] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);
      receiver.respondWith({ status: 500, body: 'boom' }, { status: 302 }, { status: 404 });

      await deliverDueWebhooks();
      let stored = await reloadDelivery(delivery!.id);
      expect(stored).toMatchObject({ status: 'pending', attempts: 1, last_status_code: 500, last_error: 'HTTP 500' });
      // Primeira espera do cronograma: 1 s.
      expect(stored.next_attempt_at!.getTime() - Date.now()).toBeGreaterThan(0);
      expect(stored.next_attempt_at!.getTime() - Date.now()).toBeLessThanOrEqual(1000);

      expect(await deliverDueWebhooks()).toBe(0);

      await makeDeliveriesDue(merchant.id);
      await deliverDueWebhooks();
      stored = await reloadDelivery(delivery!.id);
      // Redirecionamento não é seguido: conta como falha.
      expect(stored).toMatchObject({ status: 'pending', attempts: 2, last_status_code: 302 });

      await makeDeliveriesDue(merchant.id);
      await deliverDueWebhooks();
      stored = await reloadDelivery(delivery!.id);
      expect(stored).toMatchObject({ status: 'failed', attempts: 3, next_attempt_at: null, last_status_code: 404, delivered_at: null });

      const attempts = await attemptsOf(delivery!.id);
      expect(attempts.map(attempt => attempt.status_code)).toEqual([500, 302, 404]);
      expect(attempts[0]!.response_body).toBe('boom');
      expect(receiver.received.map(request => request.headers['x-webhook-attempt'])).toEqual(['1', '2', '3']);
    });

    it('records network errors and timeouts as failed attempts', async () => {
      runtimeConfig.webhookTimeoutMs = 200;
      const { merchant } = await makeMerchant({ webhook_url: receiver.url() });
      const { merchant: unreachable } = await makeMerchant({ webhook_url: 'http://127.0.0.1:1/hook' });
      const [slow] = await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);
      const [refused] = await enqueueWebhook(db, unreachable, EWebhookEvent.CHARGE_PAID, OPTIONS);
      receiver.respondWith({ status: 200, delayMs: 1000 });

      expect(await deliverDueWebhooks()).toBe(2);

      const timedOut = await reloadDelivery(slow!.id);
      expect(timedOut).toMatchObject({ status: 'pending', attempts: 1, last_status_code: null });
      expect(timedOut.last_error).toMatch(/Timeout|Abort/i);

      const failed = await reloadDelivery(refused!.id);
      expect(failed).toMatchObject({ status: 'pending', attempts: 1, last_status_code: null });
      expect(failed.last_error).toMatch(/fetch failed|ECONNREFUSED/i);
    });

    it('never delivers dropped or future deliveries, and claims each one once', async () => {
      const { merchant } = await makeMerchant({ webhook_url: receiver.url() });
      await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, { ...OPTIONS, skip: true });
      await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, { ...OPTIONS, delaySeconds: 60 });
      await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS);

      const attempted = await Promise.all([deliverDueWebhooks(), deliverDueWebhooks(), deliverDueWebhooks()]);

      expect(attempted.reduce((sum, value) => sum + value, 0)).toBe(1);
      expect(receiver.received).toHaveLength(1);
      expect((await deliveriesOf(merchant.id)).map(row => row.status).sort()).toEqual(['delivered', 'dropped', 'pending']);
    });
  });
});
