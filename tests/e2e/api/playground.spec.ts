import { createHmac, randomUUID } from 'node:crypto';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import { central, envelope, expect, integration, openEventStream, test } from '../support/fixtures';

const MISSING = '00000000-0000-4000-8000-000000000000';

async function createPlayground(request: Parameters<typeof central>[0], merchantId: string) {
  const response = await request.post('/api/central/playground/charges', { data: { merchant_id: merchantId } });
  expect(response.status(), await response.text()).toBe(201);
  return envelope<IPlaygroundCharge>(response);
}

test.describe('playground', () => {
  test('creates a random-amount charge with its own webhook endpoint', async ({ request, baseURL, merchant }) => {
    const created = await createPlayground(request, merchant.id);

    expect(created.code).toBe('charge_created');
    expect(created.data.charge).toMatchObject({ status: 'pending', description: 'Playground', metadata: { playground: true }, expires_in: 600, merchant: { id: merchant.id } });
    expect(created.data.charge.amount).toBeGreaterThanOrEqual(100);
    expect(created.data.charge.amount).toBeLessThanOrEqual(50_000);
    expect(created.data.webhook_url).toBe(`${baseURL}/api/central/playground/charges/${created.data.charge.txid}/webhook`);
    expect(created.data.webhooks).toEqual([]);
    expect(created.data.charge.pix).toBeNull();

    expect((await request.post('/api/central/playground/charges', { data: { merchant_id: MISSING } })).status()).toBe(404);
    expect((await request.post('/api/central/playground/charges', { data: {} })).status()).toBe(422);
  });

  test('the charge webhook receives its payment, not the client url', async ({ request, hookedMerchant, receiver }) => {
    const { data } = await createPlayground(request, hookedMerchant.id);

    await central(request).pay(data.charge.txid);

    await expect.poll(async () => (await envelope<IPlaygroundCharge>(await request.get(`/api/central/playground/charges/${data.charge.txid}`))).data.webhooks.length, { timeout: 10_000 }).toBe(1);
    const current = (await envelope<IPlaygroundCharge>(await request.get(`/api/central/playground/charges/${data.charge.txid}`))).data;

    expect(current.charge.status).toBe('paid');
    expect(current.charge.pix).toMatchObject({ txid: data.charge.txid, amount: data.charge.amount });
    expect(current.webhooks[0]).toMatchObject({ event: 'charge.paid', attempt: 1, duplicate: false, payload: { event: 'charge.paid', data: { txid: data.charge.txid } } });
    expect(current.webhooks[0]!.delivery_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(receiver.received).toEqual([]);
  });

  test('follows the client scenarios: duplicates are recorded as such, cancellation too', async ({ request, merchant }) => {
    await central(request).simulate(merchant.id, { webhook_duplicates: 1 });
    const paid = (await createPlayground(request, merchant.id)).data;
    const cancelled = (await createPlayground(request, merchant.id)).data;

    await central(request).pay(paid.charge.txid);
    await request.post(`/api/central/charges/${cancelled.charge.txid}/cancel`);

    await expect.poll(async () => (await envelope<IPlaygroundCharge>(await request.get(`/api/central/playground/charges/${paid.charge.txid}`))).data.webhooks.map(hook => hook.duplicate), { timeout: 10_000 }).toEqual([false, true]);
    await expect.poll(async () => (await envelope<IPlaygroundCharge>(await request.get(`/api/central/playground/charges/${cancelled.charge.txid}`))).data.webhooks.map(hook => hook.event), { timeout: 10_000 }).toEqual(['charge.cancelled', 'charge.cancelled']);
  });

  test('the webhook endpoint checks the signature, the body and the txid', async ({ request, merchant }) => {
    const { data } = await createPlayground(request, merchant.id);
    const other = (await createPlayground(request, merchant.id)).data;
    const url = `/api/central/playground/charges/${data.charge.txid}/webhook`;
    const send = (body: string, signature?: string) => request.post(url, {
      headers: { 'Content-Type': 'application/json', ...(signature ? { 'X-Webhook-Signature': signature } : {}), 'X-Webhook-Attempt': '2', 'X-Webhook-Delivery-Id': 'manual' },
      data: Buffer.from(body),
    });
    const sign = (body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', merchant.webhook_secret).update(`${t}.${body}`).digest('hex')}`;

    const valid = JSON.stringify({ id: randomUUID(), event: 'charge.paid', created_at: new Date().toISOString(), data: { txid: data.charge.txid } });
    const accepted = await send(valid, sign(valid));
    expect(accepted.status()).toBe(200);
    expect(await envelope(accepted)).toMatchObject({ code: 'webhook_received', data: { attempt: 2, delivery_id: 'manual', duplicate: false } });

    const unsigned = await send(valid);
    expect(unsigned.status()).toBe(401);
    expect((await send(valid, 'bad')).status()).toBe(401);
    // Assinatura correta, mas velha: replay.
    expect((await send(valid, sign(valid, Math.floor(Date.now() / 1000) - 600))).status()).toBe(401);

    const garbage = 'not json';
    expect((await envelope(await send(garbage, sign(garbage)))).code).toBe('invalid_payload');

    const foreign = JSON.stringify({ id: randomUUID(), event: 'charge.paid', data: { txid: other.charge.txid } });
    const mismatch = await send(foreign, sign(foreign));
    expect(mismatch.status()).toBe(422);
    expect(await envelope(mismatch)).toMatchObject({ code: 'webhook_txid_mismatch', message: { 'pt-br': 'O webhook é de outra cobrança.' } });
  });

  test('regular charges are not playground charges', async ({ request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge();

    expect((await request.get(`/api/central/playground/charges/${charge.txid}`)).status()).toBe(404);
    expect((await request.post(`/api/central/playground/charges/${charge.txid}/webhook`, { data: {} })).status()).toBe(404);
    expect((await request.get('/api/central/playground/charges/unknown')).status()).toBe(404);
  });

  test('the charge stream carries its events and each webhook it receives', async ({ request, baseURL, merchant }) => {
    const { data } = await createPlayground(request, merchant.id);
    const stream = await openEventStream(`${baseURL}/api/central/playground/charges/${data.charge.txid}/events`);

    try {
      await stream.waitFor(event => event.event === 'ready');
      await integration(request, merchant.api_key).createCharge();
      await central(request).pay(data.charge.txid);

      await stream.waitFor(event => event.event === 'charge.paid');
      const received = await stream.waitFor(event => event.event === 'playground.webhook_received');
      expect(received.data.data).toEqual({ txid: data.charge.txid, webhook_event: 'charge.paid', duplicate: false });
      expect(stream.events.filter(event => event.data?.data?.txid && event.data.data.txid !== data.charge.txid)).toEqual([]);
    } finally {
      await stream.close();
    }
  });
});
