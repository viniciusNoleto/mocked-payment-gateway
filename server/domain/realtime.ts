import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { postgresConnectionConfig, type DbExecutor } from '../utils/db';
import type { ERealtimeEvent } from '#shared/resources/realtime/enums/RealtimeEvent';
import type { IRealtimeData, IRealtimeMessage } from '#shared/resources/realtime/models/RealtimeMessage';
import type { IPlaygroundMessage } from '#shared/resources/playground/models/PlaygroundMessage';
import type { MerchantRow } from './serializers';

const CHANNEL = 'gateway_events';
/** Canal à parte para o playground: os avisos dele não chegam ao stream do merchant nem à fila da central. */
const PLAYGROUND_CHANNEL = 'playground_events';
/** O NOTIFY do Postgres aceita até 8000 bytes; acima disso o evento vai só com o txid. */
const NOTIFY_PAYLOAD_LIMIT = 7_500;
const RECONNECT_DELAY_MS = 2_000;

/** Canal do bus que recebe os eventos de todos os merchants (a central). */
const ALL = '*';

/**
 * Cada stream SSE aberto é um listener. O teto não limita conexões: só faz o Node avisar (MaxListenersExceededWarning)
 * se os listeners se acumularem, o sinal de um stream que fechou sem se desinscrever.
 */
const MAX_LISTENERS_PER_CHANNEL = 500;

const bus = new EventEmitter();
bus.setMaxListeners(MAX_LISTENERS_PER_CHANNEL);

/** Se a conexão do LISTEN está de pé, para o health check. */
let listening = false;

export function realtimeListenerStatus(): { listening: boolean } {
  return { listening };
}

/**
 * Publica um evento para os painéis conectados. Chamado dentro da transação que mudou o estado:
 * o Postgres só entrega o NOTIFY no commit, então o painel nunca vê uma mudança desfeita.
 */
export async function publishRealtimeEvent(executor: DbExecutor, merchant: Pick<MerchantRow, 'id' | 'name'>, event: ERealtimeEvent, data: IRealtimeData): Promise<void> {
  const notification: IRealtimeMessage = {
    id: randomUUID(),
    event,
    created_at: new Date().toISOString(),
    merchant: { id: merchant.id, name: merchant.name },
    data,
  };

  let payload = JSON.stringify(notification);
  if (Buffer.byteLength(payload) > NOTIFY_PAYLOAD_LIMIT) payload = JSON.stringify({ ...notification, data: { txid: data.txid } });

  await executor.execute(sql`select pg_notify(${CHANNEL}, ${payload})`);
}

/** Avisa o stream da cobrança do playground. Como o outro, só é entregue no commit. */
export async function publishPlaygroundEvent(executor: DbExecutor, message: Omit<IPlaygroundMessage, 'id' | 'created_at'>): Promise<void> {
  const notification: IPlaygroundMessage = { id: randomUUID(), created_at: new Date().toISOString(), ...message };
  await executor.execute(sql`select pg_notify(${PLAYGROUND_CHANNEL}, ${JSON.stringify(notification)})`);
}

/** Assina os eventos de um merchant, ou de todos com `null` (a central). */
export function subscribeRealtime(merchantId: string | null, listener: (message: IRealtimeMessage) => void): () => void {
  const channel = merchantId ?? ALL;
  bus.on(channel, listener);
  return () => bus.off(channel, listener);
}

const chargeChannel = (txid: string) => `charge:${txid}`;

/** Assina só os eventos de uma cobrança, inclusive os do playground. */
export function subscribeChargeRealtime(txid: string, listener: (message: IRealtimeMessage | IPlaygroundMessage) => void): () => void {
  const channel = chargeChannel(txid);
  bus.on(channel, listener);
  return () => bus.off(channel, listener);
}

/**
 * Conexão dedicada com LISTEN, repassando cada evento aos assinantes do merchant.
 * Funciona com várias instâncias: todas escutam o mesmo canal.
 */
export function startRealtimeListener(): () => Promise<void> {
  let client: Client | null = null;
  let stopped = false;
  let retry: NodeJS.Timeout | null = null;

  const scheduleReconnect = () => {
    if (stopped || retry) return;
    retry = setTimeout(() => {
      retry = null;
      connect();
    }, RECONNECT_DELAY_MS);
  };

  const connect = async () => {
    const current = new Client(postgresConnectionConfig());

    current.on('notification', ({ channel, payload }) => {
      if (!payload) return;
      try {
        if (channel === PLAYGROUND_CHANNEL) {
          const message = JSON.parse(payload) as IPlaygroundMessage;
          bus.emit(chargeChannel(message.data.txid), message);
          return;
        }

        const message = JSON.parse(payload) as IRealtimeMessage;
        bus.emit(message.merchant.id, message);
        bus.emit(ALL, message);
        if (message.data.txid) bus.emit(chargeChannel(message.data.txid), message);
      } catch (error) {
        console.error('[realtime]', error);
      }
    });

    current.on('error', (error) => {
      console.error('[realtime]', error.message);
      current.end().catch(() => {});
    });

    // Toda queda termina em `end`, com ou sem `error` antes (o Postgres reiniciou, a conexão foi encerrada
    // pelo servidor). Reconectar só no `error` deixava o painel surdo para sempre em parte desses casos.
    current.on('end', () => {
      if (client === current) client = null;
      listening = false;
      scheduleReconnect();
    });

    try {
      await current.connect();
      await current.query(`LISTEN ${CHANNEL}`);
      await current.query(`LISTEN ${PLAYGROUND_CHANNEL}`);
      client = current;
      listening = true;
    } catch (error) {
      console.error('[realtime]', error instanceof Error ? error.message : error);
      current.end().catch(() => {});
      scheduleReconnect();
    }
  };

  connect();

  return async () => {
    stopped = true;
    listening = false;
    if (retry) clearTimeout(retry);
    await client?.end().catch(() => {});
  };
}
