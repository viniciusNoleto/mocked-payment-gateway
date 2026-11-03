import { getBearerToken, defineCentralHandler, defineCentralStreamHandler } from '../../../server/utils/auth';
import { API_CODE_MESSAGES, apiOk } from '../../../server/utils/api';
import { defineEventHandler } from 'h3';
import { EApiCode } from '#shared/constants/apiCode';
import { runtimeConfig } from '../../support/nitro';
import { callHandler } from '../../support/h3';

const tokenEcho = defineEventHandler(event => ({ token: getBearerToken(event) }));

describe('auth helpers', () => {
  it.each([
    [{ authorization: 'Bearer mpg_test_x' }, 'mpg_test_x'],
    [{ authorization: 'Bearer   spaced  ' }, 'spaced'],
    [{ authorization: 'Bearer ' }, null],
    [{ authorization: 'Basic abc' }, null],
    [{}, null],
  ])('getBearerToken(%j) → %s', async (headers, expected) => {
    expect((await callHandler(tokenEcho, { headers })).json.token).toBe(expected);
  });

  describe('defineCentralHandler', () => {
    const handler = defineCentralHandler(async event => apiOk(event, 'central'));

    it('answers with code and translated message when the central is on', async () => {
      const { status, json } = await callHandler(handler);

      expect(status).toBe(200);
      expect(json).toEqual({ success: true, code: 'ok', data: 'central', message: API_CODE_MESSAGES[EApiCode.OK] });
    });

    it('answers 403 central_disabled when NUXT_CENTRAL_ENABLED is off', async () => {
      runtimeConfig.centralEnabled = false;

      const { status, json } = await callHandler(handler);

      expect(status).toBe(403);
      expect(json).toEqual({ success: false, code: 'central_disabled', data: null, message: API_CODE_MESSAGES[EApiCode.CENTRAL_DISABLED] });
    });
  });

  describe('defineCentralStreamHandler', () => {
    it('refuses with the envelope when the central is off', async () => {
      runtimeConfig.centralEnabled = false;
      const start = vi.fn();

      const { status, json } = await callHandler(defineCentralStreamHandler(start));

      expect(status).toBe(403);
      expect(json).toMatchObject({ success: false, code: 'central_disabled', message: API_CODE_MESSAGES[EApiCode.CENTRAL_DISABLED] });
      expect(start).not.toHaveBeenCalled();
    });

    it('opens an event stream when the central is on', async () => {
      const handler = defineCentralStreamHandler((_event, stream) => {
        stream.push({ event: 'ready', data: '{}' }).then(() => stream.close());
      });

      const { status, headers, text } = await callHandler(handler);

      expect(status).toBe(200);
      expect(headers.get('content-type')).toContain('text/event-stream');
      expect(text).toContain('event: ready');
    });
  });
});
