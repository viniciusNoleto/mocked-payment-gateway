import type { ICharge } from '#shared/resources/charge/models/Charge';
import type { IPix } from '#shared/resources/pix/models/Pix';
import type { PaginatedResponse } from '#shared/types/api';
import { central, envelope, expect, integration, test } from '../support/fixtures';

test.describe('simulation per charge (central)', () => {
  test('pays the exact amount, with the given payer, only once', async ({ request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge({ amount: 4321 });

    const response = await central(request).pay(charge.txid, { payer: { name: 'Ana Paga', document: '52998224725', ispb: '60746948' } });
    const body = await envelope(response);

    expect(response.status()).toBe(200);
    expect(body.code).toBe('charge_paid');
    expect(body.message?.['pt-br']).toBe('Pagamento registrado.');
    expect(body.data.charge).toMatchObject({ txid: charge.txid, status: 'paid', merchant: { id: merchant.id, name: merchant.name } });
    expect(body.data.pix).toMatchObject({ amount: 4321, txid: charge.txid, payer: { name: 'Ana Paga', document: '52998224725', ispb: '60746948', bank_name: 'Banco Bradesco S.A.' } });
    expect(body.data.pix.e2e_id).toMatch(/^E60746948\d{12}[a-zA-Z0-9]{11}$/);

    const again = await central(request).pay(charge.txid);
    expect(again.status()).toBe(409);
    expect((await envelope(again)).code).toBe('charge_already_paid');
  });

  test('refuses to pay cancelled or expired charges and validates the body', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const cancelled = await api.createCharge();
    await api.patch(`/api/charges/${cancelled.txid}/cancel`);

    const refused = await central(request).pay(cancelled.txid);
    expect(refused.status()).toBe(409);
    expect((await envelope(refused)).code).toBe('charge_not_payable');

    const invalid = await central(request).pay(cancelled.txid, { webhook: { mode: 'later', duplicates: 99 }, payer: { ispb: '1' } });
    expect(invalid.status()).toBe(422);
    expect((await envelope(invalid)).data.errors.map((error: { path: string }) => error.path).sort()).toEqual(['payer.ispb', 'webhook.duplicates', 'webhook.mode']);

    expect((await central(request).pay('unknown')).status()).toBe(404);
  });

  test('loses the webhook (skip): only reconciliation finds the payment', async ({ request, hookedMerchant, receiver }) => {
    const api = integration(request, hookedMerchant.api_key);
    const charge = await api.createCharge();

    const paid = await envelope(await central(request).pay(charge.txid, { webhook: { mode: 'skip' } }));

    // A entrega nasce `dropped` na mesma transação do pagamento e o worker nunca a reserva: não há o que esperar.
    expect((await central(request).webhooks(charge.txid)).map(delivery => delivery.status)).toEqual(['dropped']);
    expect(receiver.received).toEqual([]);
    const reconciled = (await envelope<PaginatedResponse<IPix>>(await api.get(`/api/received?txid=${charge.txid}`))).data;
    expect(reconciled.items.map(pix => pix.e2e_id)).toEqual([paid.data.pix.e2e_id]);
  });

  test('delays the webhook by delay_seconds', async ({ request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid, { webhook: { delay_seconds: 2 } });

    // O atraso é o agendamento gravado, não o relógio do teste: a primeira tentativa fica para depois de 2 s.
    const [scheduled] = await central(request).webhooks(charge.txid);
    expect(Date.parse(scheduled!.next_attempt_at!) - Date.parse(scheduled!.created_at)).toBeGreaterThanOrEqual(2000);

    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid');
    expect(Date.parse(String(webhook!.headers['x-webhook-timestamp']))).toBeGreaterThanOrEqual(Date.parse(scheduled!.next_attempt_at!));
  });

  test('duplicates the webhook with the same X-Webhook-Id', async ({ request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid, { webhook: { duplicates: 2 } });
    const copies = await receiver.waitFor(hook => hook.body?.event === 'charge.paid', { count: 3 });

    expect(new Set(copies.map(hook => hook.headers['x-webhook-id'])).size).toBe(1);
    expect(new Set(copies.map(hook => hook.headers['x-webhook-delivery-id'])).size).toBe(3);
  });

  test('expires and cancels a pending charge, once', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const toExpire = await api.createCharge();
    const toCancel = await api.createCharge();

    const expired = await envelope(await request.post(`/api/central/charges/${toExpire.txid}/expire`));
    expect(expired).toMatchObject({ success: true, code: 'charge_expired', data: { status: 'expired', merchant: { id: merchant.id } } });
    expect((await request.post(`/api/central/charges/${toExpire.txid}/expire`)).status()).toBe(409);

    const cancelled = await envelope(await request.post(`/api/central/charges/${toCancel.txid}/cancel`));
    expect(cancelled).toMatchObject({ success: true, code: 'charge_cancelled', data: { status: 'cancelled' } });
    const again = await request.post(`/api/central/charges/${toCancel.txid}/cancel`);
    expect(again.status()).toBe(409);
    expect((await envelope(again)).message?.['en-us']).toBe('The charge is not pending.');

    expect((await request.post('/api/central/charges/unknown/expire')).status()).toBe(404);
    expect((await request.post('/api/central/charges/unknown/cancel')).status()).toBe(404);
  });
});

test.describe('simulation per client (scenarios)', () => {
  test('outage: every integration route answers 503 until it is turned off', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    await central(request).simulate(merchant.id, { outage: true });

    for (const response of [await api.get('/api/me'), await api.get('/api/charges'), await api.post('/api/charges', { amount: 100 }), await api.get('/api/received')]) {
      expect(response.status()).toBe(503);
      expect(await envelope(response)).toEqual({ success: false, code: 'gateway_unavailable', data: null });
    }

    await central(request).simulate(merchant.id, { outage: false });
    expect((await api.get('/api/charges')).status()).toBe(200);
  });

  test('failure_rate 100 fails every request with simulated_failure', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    await central(request).simulate(merchant.id, { failure_rate: 100 });

    for (let i = 0; i < 3; i++) {
      const response = await api.get('/api/me');
      expect(response.status()).toBe(500);
      expect((await envelope(response)).code).toBe('simulated_failure');
    }
  });

  test('latency_ms delays every response', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    await central(request).simulate(merchant.id, { latency_ms: 600 });

    const startedAt = Date.now();
    expect((await api.get('/api/me')).status()).toBe(200);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(600);
  });

  test('the central is never affected by the client chaos', async ({ request, merchant }) => {
    await central(request).simulate(merchant.id, { outage: true, failure_rate: 100 });

    expect((await request.get(`/api/central/merchants/${merchant.id}`)).status()).toBe(200);
    const created = await central(request).createCharge({ merchant_id: merchant.id });
    expect((await central(request).pay(created.txid)).status()).toBe(200);
  });

  test('webhook_drop loses every webhook', async ({ request, hookedMerchant, receiver }) => {
    await central(request).simulate(hookedMerchant.id, { webhook_drop: true });
    const charge = await integration(request, hookedMerchant.api_key).createCharge();

    await central(request).pay(charge.txid);

    expect((await central(request).webhooks(charge.txid)).map(delivery => delivery.status)).toEqual(['dropped']);
    expect(receiver.received).toEqual([]);
  });

  test('webhook_delay_seconds and webhook_duplicates apply to every webhook', async ({ request, hookedMerchant, receiver }) => {
    await central(request).simulate(hookedMerchant.id, { webhook_delay_seconds: 1, webhook_duplicates: 1 });
    const charge = await integration(request, hookedMerchant.api_key).createCharge();
    const startedAt = Date.now();

    await central(request).pay(charge.txid);
    const copies = await receiver.waitFor(hook => hook.body?.event === 'charge.paid', { count: 2 });

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1000);
    expect(copies[0]!.headers['x-webhook-id']).toBe(copies[1]!.headers['x-webhook-id']);
  });

  test('auto_pay_after_seconds pays new charges by itself', async ({ request, hookedMerchant, receiver }) => {
    await central(request).simulate(hookedMerchant.id, { auto_pay_after_seconds: 1 });
    const api = integration(request, hookedMerchant.api_key);

    const charge = await api.createCharge({ amount: 700 });
    expect(charge.auto_pay_at).not.toBeNull();

    const [webhook] = await receiver.waitFor(hook => hook.body?.event === 'charge.paid' && hook.body.data.txid === charge.txid);
    expect(webhook!.body.data.charge.confirmed_by).toBe('auto_pay');
    expect((await envelope<ICharge>(await api.get(`/api/charges/${charge.txid}`))).data.status).toBe('paid');

    await central(request).simulate(hookedMerchant.id, { auto_pay_after_seconds: null });
    expect((await api.createCharge()).auto_pay_at).toBeNull();
  });

  test('merges partial updates and validates them', async ({ request, merchant }) => {
    await central(request).simulate(merchant.id, { latency_ms: 10 });
    await central(request).simulate(merchant.id, { webhook_duplicates: 2 });

    expect((await central(request).getMerchant(merchant.id)).simulation_settings).toEqual({
      outage: false,
      latency_ms: 10,
      failure_rate: 0,
      webhook_drop: false,
      webhook_delay_seconds: 0,
      webhook_duplicates: 2,
      auto_pay_after_seconds: null,
    });

    const invalid = await request.put(`/api/central/merchants/${merchant.id}/simulation`, { data: { failure_rate: 101, latency_ms: -1 } });
    expect(invalid.status()).toBe(422);
    expect((await envelope(invalid)).data.errors.map((error: { path: string }) => error.path).sort()).toEqual(['failure_rate', 'latency_ms']);
  });
});
