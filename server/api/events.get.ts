import { defineMerchantStreamHandler, pipeRealtimeToStream } from '../utils/auth';
import { subscribeRealtime } from '../domain/realtime';

/**
 * Eventos em tempo real do merchant (SSE): `charge.created`, `charge.paid`, `charge.expired`,
 * `charge.cancelled` e `pix.received`. É o que o painel usa para mostrar novas cobranças sem recarregar.
 */
export default defineMerchantStreamHandler((_event, merchant, stream) => {
  pipeRealtimeToStream(stream, listener => subscribeRealtime(merchant.id, listener));
});
