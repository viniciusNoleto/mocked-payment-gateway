import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3';

export type CallOptions = {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
};

/**
 * Executa um handler h3 em memória, como o Nitro faria: `route` aceita parâmetros (`/charges/:txid`).
 * Devolve o status, os headers e o corpo (JSON quando der).
 */
export async function callHandler(handler: EventHandler, { method = 'GET', path = '/', headers = {}, body }: CallOptions = {}, route = path.split('?')[0]!) {
  const router = createRouter().add(route, handler);
  const app = createApp().use(router);
  const web = toWebHandler(app);

  const response = await web(new Request(`http://gateway.test${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }));

  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }

  return { status: response.status, headers: response.headers, text, json };
}
