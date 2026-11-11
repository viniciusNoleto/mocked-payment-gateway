import type { ICharge, IChargeLocation } from '#shared/resources/charge/models/Charge';
import type { IPix } from '#shared/resources/pix/models/Pix';
import type { PaginatedResponse } from '#shared/types/api';
import { central, envelope, expect, integration, test } from '../support/fixtures';

test.describe('integration API: service', () => {
  test('health answers ok with the database, the worker and the realtime listener up', async ({ request }) => {
    // Logo após subir, o worker pode não ter fechado a primeira rodada ainda.
    await expect.poll(async () => (await envelope(await request.get('/api/health'))).data.checks.worker.last_tick_at).not.toBeNull();
    const response = await request.get('/api/health');
    const body = await envelope(response);

    expect(response.status()).toBe(200);
    expect(body).toMatchObject({
      success: true,
      code: 'ok',
      data: { status: 'ok', checks: { database: 'ok', realtime: 'ok', worker: { status: 'ok', last_errors: [] } } },
    });
    expect(Date.parse(body.data.time)).not.toBeNaN();
  });

  test('unknown api routes answer route_not_found, without message', async ({ request }) => {
    const response = await request.get('/api/does-not-exist');

    expect(response.status()).toBe(404);
    expect(await envelope(response)).toEqual({ success: false, code: 'route_not_found', data: null });
  });

  test('simulation is not part of the integration API', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);

    for (const path of ['/api/simulate/settings', '/api/simulate', '/api/webhook']) {
      expect((await api.get(path)).status(), path).toBe(404);
    }
  });
});

test.describe('integration API: authentication', () => {
  for (const [label, headers] of [
    ['without credentials', {}],
    ['with an unknown key', { Authorization: 'Bearer mpg_test_nope' }],
    ['with another scheme', { Authorization: 'Basic abc' }],
  ] as const) {
    test(`answers 401 ${label}`, async ({ request }) => {
      for (const path of ['/api/me', '/api/charges', '/api/received']) {
        const response = await request.get(path, { headers });
        expect(response.status()).toBe(401);
        expect(await envelope(response)).toEqual({ success: false, code: 'unauthorized', data: null });
      }
    });
  }

  test('GET /api/me returns the key owner without credentials nor scenarios', async ({ request, merchant }) => {
    const response = await integration(request, merchant.api_key).get('/api/me');
    const body = await envelope(response);

    expect(response.status()).toBe(200);
    expect(body).not.toHaveProperty('message');
    expect(body.data).toMatchObject({ id: merchant.id, name: merchant.name, api_key_prefix: merchant.api_key.slice(0, 13) + '…' });
    for (const secret of ['webhook_secret', 'simulation_settings', 'api_key', 'api_key_hash']) expect(body.data).not.toHaveProperty(secret);
  });
});

test.describe('integration API: charges', () => {
  test('creates a pending charge with a BR Code and a public location', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);

    const response = await api.post('/api/charges', {
      amount: 4990,
      expires_in: 600,
      description: 'Pedido 1042',
      external_reference: '1042',
      payer: { name: 'Maria Souza', document: '52998224725' },
      metadata: { channel: 'checkout' },
    });
    const body = await envelope<ICharge>(response);

    expect(response.status()).toBe(201);
    expect(body.code).toBe('charge_created');
    expect(body).not.toHaveProperty('message');
    expect(body.data).toMatchObject({
      amount: 4990,
      status: 'pending',
      description: 'Pedido 1042',
      external_reference: '1042',
      payer: { name: 'Maria Souza', document: '52998224725' },
      metadata: { channel: 'checkout' },
      expires_in: 600,
      paid_at: null,
      e2e_id: null,
      confirmed_by: null,
    });
    expect(body.data.txid).toMatch(/^[a-zA-Z0-9]{26,35}$/);
    expect(body.data.qr_code).toMatch(/^000201/);
    expect(body.data.qr_code).toContain(`/api/qr/${body.data.location_id}`);
    expect(body.data).not.toHaveProperty('qr_code_image');
    // created_at vem do relógio do Postgres e expires_at do Node: alguns ms de diferença.
    expect(Math.abs(Date.parse(body.data.expires_at) - Date.parse(body.data.created_at) - 600_000)).toBeLessThan(1000);

    const location = await request.get(`/api/qr/${body.data.location_id}`);
    expect(location.status()).toBe(200);
    expect((await envelope<IChargeLocation>(location)).data).toEqual({
      location_id: body.data.location_id,
      txid: body.data.txid,
      amount: 4990,
      status: 'pending',
      description: 'Pedido 1042',
      merchant_name: merchant.name,
      pix_key: merchant.pix_key,
      expires_at: body.data.expires_at,
    });
  });

  test('the QR location answers 404 for unknown or malformed ids', async ({ request }) => {
    expect((await request.get('/api/qr/00000000-0000-4000-8000-000000000000')).status()).toBe(404);
    expect(await envelope(await request.get('/api/qr/not-a-uuid'))).toEqual({ success: false, code: 'not_found', data: null });
  });

  test('validates the body with field paths and codes', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);

    const response = await api.post('/api/charges', { amount: 0, expires_in: 999_999_999, txid: 'short', payer: { document: '123' }, description: 'x'.repeat(141) });
    const body = await envelope(response);

    expect(response.status()).toBe(422);
    expect(body.code).toBe('validation_error');
    expect(body.data.errors).toEqual(expect.arrayContaining([
      { path: 'amount', code: 'too_small' },
      { path: 'expires_in', code: 'too_big' },
      { path: 'txid', code: 'invalid_format' },
      { path: 'payer.document', code: 'invalid_format' },
      { path: 'description', code: 'too_big' },
    ]));

    const malformed = await request.post('/api/charges', { headers: { Authorization: `Bearer ${merchant.api_key}`, 'Content-Type': 'application/json' }, data: Buffer.from('{oops') });
    expect(malformed.status()).toBe(400);
    expect((await envelope(malformed)).code).toBe('invalid_payload');
  });

  test('replays the original charge for the same Idempotency-Key', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const created = await api.createCharge({ amount: 5000 }, { 'Idempotency-Key': 'order-1' });

    const replay = await api.post('/api/charges', { amount: 5000 }, { 'Idempotency-Key': 'order-1' });
    const replayBody = await envelope<ICharge>(replay);

    expect(replay.status()).toBe(200);
    expect(replayBody.code).toBe('charge_replayed');
    expect(replayBody.data).toEqual(created);

    // Mesma chave com outro corpo: a chave foi reaproveitada por engano, e isso não pode virar sucesso.
    const mismatch = await api.post('/api/charges', { amount: 9999 }, { 'Idempotency-Key': 'order-1' });
    expect(mismatch.status()).toBe(422);
    expect(await envelope(mismatch)).toEqual({ success: false, code: 'idempotency_key_mismatch', data: null });

    const tooLong = await api.post('/api/charges', { amount: 100 }, { 'Idempotency-Key': 'k'.repeat(256) });
    expect(tooLong.status()).toBe(422);
    expect((await envelope(tooLong)).code).toBe('invalid_payload');
  });

  test('accepts a custom txid and refuses it twice', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const txid = `E2E${Date.now()}${'x'.repeat(14)}`.slice(0, 30);

    expect((await api.createCharge({ txid })).txid).toBe(txid);

    const again = await api.post('/api/charges', { amount: 100, txid });
    expect(again.status()).toBe(409);
    expect(await envelope(again)).toEqual({ success: false, code: 'txid_taken', data: null });
  });

  test('lists with filters and pagination, only the own charges', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const other = await central(request).createMerchant();
    await integration(request, other.api_key).createCharge();

    const first = await api.createCharge({ external_reference: 'ref-a' });
    const second = await api.createCharge({ external_reference: 'ref-b' });
    const third = await api.createCharge({ external_reference: 'ref-c' });
    await api.patch(`/api/charges/${second.txid}/cancel`);

    const all = (await envelope<PaginatedResponse<ICharge>>(await api.get('/api/charges'))).data;
    expect(all.items.map(charge => charge.txid)).toEqual([third.txid, second.txid, first.txid]);
    expect(all.meta).toEqual({ page: 1, per_page: 15, total: 3, last_page: 1 });

    const pending = (await envelope<PaginatedResponse<ICharge>>(await api.get('/api/charges?status=pending'))).data;
    expect(pending.items.map(charge => charge.txid)).toEqual([third.txid, first.txid]);

    const byReference = (await envelope<PaginatedResponse<ICharge>>(await api.get('/api/charges?external_reference=ref-b'))).data;
    expect(byReference.items.map(charge => charge.status)).toEqual(['cancelled']);

    const page = (await envelope<PaginatedResponse<ICharge>>(await api.get('/api/charges?per_page=2&page=2'))).data;
    expect(page.items.map(charge => charge.txid)).toEqual([first.txid]);
    expect(page.meta).toEqual({ page: 2, per_page: 2, total: 3, last_page: 2 });

    const future = encodeURIComponent(new Date(Date.now() + 60_000).toISOString());
    expect((await envelope<PaginatedResponse<ICharge>>(await api.get(`/api/charges?from=${future}`))).data.meta.total).toBe(0);
    expect((await envelope<PaginatedResponse<ICharge>>(await api.get(`/api/charges?to=${future}`))).data.meta.total).toBe(3);

    const invalid = await api.get('/api/charges?status=lost&per_page=500');
    expect(invalid.status()).toBe(422);
    expect((await envelope(invalid)).data.errors.map((error: { path: string }) => error.path).sort()).toEqual(['per_page', 'status']);

    await central(request).deleteMerchant(other.id);
  });

  test('gets one charge, only for its owner', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const other = await central(request).createMerchant();
    const charge = await api.createCharge();

    const own = await api.get(`/api/charges/${charge.txid}`);
    expect(own.status()).toBe(200);
    expect((await envelope<ICharge>(own)).data).toEqual(charge);

    const foreign = await integration(request, other.api_key).get(`/api/charges/${charge.txid}`);
    expect(foreign.status()).toBe(404);
    expect((await envelope(foreign)).code).toBe('not_found');

    await central(request).deleteMerchant(other.id);
  });

  test('cancels a pending charge, once', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const charge = await api.createCharge();

    const cancelled = await api.patch(`/api/charges/${charge.txid}/cancel`);
    const body = await envelope<ICharge>(cancelled);
    expect(cancelled.status()).toBe(200);
    expect(body.code).toBe('charge_cancelled');
    expect(body.data.status).toBe('cancelled');
    expect(body.data.cancelled_at).not.toBeNull();

    const again = await api.patch(`/api/charges/${charge.txid}/cancel`);
    expect(again.status()).toBe(409);
    expect((await envelope(again)).code).toBe('charge_not_pending');

    expect((await api.patch('/api/charges/unknown/cancel')).status()).toBe(404);
  });
});

test.describe('integration API: received Pix', () => {
  test('lists the Pix of the period and reads one by e2e_id', async ({ request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const gateway = central(request);
    const charge = await api.createCharge({ amount: 1500 });
    const paid = await envelope(await gateway.pay(charge.txid));
    const looseResponse = await request.post('/api/central/pix', { data: { merchant_id: merchant.id, amount: 300, info_payer: 'presente' } });
    const loose = (await envelope<IPix>(looseResponse)).data;

    const all = (await envelope<PaginatedResponse<IPix>>(await api.get('/api/received'))).data;
    expect(all.items.map(pix => pix.e2e_id).sort()).toEqual([paid.data.pix.e2e_id, loose.e2e_id].sort());

    const byTxid = (await envelope<PaginatedResponse<IPix>>(await api.get(`/api/received?txid=${charge.txid}`))).data;
    expect(byTxid.items).toEqual([expect.objectContaining({ txid: charge.txid, amount: 1500, charge_id: charge.id })]);

    const withoutCharge = (await envelope<PaginatedResponse<IPix>>(await api.get('/api/received?with_charge=false'))).data;
    expect(withoutCharge.items.map(pix => pix.e2e_id)).toEqual([loose.e2e_id]);
    const withCharge = (await envelope<PaginatedResponse<IPix>>(await api.get('/api/received?with_charge=true'))).data;
    expect(withCharge.items.map(pix => pix.e2e_id)).toEqual([paid.data.pix.e2e_id]);

    const yesterday = encodeURIComponent(new Date(Date.now() - 86_400_000).toISOString());
    expect((await envelope<PaginatedResponse<IPix>>(await api.get(`/api/received?to=${yesterday}`))).data.meta.total).toBe(0);

    const one = await api.get(`/api/received/${loose.e2e_id}`);
    expect(one.status()).toBe(200);
    expect((await envelope<IPix>(one)).data).toMatchObject({ e2e_id: loose.e2e_id, txid: null, charge_id: null, amount: 300, info_payer: 'presente' });

    expect((await api.get('/api/received/E00000000000000000000000000000000')).status()).toBe(404);
    expect((await api.get('/api/received?with_charge=maybe')).status()).toBe(422);
  });
});
