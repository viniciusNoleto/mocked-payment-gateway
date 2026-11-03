import { appClient } from '~/utils/appClient';

const fetchRaw = vi.fn();
vi.stubGlobal('$fetch', { raw: fetchRaw });

const ok = { success: true, code: 'ok', data: { a: 1 }, message: { 'pt-br': 'ok', 'es-mx': 'ok', 'en-us': 'ok' } };
const failure = { success: false, code: 'not_found', data: null, message: { 'pt-br': 'x', 'es-mx': 'x', 'en-us': 'x' } };

describe('appClient', () => {
  beforeEach(() => fetchRaw.mockReset());

  it('resolves with the envelope when success is true', async () => {
    fetchRaw.mockResolvedValue({ _data: ok });

    await expect(appClient.get('/api/central/x')).resolves.toEqual(ok);
  });

  it('rejects with the error envelope otherwise, without throwing on HTTP errors', async () => {
    fetchRaw.mockResolvedValue({ _data: failure });

    await expect(appClient.get('/api/central/x')).rejects.toEqual(failure);
    expect(fetchRaw.mock.calls[0]![1]).toMatchObject({ ignoreResponseError: true });
  });

  it('rejects with a translated network error when the request fails or has no body', async () => {
    fetchRaw.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(appClient.get('/x')).rejects.toMatchObject({ success: false, code: 'server_error', data: null, message: { 'pt-br': 'Não foi possível conectar ao gateway.' } });

    fetchRaw.mockResolvedValueOnce({ _data: undefined });
    await expect(appClient.get('/x')).rejects.toMatchObject({ code: 'server_error' });
  });

  it('sends each verb with its body, headers and signal', async () => {
    fetchRaw.mockResolvedValue({ _data: ok });
    const signal = new AbortController().signal;

    await appClient.get('/g', { signal });
    await appClient.post('/p', { body: { a: 1 }, headers: { 'X-A': '1' }, signal });
    await appClient.put('/u', { body: { b: 2 } });
    await appClient.patch('/pa', { body: {} });
    await appClient.delete('/d');

    expect(fetchRaw.mock.calls.map(([url, options]) => [url, options.method, options.body])).toEqual([
      ['/g', 'GET', undefined],
      ['/p', 'POST', { a: 1 }],
      ['/u', 'PUT', { b: 2 }],
      ['/pa', 'PATCH', {}],
      ['/d', 'DELETE', undefined],
    ]);
    expect(fetchRaw.mock.calls[0]![1].signal).toBe(signal);
    expect(fetchRaw.mock.calls[1]![1]).toMatchObject({ headers: { 'X-A': '1' }, signal });
  });
});
