import { useQueryClient } from '@tanstack/vue-query';
import { openGatewayStream, type GatewayStreamStatus } from '~/utils/gatewayStream';
import { GET_PLAYGROUND_CHARGE_KEY } from '~/resources/playground/services/getPlaygroundCharge';
import { EPlaygroundEvent } from '#shared/resources/playground/enums/PlaygroundEvent';
import type { IPlaygroundMessage } from '#shared/resources/playground/models/PlaygroundMessage';
import type { IRealtimeMessage } from '#shared/resources/realtime/models/RealtimeMessage';

/**
 * Canal de uma única cobrança do playground (`/api/central/playground/charges/:txid/events`): os eventos
 * dela e cada webhook que o endpoint dela recebe. Reabre ao trocar de cobrança e fecha ao sair da tela.
 */
export function usePlaygroundStream(txid: Ref<string | null>, onWebhook: (message: IPlaygroundMessage) => void) {
  const queryClient = useQueryClient();
  const status = ref<GatewayStreamStatus>('idle');

  watch(txid, (current, _previous, onCleanup) => {
    if (!current || !import.meta.client) {
      status.value = 'idle';
      return;
    }

    const close = openGatewayStream<IRealtimeMessage | IPlaygroundMessage>({
      url: `/api/central/playground/charges/${current}/events`,
      onMessage: (message) => {
        queryClient.invalidateQueries({ queryKey: GET_PLAYGROUND_CHARGE_KEY(current) });
        if (message.event === EPlaygroundEvent.WEBHOOK_RECEIVED) onWebhook(message as IPlaygroundMessage);
      },
      onStatus: next => (status.value = next),
    });

    onCleanup(() => {
      close();
      status.value = 'idle';
    });
  }, { immediate: true });

  return { status: readonly(status) };
}
