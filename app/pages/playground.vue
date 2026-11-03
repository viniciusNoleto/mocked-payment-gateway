<script setup lang="ts">
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { getMerchantsService, GET_MERCHANTS_KEY } from '~/resources/merchant/services/getMerchants';
import { createPlaygroundChargeService } from '~/resources/playground/services/createPlaygroundCharge';
import { getPlaygroundChargeService, GET_PLAYGROUND_CHARGE_KEY } from '~/resources/playground/services/getPlaygroundCharge';

definePageMeta({ section: 'panel', title: 'playground' });

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const { m } = useI18n();
const errorText = useApiErrorText();

const merchants = useQuery({
  queryKey: [...GET_MERCHANTS_KEY, { per_page: 100 }],
  queryFn: ({ signal }) => getMerchantsService({ signal, query: { per_page: 100 } }),
});
const merchantList = computed(() => merchants.data.value?.data.items ?? []);
const noClients = computed(() => merchants.isSuccess.value && merchantList.value.length === 0);

/** Cliente e cobrança ficam na URL (`?cliente=&txid=`): recarregar a tela retoma a demonstração. */
const merchantId = computed({
  get: () => (route.query.cliente as string | undefined) ?? merchantList.value[0]?.id ?? undefined,
  set: value => router.replace({ query: value ? { cliente: value } : {} }),
});
const txid = computed(() => (route.query.txid as string | undefined) ?? null);

const { status: streamStatus } = usePlaygroundStream(txid, (message) => {
  const { webhook_event: event, duplicate } = message.data;
  if (duplicate) toast(m.value.playground.toasts.duplicate(event));
  else toast.success(m.value.playground.toasts.received(event));
});

const playground = useQuery({
  queryKey: computed(() => GET_PLAYGROUND_CHARGE_KEY(txid.value ?? '')),
  queryFn: ({ signal }) => getPlaygroundChargeService({ signal, txid: txid.value! }),
  enabled: computed(() => !!txid.value),
  /** Sem o stream da cobrança, a tela consulta a cada 5 s até reconectar. */
  refetchInterval: computed(() => (streamStatus.value === 'live' ? false : 5000)),
});
const current = computed(() => (txid.value ? playground.data.value?.data ?? null : null));

const generate = useMutation({
  mutationFn: (merchant: string) => createPlaygroundChargeService({ body: { merchant_id: merchant } }),
  onSuccess: (response) => {
    const { charge } = response.data;
    queryClient.setQueryData(GET_PLAYGROUND_CHARGE_KEY(charge.txid), response);
    router.replace({ query: { cliente: charge.merchant.id, txid: charge.txid } });
  },
  onError: failure => toast.error(errorText(failure)),
});

function onGenerate() {
  if (merchantId.value) generate.mutate(merchantId.value);
}
</script>

<template>
  <div class="flex flex-col gap-6 px-4 py-6 sm:px-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-[22px] leading-7 font-semibold">
          {{ m.playground.title }}
        </h1>
        <p class="mt-1 max-w-[640px] text-sm text-muted-foreground">
          {{ m.playground.subtitle }}
        </p>
      </div>
      <Select v-model="merchantId" :disabled="noClients">
        <SelectTrigger class="w-[220px]" :aria-label="m.playground.client">
          <SelectValue :placeholder="m.playground.clientPlaceholder" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="merchant in merchantList" :key="merchant.id" :value="merchant.id">
            {{ merchant.name }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div v-if="noClients" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3">
      <p class="text-sm">
        {{ m.playground.noClients }}
      </p>
      <Button as-child variant="outline" size="sm">
        <NuxtLink to="/clientes">
          {{ m.playground.goToClients }}
        </NuxtLink>
      </Button>
    </div>

    <div v-if="txid && playground.isError.value" class="flex flex-col items-start gap-1 rounded-lg border px-4 py-3">
      <p class="text-sm">
        {{ m.playground.loadError }} {{ errorText(playground.error.value) }}
      </p>
      <Button variant="link" size="sm" class="h-auto px-0" @click="playground.refetch()">
        {{ m.common.retry }}
      </Button>
    </div>

    <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <PlaygroundCheckout
        :playground="current"
        :loading="!!txid && playground.isPending.value"
        :generating="generate.isPending.value"
        :can-generate="!!merchantId"
        @generate="onGenerate"
      />
      <PlaygroundChargeInfo :playground="current" class="lg:sticky lg:top-6" />
    </div>
  </div>
</template>
