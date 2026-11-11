import { getRouterParam } from 'h3';
import { defineCentralStreamHandler, pipeRealtimeToStream } from '../../../../../utils/auth';
import { ApiError } from '../../../../../utils/api';
import { TXID_REGEX } from '../../../../../utils/pix/ids';
import { subscribeChargeRealtime } from '../../../../../domain/realtime';
import { EApiCode } from '#shared/constants/apiCode';

/** Playground: só os eventos desta cobrança (SSE), inclusive cada webhook que o endpoint dela recebe. */
export default defineCentralStreamHandler(
  (event, stream) => {
    pipeRealtimeToStream(stream, listener => subscribeChargeRealtime(getRouterParam(event, 'txid')!, listener));
  },
  // Um txid inválido nunca terá eventos: recusa antes de abrir uma conexão que ficaria pendurada à toa.
  (event) => {
    if (!TXID_REGEX.test(getRouterParam(event, 'txid') ?? '')) throw new ApiError(404, EApiCode.NOT_FOUND);
  },
);
