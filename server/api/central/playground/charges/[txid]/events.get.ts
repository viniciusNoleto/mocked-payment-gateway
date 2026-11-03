import { getRouterParam } from 'h3';
import { defineCentralStreamHandler } from '../../../../../utils/auth';
import { subscribeChargeRealtime } from '../../../../../domain/realtime';

const HEARTBEAT_MS = 20_000;

/** Playground: só os eventos desta cobrança (SSE), inclusive cada webhook que o endpoint dela recebe. */
export default defineCentralStreamHandler((event, stream) => {
  const unsubscribe = subscribeChargeRealtime(getRouterParam(event, 'txid')!, (message) => {
    stream.push({ id: message.id, event: message.event, data: JSON.stringify(message) }).catch(() => {});
  });

  const heartbeat = setInterval(() => {
    stream.push({ event: 'ping', data: '{}' }).catch(() => {});
  }, HEARTBEAT_MS);

  stream.onClosed(async () => {
    clearInterval(heartbeat);
    unsubscribe();
    await stream.close();
  });

  stream.push({ event: 'ready', data: '{}' }).catch(() => {});
});
