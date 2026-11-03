<script setup lang="ts">
import { Loader2 } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import { EChargeStatus } from '#shared/resources/charge/enums/ChargeStatus';
import { GET_PLAYGROUND_CHARGE_KEY } from '~/resources/playground/services/getPlaygroundCharge';

/** A parte menor do playground: o que o gateway sabe da cobrança, as ações sobre ela e os webhooks recebidos. */
const props = defineProps<{ playground: IPlaygroundCharge | null }>();

const { m } = useI18n();
const queryClient = useQueryClient();
const { pay, cancel } = useChargeActions();

const charge = computed(() => props.playground?.charge ?? null);
const isPending = computed(() => charge.value?.status === EChargeStatus.PENDING);
const webhooks = computed(() => [...(props.playground?.webhooks ?? [])].reverse());

/** O stream já atualiza a tela; recarregar aqui cobre o caso sem stream. */
const refresh = () => {
  if (charge.value) queryClient.invalidateQueries({ queryKey: GET_PLAYGROUND_CHARGE_KEY(charge.value.txid) });
};

const fields = computed(() => {
  const c = charge.value;
  if (!c) return [];
  const labels = m.value.detail.fields;

  return [
    { label: m.value.playground.info.amount, value: formatMoney(c.amount) },
    { label: labels.txid, value: c.txid, mono: true, copy: true },
    { label: labels.created, value: formatDateTime(c.created_at) },
    { label: labels.expires, value: formatDateTime(c.expires_at) },
    { label: labels.paidAt, value: c.paid_at ? formatDateTime(c.paid_at) : null },
    { label: labels.e2e, value: c.e2e_id, mono: true, copy: true },
    { label: labels.expectedPayer, value: c.payer.name },
    { label: labels.pixPayer, value: c.pix ? `${c.pix.payer.name} · ${c.pix.payer.bank_name}` : null },
    { label: labels.autoPay, value: c.auto_pay_at && isPending.value ? formatDateTime(c.auto_pay_at) : null },
    { label: m.value.playground.info.webhookUrl, value: props.playground!.webhook_url, mono: true, copy: true },
  ];
});
</script>

<template>
  <section class="flex flex-col gap-6 rounded-lg border p-5" :aria-label="m.playground.info.title">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-base font-semibold">
        {{ m.playground.info.title }}
      </h2>
      <ChargesStatusPill v-if="charge" :status="charge.status" />
    </div>

    <p v-if="!charge" class="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
      {{ m.playground.info.empty }}
    </p>

    <template v-else>
      <div class="flex flex-col gap-2">
        <Button :disabled="!isPending || pay.isPending.value" @click="pay.mutate({ txid: charge.txid }, { onSettled: refresh })">
          <Loader2 v-if="pay.isPending.value" class="size-4 animate-spin" />
          {{ m.playground.info.pay }}
        </Button>
        <Button
          variant="ghost"
          class="text-negative hover:bg-[var(--pill-negative-bg)] hover:text-negative"
          :disabled="!isPending || cancel.isPending.value"
          @click="cancel.mutate(charge.txid, { onSettled: refresh })"
        >
          {{ m.playground.info.cancel }}
        </Button>
      </div>

      <dl class="flex flex-col">
        <div class="grid min-h-8 grid-cols-[120px_minmax(0,1fr)] items-center gap-3 border-b border-rule py-1">
          <dt class="text-[13px] text-muted-foreground">
            {{ m.playground.info.gatewayStatus }}
          </dt>
          <dd class="text-right text-[13px]">
            {{ m.status[charge.status] }}
          </dd>
        </div>
        <div v-for="field in fields" :key="field.label" class="grid min-h-8 grid-cols-[120px_minmax(0,1fr)] items-center gap-3 border-b border-rule py-1 last:border-0">
          <dt class="text-[13px] text-muted-foreground">
            {{ field.label }}
          </dt>
          <dd class="flex min-w-0 items-center justify-end gap-1 text-right text-[13px]">
            <span v-if="field.value === null" class="text-nickel-400">—</span>
            <template v-else>
              <span class="truncate" :class="field.mono ? 'font-mono' : 'num'" :title="field.value">{{ field.value }}</span>
              <AppCopyButton v-if="field.copy" :value="field.value" :label="field.label" />
            </template>
          </dd>
        </div>
      </dl>

      <div class="flex flex-col gap-2">
        <h3 class="text-[13px] font-medium">
          {{ m.playground.webhooks.title }}
        </h3>
        <p v-if="!webhooks.length" class="text-[13px] text-muted-foreground">
          {{ m.playground.webhooks.empty }}
        </p>
        <ul v-else class="flex flex-col gap-1.5">
          <li v-for="webhook in webhooks" :key="webhook.id">
            <details class="group rounded-md border">
              <summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] hover:bg-hover">
                <span class="font-mono">{{ webhook.event }}</span>
                <span v-if="webhook.duplicate" class="rounded-full bg-[var(--pill-pending-bg)] px-1.5 text-xs text-[var(--pill-pending-ink)]">
                  {{ m.playground.webhooks.duplicate }}
                </span>
                <span class="ml-auto text-xs text-muted-foreground">
                  {{ m.playground.webhooks.attempt(webhook.attempt) }} · <span class="num">{{ formatClock(webhook.received_at) }}</span>
                </span>
              </summary>
              <div class="border-t px-3 py-2">
                <p class="mb-1 text-xs text-muted-foreground">
                  {{ m.playground.webhooks.payload }}
                </p>
                <pre class="max-h-64 overflow-auto rounded bg-[var(--code-bg)] p-2 font-mono text-[11px] leading-4 text-[var(--code-ink)]">{{ JSON.stringify(webhook.payload, null, 2) }}</pre>
              </div>
            </details>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
