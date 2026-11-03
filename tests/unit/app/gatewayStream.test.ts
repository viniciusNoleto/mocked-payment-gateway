import { openGatewayStream, type GatewayStreamStatus } from '~/utils/gatewayStream';

type Script = { chunks: string[]; status?: number; hold?: boolean };

/** Resposta SSE que entrega os pedaços e fecha (ou fica aberta, com `hold`). */
function sseResponse({ chunks, status = 200, hold = false }: Script, signal?: AbortSignal) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!hold) controller.close();
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
    },
  });
  return new Response(status === 200 ? body : null, { status });
}

describe('openGatewayStream', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('parses frames split across chunks, ignores ping/ready/malformed and reports live', async () => {
    fetchMock.mockImplementation((_url, init) => Promise.resolve(sseResponse({
      hold: true,
      chunks: [
        'event: ready\ndata: {}\n\n',
        'id: 1\nevent: charge.created\nda',
        'ta: {"event":"charge.created","n":1}\r\n\r\n',
        'event: ping\ndata: {}\n\n',
        'event: charge.paid\ndata: not-json\n\n',
        ': comment only\n\n',
        'data: {"event":"multi",\ndata: "n":2}\n\n',
      ],
    }, init.signal)));

    const messages: unknown[] = [];
    const statuses: GatewayStreamStatus[] = [];
    const close = openGatewayStream({ url: '/api/central/events', onMessage: message => messages.push(message), onStatus: status => statuses.push(status) });

    await vi.advanceTimersByTimeAsync(10);
    close();

    expect(messages).toEqual([{ event: 'charge.created', n: 1 }, { event: 'multi', n: 2 }]);
    expect(statuses).toEqual(['connecting', 'live']);
    expect(fetchMock).toHaveBeenCalledWith('/api/central/events', expect.objectContaining({ headers: { Accept: 'text/event-stream' } }));
  });

  it('sends the bearer token when given', async () => {
    fetchMock.mockImplementation((_url, init) => Promise.resolve(sseResponse({ chunks: [], hold: true }, init.signal)));

    const close = openGatewayStream({ url: '/api/events', token: 'mpg_test_x', onMessage: () => {}, onStatus: () => {} });
    await vi.advanceTimersByTimeAsync(1);
    close();

    expect(fetchMock.mock.calls[0]![1].headers).toEqual({ Accept: 'text/event-stream', Authorization: 'Bearer mpg_test_x' });
  });

  it('reconnects with growing backoff after errors and closed streams', async () => {
    fetchMock
      .mockResolvedValueOnce(sseResponse({ chunks: [], status: 503 }))
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(sseResponse({ chunks: ['data: {"ok":true}\n\n'] }))
      .mockImplementation((_url, init) => Promise.resolve(sseResponse({ chunks: [], hold: true }, init.signal)));

    const statuses: GatewayStreamStatus[] = [];
    const messages: unknown[] = [];
    const close = openGatewayStream({ url: '/x', onMessage: message => messages.push(message), onStatus: status => statuses.push(status) });

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toBe('offline');

    // 1ª espera: 2 s.
    await vi.advanceTimersByTimeAsync(1990);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 2ª espera: 4 s.
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(messages).toEqual([{ ok: true }]);

    // Conectou ("live" zera as tentativas), mas o stream fechou: volta a esperar 2 s.
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(statuses).toEqual(['connecting', 'offline', 'connecting', 'offline', 'connecting', 'live', 'offline', 'connecting', 'live']);

    close();
  });

  it('caps the backoff at 15 s', async () => {
    fetchMock.mockRejectedValue(new TypeError('network'));

    const close = openGatewayStream({ url: '/x', onMessage: () => {}, onStatus: () => {} });
    // Tentativas em 0, 2 s, 6 s, 14 s e 29 s (a 5ª espera seria 16 s; o teto a deixa em 15 s).
    await vi.advanceTimersByTimeAsync(28_990);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(20);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    close();
  });

  it('stops for good when closed, without reporting offline', async () => {
    fetchMock.mockImplementation((_url, init) => Promise.resolve(sseResponse({ chunks: [], hold: true }, init.signal)));
    const statuses: GatewayStreamStatus[] = [];

    const close = openGatewayStream({ url: '/x', onMessage: () => {}, onStatus: status => statuses.push(status) });
    await vi.advanceTimersByTimeAsync(1);
    close();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['connecting', 'live']);
  });
});
