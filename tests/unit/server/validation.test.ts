import { z } from 'zod';
import { apiOk, defineApiHandler } from '../../../server/utils/api';
import { amountSchema, assertUuid, paginationQuery, readValidatedJson, readValidatedQuery } from '../../../server/utils/validation';
import { callHandler } from '../../support/h3';

const bodySchema = z.object({
  amount: amountSchema,
  nested: z.object({ name: z.string().min(2) }).optional(),
  paid_at: z.iso.datetime().optional(),
}).refine(body => !body.paid_at || new Date(body.paid_at) <= new Date(), 'paid_at_in_future');

const jsonHandler = defineApiHandler(async event => apiOk(event, await readValidatedJson(event, bodySchema)));
const queryHandler = defineApiHandler(event => apiOk(event, readValidatedQuery(event, z.object(paginationQuery))));

describe('validation', () => {
  describe('readValidatedJson', () => {
    it('returns the parsed body', async () => {
      const { status, json } = await callHandler(jsonHandler, { method: 'POST', body: { amount: 100, nested: { name: 'ok' } } });

      expect(status).toBe(200);
      expect(json.data).toEqual({ amount: 100, nested: { name: 'ok' } });
    });

    it('answers 400 invalid_payload for malformed JSON', async () => {
      const response = await callHandler(jsonHandler, { method: 'POST', body: '{not json' });

      expect(response).toMatchObject({ status: 400, json: { success: false, code: 'invalid_payload', data: null } });
    });

    it('answers 422 with the path and Zod code of each issue', async () => {
      const { status, json } = await callHandler(jsonHandler, { method: 'POST', body: { amount: 1.5, nested: { name: 'x' } } });

      expect(status).toBe(422);
      expect(json.code).toBe('validation_error');
      expect(json.data.errors).toEqual(expect.arrayContaining([{ path: 'amount', code: 'invalid_type' }, { path: 'nested.name', code: 'too_small' }]));
    });

    it('uses the refine message as the code of custom rules', async () => {
      const { json } = await callHandler(jsonHandler, { method: 'POST', body: { amount: 100, paid_at: '2999-01-01T00:00:00Z' } });

      expect(json.data.errors).toEqual([{ path: '', code: 'paid_at_in_future' }]);
    });

    it('validates an empty body as {}', async () => {
      const { json } = await callHandler(jsonHandler, { method: 'POST' });

      expect(json.data.errors).toEqual([{ path: 'amount', code: 'invalid_type' }]);
    });
  });

  describe('readValidatedQuery / paginationQuery', () => {
    it('defaults to page 1 with 15 per page and coerces strings', async () => {
      expect((await callHandler(queryHandler)).json.data).toEqual({ page: 1, per_page: 15 });
      expect((await callHandler(queryHandler, { path: '/?page=3&per_page=100' })).json.data).toEqual({ page: 3, per_page: 100 });
    });

    it('rejects out of range values', async () => {
      const { status, json } = await callHandler(queryHandler, { path: '/?page=0&per_page=101' });

      expect(status).toBe(422);
      expect(json.data.errors).toEqual([{ path: 'page', code: 'too_small' }, { path: 'per_page', code: 'too_big' }]);
    });
  });

  it('amountSchema takes positive integer cents up to R$ 100 milhões', () => {
    expect(amountSchema.safeParse(1).success).toBe(true);
    expect(amountSchema.safeParse(100_000_000_00).success).toBe(true);
    expect(amountSchema.safeParse(0).success).toBe(false);
    expect(amountSchema.safeParse(100_000_000_01).success).toBe(false);
    expect(amountSchema.safeParse(10.5).success).toBe(false);
    expect(amountSchema.safeParse('100').success).toBe(false);
  });

  it('assertUuid passes uuids and throws 404 otherwise', () => {
    const id = '2f1c6d1e-4b2a-4c3d-9e8f-0a1b2c3d4e5f';

    expect(assertUuid(id)).toBe(id);
    expect(() => assertUuid('nope')).toThrow(expect.objectContaining({ status: 404, code: 'not_found' }));
    expect(() => assertUuid(undefined)).toThrow(expect.objectContaining({ status: 404 }));
  });
});
