<script setup lang="ts">
import { encode } from 'uqr';

/** A imagem do QR Code, gerada no navegador a partir do BR Code, como o sistema do cliente faria. */
const props = defineProps<{ value: string; label: string; dimmed?: boolean }>();

const BORDER = 2;

const qr = computed(() => encode(props.value, { ecc: 'M', border: BORDER }));

/** Um quadrado por módulo escuro, num único path: leve mesmo com o BR Code inteiro. */
const path = computed(() => {
  let d = '';
  qr.value.data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) d += `M${x} ${y}h1v1h-1z`;
  }));
  return d;
});
</script>

<template>
  <svg
    :viewBox="`0 0 ${qr.size} ${qr.size}`"
    role="img"
    :aria-label="label"
    shape-rendering="crispEdges"
    class="block aspect-square w-full rounded-lg bg-[var(--qr-paper)] transition-opacity"
    :class="dimmed ? 'opacity-25' : ''"
  >
    <path :d="path" class="fill-[var(--qr-ink)]" />
  </svg>
</template>
