import { createHmac } from 'node:crypto';
import type { ICharge } from '#shared/resources/charge/models/Charge';
import type { IPix } from '#shared/resources/pix/models/Pix';
import type { PaginatedResponse } from '#shared/types/api';
import { central, envelope, expect, integration, test } from '../support/fixtures';

const hmac = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex');

/** Confere o `X-Webhook-Signature` (`t=<unix>,v1=<hmac de "t.corpo">`) como o sistema do cliente faria. */
function expectTimestampedSignature(header: unknown, secret: string, rawBody: string) {
  const parts = Object.fromEntries(String(header).split(',').map(part => part.split('=', 2) as [string, string]));
  const t = Number(parts.t);
  expect(Math.abs(Date.now() / 1000 - t)).toBeLessThan(60);
  expect(parts.v1).toBe(hmac(secret, `${t}.${rawBody}`));
}

test.describe('webhooks', () => {
  test('charge.paid arrives signed (timestamped HMAC and legacy body HMAC), and the charge is the source of truth', async ({ request, hookedMerchant, receiver }) => {
    const api = integration(request, hookedMerchant.api_key);
    const charge = await api.createCharge({ amount: 5000, description: 'Pedido E2E' });

    const paid = await envelope(await central(request).pay(charge.txid));
    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid');

    expectTimestampedSignature(webhook!.headers['x-webhook-signature'], hookedMerchant.webhook_secret, webhook!.rawBody);
    expect(webhook!.headers['x-signature']).toBe(hmac(hookedMerchant.webhook_secret, webhook!.rawBody));
    expect(webhook!.headers).toMatchObject({
      'content-type': 'application/json',
      'x-webhook-event': 'charge.paid',
      'x-webhook-attempt': '1',
      'x-webhook-id': webhook!.body.id,
    });
    expect(webhook!.headers['x-webhook-delivery-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(webhook!.body.data.txid).toBe(charge.txid);
    expect(webhook!.body.data.charge.status).toBe('paid');
    expect(webhook!.body.data.pix).toEqual([expect.objectContaining({ e2e_id: paid.data.pix.e2e_id, amount: 5000 })]);

    const consulted = (await envelope<ICharge>(await api.get(`/api/charges/${charge.txid}`))).data;
    expect(consulted).toMatchObject({ status: 'paid', e2e_id: paid.data.pix.e2e_id, confirmed_by: 'simulation' });
  });

  test('token mode sends the secret in X-Webhook-Token, minimal mode sends only the txid', async ({ request, hookedMerchant, receiver }) => {
    await request.put(`/api/central/merchants/${hookedMerchant.id}`, { data: { webhook_auth_mode: 'token', webhook_payload_mode: 'minimal' } });
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid);
    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid');

    expect(webhook!.headers['x-webhook-token']).toBe(hookedMerchant.webhook_secret);
    expect(webhook!.headers['x-signature']).toBeUndefined();
    expect(webhook!.headers['x-webhook-signature']).toBeUndefined();
    expect(webhook!.body.data).toEqual({ txid: charge.txid });
  });

  test('charge.cancelled and charge.expired (forced and by deadline) are delivered', async ({ request, hookedMerchant, receiver }) => {
    const api = integration(request, hookedMerchant.api_key);
    const toCancel = await api.createCharge();
    const toForce = await api.createCharge();
    const toLapse = await api.createCharge({ expires_in: 1 });

    await api.patch(`/api/charges/${toCancel.txid}/cancel`);
    await request.post(`/api/central/charges/${toForce.txid}/expire`);

    await receiver.waitFor(hook => hook.body?.event === 'charge.cancelled' && hook.body.data.txid === toCancel.txid);
    await receiver.waitFor(hook => hook.body?.event === 'charge.expired' && hook.body.data.txid === toForce.txid);
    const [lapsed] = await receiver.waitFor(hook => hook.body?.event === 'charge.expired' && hook.body.data.txid === toLapse.txid);

    expect(lapsed!.body.data.charge).toMatchObject({ status: 'expired', expired_at: expect.any(String) });
    expect((await envelope<ICharge>(await api.get(`/api/charges/${toLapse.txid}`))).data.status).toBe('expired');
  });

  test('pix.received is delivered for a Pix without charge', async ({ request, hookedMerchant, receiver }) => {
    const response = await request.post('/api/central/pix', { data: { merchant_id: hookedMerchant.id, amount: 2500, payer: { name: 'João', ispb: '18236120' } } });
    const pix = (await envelope<IPix>(response)).data;

    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'pix.received');

    expect(webhook!.body.data).toEqual({ txid: null, pix: [expect.objectContaining({ e2e_id: pix.e2e_id, amount: 2500, payer: expect.objectContaining({ name: 'João', bank_name: 'Nu Pagamentos S.A.' }) })] });
  });

  test('retries non-2xx answers with the same event id until it is delivered', async ({ request, hookedMerchant, receiver }) => {
    receiver.respondWith({ status: 500 }, { status: 503 });
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid);
    const attempts = await receiver.waitFor(hook => hook.body?.event === 'charge.paid', { count: 3, timeoutMs: 15_000 });

    expect(attempts.map(hook => hook.headers['x-webhook-attempt'])).toEqual(['1', '2', '3']);
    expect(new Set(attempts.map(hook => hook.headers['x-webhook-id'])).size).toBe(1);
    expect(new Set(attempts.map(hook => hook.headers['x-webhook-delivery-id'])).size).toBe(1);

    // Entregue, a entrega sai da fila: o estado do outbox prova que não haverá uma quarta tentativa.
    await expect.poll(async () => (await central(request).webhooks(charge.txid)).map(delivery => [delivery.status, delivery.attempts])).toEqual([['delivered', 3]]);
    const [delivery] = await central(request).webhooks(charge.txid);
    expect(delivery!.history.map(attempt => attempt.status_code)).toEqual([500, 503, 204]);
    expect(receiver.received.filter(hook => hook.body?.event === 'charge.paid')).toHaveLength(3);
  });

  test('the central lists a charge webhook history and resends a lost delivery', async ({ request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge();
    await central(request).pay(charge.txid, { webhook: { mode: 'skip' } });

    const [dropped] = await central(request).webhooks(charge.txid);
    expect(dropped).toMatchObject({ event: 'charge.paid', status: 'dropped', attempts: 0, history: [], resent_from: null });

    const resent = await central(request).resend(dropped!.id);
    expect(resent.status()).toBe(201);
    const resentBody = await envelope(resent);
    expect(resentBody).toMatchObject({ code: 'webhook_resent', data: { status: 'pending', resent_from: dropped!.id, webhook_id: dropped!.webhook_id } });
    expect(resentBody.message['pt-br']).toBe('Webhook reenviado. O worker entrega em instantes.');

    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid');
    expect(webhook!.headers['x-webhook-id']).toBe(dropped!.webhook_id);
    await expect.poll(async () => (await central(request).webhooks(charge.txid)).map(delivery => delivery.status).sort()).toEqual(['delivered', 'dropped']);

    const pendingCharge = await integration(request, hookedMerchant.api_key).createCharge();
    await central(request).pay(pendingCharge.txid, { webhook: { delay_seconds: 60 } });
    const [pending] = await central(request).webhooks(pendingCharge.txid);
    const refused = await central(request).resend(pending!.id);
    expect(refused.status()).toBe(409);
    expect((await envelope(refused)).code).toBe('webhook_not_resendable');

    expect((await central(request).resend('not-a-uuid')).status()).toBe(404);
  });

  test('a rotated secret signs the next webhooks', async ({ request, hookedMerchant, receiver }) => {
    const rotated = await envelope(await request.patch(`/api/central/merchants/${hookedMerchant.id}/rotate-webhook-secret`, { data: {} }));
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid);
    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid');

    expect(rotated.data.webhook_secret).not.toBe(hookedMerchant.webhook_secret);
    expect(webhook!.headers['x-signature']).toBe(hmac(rotated.data.webhook_secret, webhook!.rawBody));
  });

  test('a merchant without webhook url still works: reconciliation finds the payment', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const charge = await api.createCharge({ amount: 777 });

    const paid = await envelope(await central(request).pay(charge.txid));

    const received = (await envelope<PaginatedResponse<IPix>>(await api.get(`/api/received?txid=${charge.txid}`))).data;
    expect(received.items.map(pix => pix.e2e_id)).toEqual([paid.data.pix.e2e_id]);
  });
});
