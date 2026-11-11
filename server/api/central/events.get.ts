import { defineCentralStreamHandler, pipeRealtimeToStream } from '../../utils/auth';
import { subscribeRealtime } from '../../domain/realtime';

/** Eventos em tempo real de todos os clientes (SSE). É o que a fila ao vivo do painel escuta. */
export default defineCentralStreamHandler((_event, stream) => {
  pipeRealtimeToStream(stream, listener => subscribeRealtime(null, listener));
});
