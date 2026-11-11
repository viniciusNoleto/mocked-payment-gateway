import { randomUUID } from 'node:crypto';
import type { IWebhookDelivery } from '#shared/resources/webhook-delivery/models/WebhookDelivery';
import { test as base, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { ICentralMerchant, IMerchantWithCredentials } from '#shared/resources/merchant/models/Merchant';
import type { ICentralCharge, ICentralChargeDetail, ICharge } from '#shared/resources/charge/models/Charge';
import type { ISimulationSettings } from '#shared/resources/simulation/models/SimulationSettings';
import { startWebhookReceiver, type WebhookReceiver } from '../../support/webhookReceiver';

export type Envelope<T = any> = { success: boolean; code: string; data: T; message?: Record<string, string> };

export async function envelope<T = any>(response: APIResponse): Promise<Envelope<T>> {
  return response.json() as Promise<Envelope<T>>;
}

export const uniqueName = (prefix: string) => `${prefix} ${randomUUID().slice(0, 6)}`;

/** Chamadas que o sistema de um cliente faria, com a API key dele. */
export function integration(request: APIRequestContext, apiKey: string) {
  const headers = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${apiKey}`, ...extra });

  return {
    get: (url: string) => request.get(url, { headers: headers() }),
    post: (url: string, data?: unknown, extra?: Record<string, string>) => request.post(url, { headers: headers(extra), data }),
    patch: (url: string, data?: unknown) => request.patch(url, { headers: headers(), data }),
    createCharge: async (data: Record<string, unknown> = {}, extra?: Record<string, string>) => {
      const response = await request.post('/api/charges', { headers: headers(extra), data: { amount: 5000, ...data } });
      expect(response.status(), await response.text()).toBe(201);
      return (await envelope<ICharge>(response)).data;
    },
  };
}

/** Chamadas da central (abertas), como o painel faz. */
export function central(request: APIRequestContext) {
  return {
    createMerchant: async (data: Record<string, unknown> = {}) => {
      const response = await request.post('/api/central/merchants', { data: { name: uniqueName('Cliente E2E'), ...data } });
      expect(response.status(), await response.text()).toBe(201);
      return (await envelope<IMerchantWithCredentials>(response)).data;
    },
    getMerchant: async (id: string) => (await envelope<ICentralMerchant>(await request.get(`/api/central/merchants/${id}`))).data,
    deleteMerchant: (id: string) => request.delete(`/api/central/merchants/${id}`),
    simulate: async (id: string, settings: Partial<ISimulationSettings>) => {
      const response = await request.put(`/api/central/merchants/${id}/simulation`, { data: settings });
      expect(response.status(), await response.text()).toBe(200);
    },
    createCharge: async (data: Record<string, unknown>) => {
      const response = await request.post('/api/central/charges', { data: { amount: 5000, ...data } });
      expect(response.status(), await response.text()).toBe(201);
      return (await envelope<ICentralCharge>(response)).data;
    },
    getCharge: async (txid: string) => (await envelope<ICentralChargeDetail>(await request.get(`/api/central/charges/${txid}`))).data,
    pay: (txid: string, data: Record<string, unknown> = {}) => request.post(`/api/central/charges/${txid}/pay`, { data }),
    /** Entregas de webhook da cobrança, com as tentativas: o estado do outbox, sem esperar o relógio. */
    webhooks: async (txid: string) => (await envelope<IWebhookDelivery[]>(await request.get(`/api/central/charges/${txid}/webhooks`))).data,
    resend: (deliveryId: string) => request.post(`/api/central/webhooks/${deliveryId}/resend`, { data: {} }),
  };
}

export type ServerSentEvent = { id?: string; event: string; data: any };

/**
 * Abre um stream SSE do gateway e junta os eventos recebidos. O `request` do Playwright espera a resposta
 * terminar, então aqui é `fetch` com leitura incremental.
 */
export async function openEventStream(url: string, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const events: ServerSentEvent[] = [];
  const response = await fetch(url, { headers: { Accept: 'text/event-stream', ...headers }, signal: controller.signal });

  const pump = (async () => {
    if (!response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');
          const event: ServerSentEvent = { event: 'message', data: null };
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event.event = line.slice(6).trim();
            else if (line.startsWith('id:')) event.id = line.slice(3).trim();
            else if (line.startsWith('data:')) event.data = JSON.parse(line.slice(5).trim());
          }
          events.push(event);
        }
      }
    } catch {
      // Abortado no close().
    }
  })();

  return {
    response,
    events,
    waitFor: async (predicate: (event: ServerSentEvent) => boolean, timeout = 10_000) => {
      await expect.poll(() => events.some(predicate), { timeout }).toBe(true);
      return events.find(predicate)!;
    },
    close: async () => {
      controller.abort();
      await pump;
    },
  };
}

type Fixtures = {
  /** Um cliente novo por teste, removido no fim. */
  merchant: IMerchantWithCredentials;
  /** Servidor local que recebe os webhooks do cliente. */
  receiver: WebhookReceiver;
  /** Cliente novo já com o webhook apontado para o `receiver`. */
  hookedMerchant: IMerchantWithCredentials;
};

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- o Playwright exige a desestruturação no primeiro argumento.
  receiver: async ({}, use) => {
    const receiver = await startWebhookReceiver();
    await use(receiver);
    await receiver.close();
  },
  merchant: async ({ request }, use) => {
    const merchant = await central(request).createMerchant();
    await use(merchant);
    await central(request).deleteMerchant(merchant.id);
  },
  hookedMerchant: async ({ request, receiver }, use) => {
    const merchant = await central(request).createMerchant({ webhook_url: receiver.url() });
    await use(merchant);
    await central(request).deleteMerchant(merchant.id);
  },
});

export { expect };
