<script setup lang="ts">
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { getChargeWebhooksService, GET_CHARGE_WEBHOOKS_KEY } from '~/resources/charge/services/getChargeWebhooks';
import { resendWebhookService } from '~/resources/webhook/services/resendWebhook';
import { EWebhookDeliveryStatus } from '#shared/resources/webhook-delivery/enums/WebhookDeliveryStatus';
import type { IWebhookDelivery } from '#shared/resources/webhook-delivery/models/WebhookDelivery';

/**
 * Histórico de entregas de webhook da cobrança: cada entrega com o status, as tentativas (HTTP, erro,
 * duração, corpo da resposta) e a próxima tentativa. Entregas resolvidas podem ser reenviadas.
 */
const props = defineProps<{ txid: string }>();

const { m, locale } = useI18n();
const errorText = useApiErrorText();
const queryClient = useQueryClient();

const query = useQuery({
  queryKey: computed(() => GET_CHARGE_WEBHOOKS_KEY(props.txid)),
  queryFn: ({ signal }) => getChargeWebhooksService({ signal, txid: props.txid }),
  // Tentativas não geram evento ao vivo: enquanto houver entrega pendente, a lista se atualiza sozinha.
  refetchInterval: q => q.state.data?.data.some(delivery => delivery.status === EWebhookDeliveryStatus.PENDING) ? 3_000 : false,
});

const deliveries = computed(() => query.data.value?.data ?? []);

const resend = useMutation({
  mutationFn: (deliveryId: string) => resendWebhookService({ deliveryId }),
  onSuccess: ({ message }) => {
    toast(message[locale.value]);
    queryClient.invalidateQueries({ queryKey: GET_CHARGE_WEBHOOKS_KEY(props.txid) });
  },
  onError: failure => toast.error(errorText(failure)),
});

const TONES: Record<EWebhookDeliveryStatus, string> = {
  [EWebhookDeliveryStatus.PENDING]: 'bg-[var(--pill-pending-bg)] text-[var(--pill-pending-ink)]',
  [EWebhookDeliveryStatus.DELIVERED]: 'bg-[var(--pill-positive-bg)] text-[var(--pill-positive-ink)]',
  [EWebhookDeliveryStatus.FAILED]: 'bg-[var(--pill-negative-bg)] text-[var(--pill-negative-ink)]',
  [EWebhookDeliveryStatus.DROPPED]: 'bg-[var(--pill-neutral-bg)] text-[var(--pill-neutral-ink)]',
};

const canResend = (delivery: IWebhookDelivery) => delivery.status !== EWebhookDeliveryStatus.PENDING;
</script>

<template>
  <section class="flex flex-col gap-2" :aria-label="m.webhooks.title" data-testid="charge-webhooks">
    <h3 class="text-[13px] font-medium">
      {{ m.webhooks.title }}
    </h3>

    <p v-if="query.isError.value" class="text-xs text-muted-foreground">
      {{ errorText(query.error.value) }}
    </p>

    <p v-else-if="query.isSuccess.value && deliveries.length === 0" class="text-xs text-muted-foreground">
      {{ m.webhooks.empty }}
    </p>

    <ul v-else class="flex flex-col gap-2">
      <li v-for="delivery in deliveries" :key="delivery.id" class="flex flex-col gap-1.5 rounded-md border px-3 py-2" data-testid="webhook-delivery">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono text-xs">{{ delivery.event }}</span>
          <span class="inline-flex h-5 items-center rounded-full px-2 text-xs font-medium" :class="TONES[delivery.status]">
            {{ m.webhooks.status[delivery.status] }}
          </span>
          <span v-if="delivery.resent_from" class="text-xs text-muted-foreground">{{ m.webhooks.resentTag }}</span>
          <Button
            v-if="canResend(delivery)"
            variant="ghost"
            size="sm"
            class="ml-auto h-6 px-2 text-xs"
            :disabled="resend.isPending.value"
            @click="resend.mutate(delivery.id)"
          >
            {{ m.webhooks.resend }}
          </Button>
        </div>

        <p class="truncate font-mono text-[11px] text-muted-foreground" :title="delivery.url">
          {{ delivery.url }}
        </p>

        <p class="text-xs text-muted-foreground">
          {{ m.webhooks.attempts(delivery.attempts, delivery.max_attempts) }}
          <template v-if="delivery.next_attempt_at && delivery.status === 'pending'">
            · {{ m.webhooks.next }} <span class="num">{{ formatDateTime(delivery.next_attempt_at) }}</span>
          </template>
        </p>

        <ol v-if="delivery.history.length" class="flex flex-col gap-1">
          <li v-for="attempt in delivery.history" :key="attempt.attempt" class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-2 text-xs">
            <span class="num text-muted-foreground">#{{ attempt.attempt }}</span>
            <span class="truncate" :title="attempt.error ?? attempt.response_body ?? ''">
              <span class="font-mono" :class="attempt.status_code && attempt.status_code < 300 ? 'text-positive' : 'text-negative'">
                {{ attempt.status_code ?? m.webhooks.noResponse }}
              </span>
              <span v-if="attempt.error" class="text-muted-foreground"> · {{ attempt.error }}</span>
            </span>
            <span class="num text-muted-foreground">{{ attempt.duration_ms }} ms</span>
          </li>
        </ol>
      </li>
    </ul>
  </section>
</template>
