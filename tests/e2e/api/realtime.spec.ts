import { central, envelope, expect, integration, openEventStream, test } from '../support/fixtures';

test.describe('real time (Server-Sent Events)', () => {
  test('the merchant stream needs the api key', async ({ request, baseURL }) => {
    const response = await fetch(`${baseURL}/api/events`);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ success: false, code: 'unauthorized', data: null });
    expect((await request.get('/api/events', { headers: { Authorization: 'Bearer nope' } })).status()).toBe(401);
  });

  test('the merchant stream carries only its own events, in the webhook format', async ({ request, baseURL, merchant }) => {
    const other = await central(request).createMerchant();
    const stream = await openEventStream(`${baseURL}/api/events`, { Authorization: `Bearer ${merchant.api_key}` });

    try {
      expect(stream.response.headers.get('content-type')).toContain('text/event-stream');
      await stream.waitFor(event => event.event === 'ready');

      const api = integration(request, merchant.api_key);
      await integration(request, other.api_key).createCharge();
      const charge = await api.createCharge({ amount: 321 });
      await central(request).pay(charge.txid);
      await api.createCharge().then(created => api.patch(`/api/charges/${created.txid}/cancel`));
      await request.post('/api/central/pix', { data: { merchant_id: merchant.id, amount: 50 } });

      const created = await stream.waitFor(event => event.event === 'charge.created' && event.data.data.txid === charge.txid);
      expect(created.id).toBe(created.data.id);
      expect(created.data).toMatchObject({ event: 'charge.created', merchant: { id: merchant.id, name: merchant.name }, data: { charge: { amount: 321, status: 'pending' } } });

      const paid = await stream.waitFor(event => event.event === 'charge.paid');
      expect(paid.data.data.pix).toMatchObject({ amount: 321 });
      await stream.waitFor(event => event.event === 'charge.cancelled');
      await stream.waitFor(event => event.event === 'pix.received');

      const merchants = new Set(stream.events.filter(event => event.data?.merchant).map(event => event.data.merchant.id));
      expect([...merchants]).toEqual([merchant.id]);
    } finally {
      await stream.close();
      await central(request).deleteMerchant(other.id);
    }
  });

  test('the central stream carries events of every client', async ({ request, baseURL }) => {
    const a = await central(request).createMerchant();
    const b = await central(request).createMerchant();
    const stream = await openEventStream(`${baseURL}/api/central/events`);

    try {
      await stream.waitFor(event => event.event === 'ready');

      const fromA = await central(request).createCharge({ merchant_id: a.id });
      const fromB = await central(request).createCharge({ merchant_id: b.id });
      await request.post(`/api/central/charges/${fromB.txid}/expire`);

      await stream.waitFor(event => event.event === 'charge.created' && event.data.data.txid === fromA.txid);
      await stream.waitFor(event => event.event === 'charge.created' && event.data.data.txid === fromB.txid);
      const expired = await stream.waitFor(event => event.event === 'charge.expired' && event.data.data.txid === fromB.txid);
      expect(expired.data.merchant).toEqual({ id: b.id, name: b.name });
    } finally {
      await stream.close();
      await central(request).deleteMerchant(a.id);
      await central(request).deleteMerchant(b.id);
    }
  });

  test('a real-time event is only sent after the change is committed', async ({ request, baseURL, merchant }) => {
    const stream = await openEventStream(`${baseURL}/api/central/events`);

    try {
      await stream.waitFor(event => event.event === 'ready');
      const charge = await integration(request, merchant.api_key).createCharge();
      await central(request).pay(charge.txid);

      const paid = await stream.waitFor(event => event.event === 'charge.paid' && event.data.data.txid === charge.txid);
      const now = (await envelope(await request.get(`/api/central/charges/${charge.txid}`))).data;
      expect(paid.data.data.charge.status).toBe(now.status);
    } finally {
      await stream.close();
    }
  });
});
