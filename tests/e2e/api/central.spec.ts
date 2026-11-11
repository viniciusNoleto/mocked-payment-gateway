import type { ICentralCharge } from '#shared/resources/charge/models/Charge';
import type { ICentralMerchant } from '#shared/resources/merchant/models/Merchant';
import type { PaginatedResponse } from '#shared/types/api';
import { central, envelope, expect, integration, test, uniqueName } from '../support/fixtures';

const MISSING = '00000000-0000-4000-8000-000000000000';

test.describe('central: clients', () => {
  test('creates a client and shows the api key only once', async ({ request }) => {
    const name = uniqueName('Loja Central');
    const response = await request.post('/api/central/merchants', {
      data: { name, pix_key: 'loja@example.com', city: 'RECIFE', webhook_url: 'http://127.0.0.1:9/hook', webhook_auth_mode: 'token', webhook_payload_mode: 'minimal' },
    });
    const body = await envelope(response);

    expect(response.status()).toBe(201);
    expect(body.code).toBe('merchant_created');
    expect(body.message).toEqual({
      'pt-br': 'Cliente criado. Guarde a API key: ela não será exibida de novo.',
      'es-mx': 'Cliente creado. Guarda la API key: no se mostrará de nuevo.',
      'en-us': 'Client created. Store the API key: it will not be shown again.',
    });
    expect(body.data).toMatchObject({
      name,
      pix_key: 'loja@example.com',
      city: 'RECIFE',
      webhook_url: 'http://127.0.0.1:9/hook',
      webhook_auth_mode: 'token',
      webhook_payload_mode: 'minimal',
      pending_charges: 0,
      charges_total: 0,
    });
    expect(body.data.api_key).toMatch(/^mpg_test_[A-Za-z0-9]{32}$/);
    expect(body.data.webhook_secret).toMatch(/^whsec_/);

    const fetched = await central(request).getMerchant(body.data.id);
    expect(fetched).not.toHaveProperty('api_key');
    expect(fetched.api_key_prefix).toBe(`${body.data.api_key.slice(0, 13)}…`);
    expect(fetched.webhook_secret).toBe(body.data.webhook_secret);

    await central(request).deleteMerchant(body.data.id);
  });

  test('validates the client fields', async ({ request }) => {
    const response = await request.post('/api/central/merchants', { data: { name: '', city: 'X'.repeat(16), webhook_url: 'ftp://x', webhook_auth_mode: 'basic' } });
    const body = await envelope(response);

    expect(response.status()).toBe(422);
    expect(body.message?.['pt-br']).toBe('Dados inválidos.');
    expect(body.data.errors.map((error: { path: string }) => error.path).sort()).toEqual(['city', 'name', 'webhook_auth_mode', 'webhook_url']);

    // SSRF: metadado de nuvem é recusado no cadastro; localhost continua valendo (o cliente roda na mesma máquina).
    const blocked = await request.post('/api/central/merchants', { data: { name: 'SSRF', webhook_url: 'http://169.254.169.254/latest/meta-data/' } });
    expect(blocked.status()).toBe(422);
    expect((await envelope(blocked)).data.errors).toEqual([{ path: 'webhook_url', code: 'webhook_url_blocked' }]);
    const local = await request.post('/api/central/merchants', { data: { name: uniqueName('Local'), webhook_url: 'http://localhost:8000/hook' } });
    expect(local.status()).toBe(201);
    await request.delete(`/api/central/merchants/${(await envelope(local)).data.id}`);
  });

  test('lists clients with their charge counts, newest first, paginated', async ({ request }) => {
    const gateway = central(request);
    const older = await gateway.createMerchant();
    const newer = await gateway.createMerchant();
    const api = integration(request, newer.api_key);
    await api.createCharge();
    const done = await api.createCharge();
    await api.patch(`/api/charges/${done.txid}/cancel`);

    const list = (await envelope<PaginatedResponse<ICentralMerchant>>(await request.get('/api/central/merchants?per_page=100'))).data;
    const ids = list.items.map(item => item.id);

    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
    expect(list.items.find(item => item.id === newer.id)).toMatchObject({ pending_charges: 1, charges_total: 2 });
    expect(list.items.find(item => item.id === older.id)).toMatchObject({ pending_charges: 0, charges_total: 0 });
    expect(list.meta).toMatchObject({ page: 1, per_page: 100 });

    const single = (await envelope<PaginatedResponse<ICentralMerchant>>(await request.get('/api/central/merchants?per_page=1&page=1'))).data;
    expect(single.items).toHaveLength(1);
    expect(single.meta.last_page).toBe(single.meta.total);

    await gateway.deleteMerchant(older.id);
    await gateway.deleteMerchant(newer.id);
  });

  test('updates a client, partially', async ({ request, merchant }) => {
    const response = await request.put(`/api/central/merchants/${merchant.id}`, { data: { name: 'Nome Novo', webhook_url: null, city: 'BELEM' } });
    const body = await envelope<ICentralMerchant>(response);

    expect(response.status()).toBe(200);
    expect(body.code).toBe('merchant_updated');
    expect(body.data).toMatchObject({ name: 'Nome Novo', webhook_url: null, city: 'BELEM', pix_key: merchant.pix_key });

    const invalid = await request.put(`/api/central/merchants/${merchant.id}`, { data: { webhook_payload_mode: 'huge' } });
    expect(invalid.status()).toBe(422);
  });

  test('rotating the api key invalidates the previous one', async ({ request, merchant }) => {
    const response = await request.patch(`/api/central/merchants/${merchant.id}/rotate-api-key`, { data: {} });
    const body = await envelope(response);

    expect(body).toMatchObject({ success: true, code: 'api_key_rotated' });
    expect(body.data.api_key).not.toBe(merchant.api_key);
    expect(body.data.api_key_prefix).toBe(`${body.data.api_key.slice(0, 13)}…`);

    expect((await integration(request, merchant.api_key).get('/api/me')).status()).toBe(401);
    expect((await integration(request, body.data.api_key).get('/api/me')).status()).toBe(200);
  });

  test('rotates the webhook secret', async ({ request, merchant }) => {
    const body = await envelope(await request.patch(`/api/central/merchants/${merchant.id}/rotate-webhook-secret`, { data: {} }));

    expect(body.code).toBe('webhook_secret_rotated');
    expect(body.data.webhook_secret).toMatch(/^whsec_/);
    expect((await central(request).getMerchant(merchant.id)).webhook_secret).toBe(body.data.webhook_secret);
  });

  test('deletes a client with its charges', async ({ request }) => {
    const gateway = central(request);
    const doomed = await gateway.createMerchant();
    const charge = await integration(request, doomed.api_key).createCharge();

    const deleted = await gateway.deleteMerchant(doomed.id);
    expect(deleted.status()).toBe(200);
    expect(await envelope(deleted)).toMatchObject({ success: true, code: 'merchant_deleted', data: null });

    expect((await request.get(`/api/central/merchants/${doomed.id}`)).status()).toBe(404);
    expect((await request.get(`/api/central/charges/${charge.txid}`)).status()).toBe(404);
    expect((await integration(request, doomed.api_key).get('/api/me')).status()).toBe(401);
  });

  test('answers 404 for unknown or malformed client ids on every route', async ({ request }) => {
    const calls = [
      request.get(`/api/central/merchants/${MISSING}`),
      request.put(`/api/central/merchants/${MISSING}`, { data: { name: 'x' } }),
      request.delete(`/api/central/merchants/${MISSING}`),
      request.patch(`/api/central/merchants/${MISSING}/rotate-api-key`, { data: {} }),
      request.patch(`/api/central/merchants/${MISSING}/rotate-webhook-secret`, { data: {} }),
      request.put(`/api/central/merchants/${MISSING}/simulation`, { data: { outage: true } }),
      request.get('/api/central/merchants/not-a-uuid'),
    ];

    for (const response of await Promise.all(calls)) {
      expect(response.status()).toBe(404);
      expect(await envelope(response)).toMatchObject({ success: false, code: 'not_found', message: { 'pt-br': 'Registro não encontrado.' } });
    }
  });
});

test.describe('central: charges', () => {
  test('creates a test charge for a client, with auto-pay', async ({ request, merchant }) => {
    const response = await request.post('/api/central/charges', { data: { merchant_id: merchant.id, amount: 1234, expires_in: 60, description: 'Teste', auto_pay_after_seconds: 1 } });
    const body = await envelope<ICentralCharge>(response);

    expect(response.status()).toBe(201);
    expect(body.code).toBe('charge_created');
    expect(body.data).toMatchObject({ amount: 1234, expires_in: 60, description: 'Teste', status: 'pending', merchant: { id: merchant.id, name: merchant.name } });
    expect(body.data.auto_pay_at).not.toBeNull();

    await expect.poll(async () => (await central(request).getCharge(body.data.txid)).status, { timeout: 10_000 }).toBe('paid');

    const invalid = await request.post('/api/central/charges', { data: { merchant_id: 'x', amount: -1 } });
    expect(invalid.status()).toBe(422);
    expect((await request.post('/api/central/charges', { data: { merchant_id: MISSING, amount: 100 } })).status()).toBe(404);
  });

  test('lists every client charge with filters, and reads one', async ({ request }) => {
    const gateway = central(request);
    const a = await gateway.createMerchant();
    const b = await gateway.createMerchant();
    const fromA = await gateway.createCharge({ merchant_id: a.id });
    const fromB = await gateway.createCharge({ merchant_id: b.id });
    await gateway.pay(fromB.txid);

    const onlyA = (await envelope<PaginatedResponse<ICentralCharge>>(await request.get(`/api/central/charges?merchant_id=${a.id}`))).data;
    expect(onlyA.items.map(charge => charge.txid)).toEqual([fromA.txid]);
    expect(onlyA.items[0]!.merchant).toEqual({ id: a.id, name: a.name });

    const detailB = await central(request).getCharge(fromB.txid);
    expect(detailB.pix).toMatchObject({ txid: fromB.txid, amount: fromB.amount, charge_id: fromB.id });
    expect((await central(request).getCharge(fromA.txid)).pix).toBeNull();

    const paidB = (await envelope<PaginatedResponse<ICentralCharge>>(await request.get(`/api/central/charges?merchant_id=${b.id}&status=paid`))).data;
    expect(paidB.items.map(charge => charge.txid)).toEqual([fromB.txid]);

    const all = (await envelope<PaginatedResponse<ICentralCharge>>(await request.get('/api/central/charges?per_page=100'))).data;
    expect(all.items.map(charge => charge.txid)).toEqual(expect.arrayContaining([fromA.txid, fromB.txid]));

    const one = await envelope<ICentralCharge>(await request.get(`/api/central/charges/${fromA.txid}`));
    expect(one).toMatchObject({ success: true, code: 'ok', data: { txid: fromA.txid, merchant: { id: a.id } } });
    expect(one.message?.['en-us']).toBe('Operation completed successfully.');

    expect((await request.get('/api/central/charges/unknown')).status()).toBe(404);
    expect((await request.get('/api/central/charges?merchant_id=nope')).status()).toBe(422);

    await gateway.deleteMerchant(a.id);
    await gateway.deleteMerchant(b.id);
  });

  test('counts charges by status and sums what is pending', async ({ request, merchant }) => {
    const gateway = central(request);
    await gateway.createCharge({ merchant_id: merchant.id, amount: 1000 });
    await gateway.createCharge({ merchant_id: merchant.id, amount: 500 });
    const paid = await gateway.createCharge({ merchant_id: merchant.id, amount: 200 });
    await gateway.pay(paid.txid);
    const cancelled = await gateway.createCharge({ merchant_id: merchant.id });
    await request.post(`/api/central/charges/${cancelled.txid}/cancel`);
    const expired = await gateway.createCharge({ merchant_id: merchant.id });
    await request.post(`/api/central/charges/${expired.txid}/expire`);

    const stats = await envelope(await request.get(`/api/central/charges/stats?merchant_id=${merchant.id}`));
    expect(stats.data).toEqual({ counts: { pending: 2, paid: 1, expired: 1, cancelled: 1 }, pending_amount: 1500 });

    const global = await envelope(await request.get('/api/central/charges/stats'));
    expect(global.data.counts.pending).toBeGreaterThanOrEqual(2);
    expect((await request.get('/api/central/charges/stats?merchant_id=x')).status()).toBe(422);
  });

  test('sends a Pix without charge to a client', async ({ request, merchant }) => {
    const response = await request.post('/api/central/pix', { data: { merchant_id: merchant.id, amount: 990, info_payer: 'oi', webhook: { mode: 'skip' } } });
    const body = await envelope(response);

    expect(response.status()).toBe(201);
    expect(body.code).toBe('pix_received');
    expect(body.data).toMatchObject({ amount: 990, txid: null, charge_id: null, info_payer: 'oi' });

    expect((await request.post('/api/central/pix', { data: { merchant_id: merchant.id, amount: 0 } })).status()).toBe(422);
    expect((await request.post('/api/central/pix', { data: { merchant_id: MISSING, amount: 100 } })).status()).toBe(404);
  });

  test('unknown central routes still answer the envelope', async ({ request }) => {
    const response = await request.get('/api/central/nope');

    expect(response.status()).toBe(404);
    expect((await envelope(response)).code).toBe('route_not_found');
  });
});
