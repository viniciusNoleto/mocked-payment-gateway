import { createError, getRouterParam } from 'h3';
import {
  API_CODE_MESSAGES,
  ApiError,
  apiError,
  apiOk,
  defineApiHandler,
  msg,
  paginationMeta,
  toIso,
} from '../../../server/utils/api';
import { EApiCode } from '#shared/constants/apiCode';
import { SUPPORTED_LOCALES } from '#shared/constants/locale';
import { callHandler } from '../../support/h3';

describe('api envelope', () => {
  it('msg builds a message in every supported locale', () => {
    expect(msg('a', 'b', 'c')).toEqual({ 'pt-br': 'a', 'es-mx': 'b', 'en-us': 'c' });
  });

  it('has a non-empty message in every locale for every code', () => {
    for (const code of Object.values(EApiCode)) {
      const message = API_CODE_MESSAGES[code];
      expect(message, code).toBeDefined();
      for (const locale of SUPPORTED_LOCALES) expect(message[locale], `${code}/${locale}`).toMatch(/\S/);
    }
    expect(Object.keys(API_CODE_MESSAGES).sort()).toEqual(Object.values(EApiCode).sort());
  });

  it('ApiError keeps status, code and data', () => {
    const error = new ApiError(409, EApiCode.TXID_TAKEN, { foo: 1 });

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ status: 409, code: 'txid_taken', data: { foo: 1 }, message: 'txid_taken' });
    expect(new ApiError(404, EApiCode.NOT_FOUND).data).toBeNull();
  });

  it('apiOk and apiError set the status and build the envelope', async () => {
    const ok = await callHandler(defineApiHandler(event => apiOk(event, { a: 1 }, EApiCode.CHARGE_CREATED, 201)));
    const fail = await callHandler(defineApiHandler(event => apiError(event, EApiCode.NOT_FOUND, 404)));
    const defaults = await callHandler(defineApiHandler(event => apiOk(event, null)));

    expect(ok).toMatchObject({ status: 201, json: { success: true, code: 'charge_created', data: { a: 1 } } });
    expect(fail).toMatchObject({ status: 404, json: { success: false, code: 'not_found', data: null } });
    expect(defaults).toMatchObject({ status: 200, json: { success: true, code: 'ok', data: null } });
  });

  describe('defineApiHandler', () => {
    it('answers integration routes without message', async () => {
      const { json } = await callHandler(defineApiHandler(event => apiOk(event, 1)));

      expect(json).toEqual({ success: true, code: 'ok', data: 1 });
    });

    it('adds the translated message when asked (central routes)', async () => {
      const { json } = await callHandler(defineApiHandler(event => apiOk(event, 1, EApiCode.MERCHANT_DELETED), { messages: true }));

      expect(json).toEqual({ success: true, code: 'merchant_deleted', data: 1, message: API_CODE_MESSAGES[EApiCode.MERCHANT_DELETED] });
    });

    it('turns a thrown ApiError into its envelope', async () => {
      const handler = defineApiHandler(() => {
        throw new ApiError(422, EApiCode.VALIDATION_ERROR, { errors: [] });
      });

      expect(await callHandler(handler)).toMatchObject({ status: 422, json: { success: false, code: 'validation_error', data: { errors: [] } } });
      expect((await callHandler(defineApiHandler(() => {
        throw new ApiError(409, EApiCode.TXID_TAKEN);
      }, { messages: true }))).json.message['en-us']).toBe('A charge with this txid already exists.');
    });

    it('maps h3 client errors to invalid_payload, keeping the status', async () => {
      const handler = defineApiHandler(() => {
        throw createError({ statusCode: 413 });
      });

      expect(await callHandler(handler)).toMatchObject({ status: 413, json: { success: false, code: 'invalid_payload', data: null } });
    });

    it('hides unexpected errors behind server_error 500', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const crash = defineApiHandler(() => {
        throw new Error('database exploded');
      });
      const h3Crash = defineApiHandler(() => {
        throw createError({ statusCode: 502 });
      });

      const response = await callHandler(crash);

      expect(response).toMatchObject({ status: 500, json: { success: false, code: 'server_error', data: null } });
      expect(response.text).not.toContain('exploded');
      expect((await callHandler(h3Crash)).status).toBe(500);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it('supports async handlers and route params', async () => {
      const handler = defineApiHandler(async event => apiOk(event, getRouterParam(event, 'txid')));

      expect((await callHandler(handler, { path: '/charges/abc' }, '/charges/:txid')).json.data).toBe('abc');
    });
  });

  it('paginationMeta computes the last page (at least 1)', () => {
    expect(paginationMeta(1, 15, 0)).toEqual({ page: 1, per_page: 15, total: 0, last_page: 1 });
    expect(paginationMeta(2, 15, 31)).toEqual({ page: 2, per_page: 15, total: 31, last_page: 3 });
    expect(paginationMeta(1, 10, 10)).toMatchObject({ last_page: 1 });
  });

  it('toIso converts dates and keeps null', () => {
    expect(toIso(new Date('2026-10-31T12:00:00Z'))).toBe('2026-10-31T12:00:00.000Z');
    expect(toIso(null)).toBeNull();
  });

  it('the catch-all route answers route_not_found', async () => {
    const { default: catchAll } = await import('../../../server/api/[...]');

    expect(await callHandler(catchAll, { path: '/anything' })).toMatchObject({ status: 404, json: { success: false, code: 'route_not_found', data: null } });
  });
});
