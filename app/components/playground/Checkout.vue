<script setup lang="ts">
import { CircleCheck, CircleX, Clock, Loader2, RefreshCw, TriangleAlert } from '@lucide/vue';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import { EChargeStatus } from '#shared/resources/charge/enums/ChargeStatus';
import { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';

/** A parte maior do playground: o "checkout" do cliente, que só sabe do pagamento pelo webhook da cobrança. */
const props = defineProps<{
  playground: IPlaygroundCharge | null;
  loading: boolean;
  generating: boolean;
  canGenerate: boolean;
}>();
defineEmits<{ generate: [] }>();

const { m } = useI18n();
const now = useNowTick();

const charge = computed(() => props.playground?.charge ?? null);

const FINAL_EVENTS: Partial<Record<EWebhookEvent, 'paid' | 'cancelled' | 'expired'>> = {
  [EWebhookEvent.CHARGE_PAID]: 'paid',
  [EWebhookEvent.CHARGE_CANCELLED]: 'cancelled',
  [EWebhookEvent.CHARGE_EXPIRED]: 'expired',
};

/** O que o "sistema do cliente" sabe: o primeiro webhook de estado final que chegou (duplicatas não contam). */
const confirmation = computed(() => {
  const webhook = props.playground?.webhooks.find(item => !item.duplicate && FINAL_EVENTS[item.event]);
  return webhook ? { state: FINAL_EVENTS[webhook.event]!, event: webhook.event, at: webhook.received_at } : null;
});

const lagging = computed(() => !confirmation.value && !!charge.value && charge.value.status !== EChargeStatus.PENDING);

const secondsLeft = computed(() => charge.value ? (new Date(charge.value.expires_at).getTime() - now.value) / 1000 : 0);
const remaining = computed(() => charge.value ? Math.max(0, secondsLeft.value) / charge.value.expires_in : 1);

const STATE_ICONS = { paid: CircleCheck, cancelled: CircleX, expired: Clock };
const STATE_TONES = {
  paid: 'bg-[var(--pill-positive-bg)] text-[var(--pill-positive-ink)]',
  cancelled: 'bg-[var(--pill-negative-bg)] text-[var(--pill-negative-ink)]',
  expired: 'bg-[var(--pill-neutral-bg)] text-[var(--pill-neutral-ink)]',
};
</script>

<template>
  <section class="flex min-h-[560px] flex-col rounded-lg border p-5 sm:p-8" :aria-label="m.playground.title">
    <div v-if="loading" class="mx-auto flex w-full max-w-[360px] flex-1 flex-col items-center justify-center gap-4" aria-busy="true">
      <div class="h-9 w-40 rounded bg-muted" />
      <div class="aspect-square w-full rounded-lg bg-muted" />
    </div>

    <div v-else-if="!charge" class="flex flex-1 flex-col items-center justify-center gap-5 text-center">
      <AppCoinMark status="mark" :size="64" />
      <div class="max-w-[420px]">
        <h2 class="text-lg font-semibold">
          {{ m.playground.emptyTitle }}
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ m.playground.emptyBody }}
        </p>
      </div>
      <Button size="lg" :disabled="!canGenerate || generating" @click="$emit('generate')">
        <Loader2 v-if="generating" class="size-4 animate-spin" />
        {{ generating ? m.playground.generating : m.playground.generate }}
      </Button>
    </div>

    <div v-else class="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center gap-6">
      <header class="flex flex-col items-center gap-2 text-center">
        <span class="text-sm text-muted-foreground">{{ charge.merchant.name }}</span>
        <p class="num text-[40px] leading-[48px] font-medium">
          {{ formatMoney(charge.amount) }}
        </p>
        <p v-if="!confirmation && charge.status === 'pending'" class="flex items-center gap-2 text-sm text-muted-foreground">
          <AppCoinMark status="pending" :remaining="remaining" :size="16" glyph="" />
          {{ m.detail.expiresIn }} <span class="num text-foreground">{{ formatCountdown(secondsLeft) }}</span>
        </p>
      </header>

      <div class="relative w-full max-w-[300px]">
        <PlaygroundQrCode :value="charge.qr_code" :label="m.playground.qrAria(formatMoney(charge.amount))" :dimmed="!!confirmation || lagging" />
        <div v-if="confirmation" class="absolute inset-0 flex items-center justify-center">
          <span class="flex size-20 items-center justify-center rounded-full shadow-sm" :class="STATE_TONES[confirmation.state]">
            <component :is="STATE_ICONS[confirmation.state]" class="size-10" :stroke-width="1.5" />
          </span>
        </div>
      </div>

      <div v-if="confirmation" role="status" class="flex w-full flex-col items-center gap-1 text-center">
        <p class="text-base font-semibold">
          {{ m.playground.states[confirmation.state] }}
        </p>
        <p class="text-sm text-muted-foreground">
          {{ m.playground.states.confirmed(confirmation.event, formatClock(confirmation.at)) }}
        </p>
      </div>

      <div v-else-if="lagging" role="status" class="flex w-full items-start gap-3 rounded-lg bg-[var(--pill-pending-bg)] px-4 py-3 text-[var(--pill-pending-ink)]">
        <TriangleAlert class="mt-0.5 size-4 shrink-0" :stroke-width="1.5" />
        <div>
          <p class="text-sm font-medium">
            {{ m.playground.states.lagging }}
          </p>
          <p class="mt-0.5 text-[13px]">
            {{ m.playground.states.laggingHint }}
          </p>
        </div>
      </div>

      <template v-else>
        <div role="status" class="flex flex-col items-center gap-1 text-center">
          <p class="flex items-center gap-2 text-base font-semibold">
            <span class="relative flex size-2">
              <span class="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
              <span class="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            {{ m.playground.states.waiting }}
          </p>
          <p class="max-w-[360px] text-sm text-muted-foreground">
            {{ m.playground.states.waitingHint }}
          </p>
        </div>

        <div class="flex w-full flex-col gap-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[13px] font-medium">{{ m.detail.copyPaste }}</span>
            <AppCopyButton :value="charge.qr_code" show-text />
          </div>
          <p class="max-h-[76px] overflow-y-auto rounded-md border px-3 py-2 font-mono text-xs leading-[18px] break-all text-muted-foreground">
            {{ charge.qr_code }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ m.playground.scanHint }}
          </p>
        </div>
      </template>

      <Button variant="outline" class="mt-auto" :disabled="!canGenerate || generating" @click="$emit('generate')">
        <Loader2 v-if="generating" class="size-4 animate-spin" />
        <RefreshCw v-else class="size-4" :stroke-width="1.5" />
        {{ generating ? m.playground.generating : m.playground.regenerate }}
      </Button>
    </div>
  </section>
</template>
