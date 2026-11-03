import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type ReceivedRequest = {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
  body: any;
};

export type WebhookReceiver = {
  url: (path?: string) => string;
  received: ReceivedRequest[];
  /** Próximas respostas, em ordem (status e atraso). Vazio → 204 na hora. */
  respondWith: (...responses: { status: number; delayMs?: number; body?: string }[]) => void;
  waitFor: (predicate: (request: ReceivedRequest) => boolean, options?: { count?: number; timeoutMs?: number }) => Promise<ReceivedRequest[]>;
  clear: () => void;
  close: () => Promise<void>;
};

/** Servidor HTTP que faz o papel do sistema do cliente recebendo webhooks. */
export async function startWebhookReceiver(host = '127.0.0.1', port = 0): Promise<WebhookReceiver> {
  const received: ReceivedRequest[] = [];
  let queue: { status: number; delayMs?: number; body?: string }[] = [];

  const server = http.createServer((req, res) => {
    let rawBody = '';
    req.on('data', chunk => (rawBody += chunk));
    req.on('end', () => {
      let body: unknown = null;
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = null;
      }

      received.push({ method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers, rawBody, body });

      const next = queue.shift() ?? { status: 204 };
      setTimeout(() => {
        if (!res.writableEnded) res.writeHead(next.status).end(next.body ?? '');
      }, next.delayMs ?? 0);
    });
  });

  await new Promise<void>(resolve => server.listen(port, host, resolve));
  const { port: boundPort } = server.address() as AddressInfo;

  return {
    url: (path = '/webhook') => `http://${host}:${boundPort}${path}`,
    received,
    respondWith: (...responses) => {
      queue = responses;
    },
    waitFor: async (predicate, { count = 1, timeoutMs = 10_000 } = {}) => {
      const startedAt = Date.now();
      while (Date.now() - startedAt < timeoutMs) {
        const matches = received.filter(predicate);
        if (matches.length >= count) return matches;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error(`Timed out waiting for ${count} webhook(s); got ${received.filter(predicate).length}`);
    },
    clear: () => {
      received.length = 0;
      queue = [];
    },
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
