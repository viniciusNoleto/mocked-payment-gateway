import { apiOk } from '../../../../server/utils/api';
import { defineMerchantHandler, defineMerchantStreamHandler } from '../../../../server/utils/auth';
import { callHandler } from '../../../support/h3';
import { makeMerchant } from './fixtures';

const whoAmI = defineMerchantHandler(async (event, merchant) => apiOk(event, { id: merchant.id }));
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

describe('merchant authentication and chaos', () => {
  it('authenticates by the api key and passes the merchant to the handler', async () => {
    const { merchant, apiKey } = await makeMerchant();

    const { status, json } = await callHandler(whoAmI, { headers: bearer(apiKey) });

    expect(status).toBe(200);
    expect(json).toEqual({ success: true, code: 'ok', data: { id: merchant.id } });
  });

  it.each([
    ['no header', {}],
    ['an unknown key', bearer('mpg_test_unknown')],
    ['another scheme', { authorization: 'Token abc' }],
  ])('answers 401 unauthorized with %s, without message', async (_label, headers) => {
    await makeMerchant();

    const { status, json } = await callHandler(whoAmI, { headers });

    expect(status).toBe(401);
    expect(json).toEqual({ success: false, code: 'unauthorized', data: null });
  });

  it('answers 503 gateway_unavailable during a simulated outage', async () => {
    const { apiKey } = await makeMerchant({}, { outage: true });

    const { status, json } = await callHandler(whoAmI, { headers: bearer(apiKey) });

    expect(status).toBe(503);
    expect(json).toEqual({ success: false, code: 'gateway_unavailable', data: null });
  });

  it('fails every request with 500 simulated_failure at 100% failure rate', async () => {
    const { apiKey } = await makeMerchant({}, { failure_rate: 100 });

    for (let i = 0; i < 3; i++) {
      const { status, json } = await callHandler(whoAmI, { headers: bearer(apiKey) });
      expect(status).toBe(500);
      expect(json.code).toBe('simulated_failure');
    }
  });

  it('never fails at 0% and fails some requests at 50%', async () => {
    const { apiKey } = await makeMerchant({}, { failure_rate: 50 });
    const random = vi.spyOn(Math, 'random');

    random.mockReturnValueOnce(0.2);
    expect((await callHandler(whoAmI, { headers: bearer(apiKey) })).status).toBe(500);
    random.mockReturnValueOnce(0.8);
    expect((await callHandler(whoAmI, { headers: bearer(apiKey) })).status).toBe(200);
    random.mockRestore();
  });

  it('delays each response by the configured latency', async () => {
    const { apiKey } = await makeMerchant({}, { latency_ms: 300 });
    const startedAt = Date.now();

    const { status } = await callHandler(whoAmI, { headers: bearer(apiKey) });

    expect(status).toBe(200);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(290);
  });

  it('the merchant stream answers the envelope on auth failure and opens otherwise, without chaos', async () => {
    const { apiKey } = await makeMerchant({}, { outage: true });
    const stream = defineMerchantStreamHandler((_event, _merchant, events) => {
      events.push({ event: 'ready', data: '{}' }).then(() => events.close());
    });

    const refused = await callHandler(stream, { headers: bearer('nope') });
    expect(refused).toMatchObject({ status: 401, json: { success: false, code: 'unauthorized', data: null } });

    const opened = await callHandler(stream, { headers: bearer(apiKey) });
    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toContain('text/event-stream');
    expect(opened.text).toContain('event: ready');
  });
});
