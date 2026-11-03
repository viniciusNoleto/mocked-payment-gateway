<script setup lang="ts">
/**
 * A moeda da apresentação, em tamanho de vitrine. Duas faces num giro 3D:
 * a frente é a cobrança pendente (o aro é o prazo restante), o verso é a moeda cunhada.
 * Usa só os tons de ouro que não mudam com o tema, para a moeda ser a mesma no claro e no escuro.
 */
const props = defineProps<{
  paid: boolean;
  /** Fração do prazo que ainda resta (0 a 1). */
  remaining: number;
  legend: string;
}>();

const RIM_RADIUS = 88;
const RIM = 2 * Math.PI * RIM_RADIUS;
const LEGEND_RADIUS = 82;
const LEGEND_LENGTH = 2 * Math.PI * LEGEND_RADIUS;
const TEETH = Array.from({ length: 120 }, (_, i) => (i * 360) / 120);

const arc = computed(() => RIM * Math.min(1, Math.max(0, props.remaining)));
const legendText = computed(() => `${props.legend}  •  PIX  •  ${new Date().getFullYear()}  •  `);
</script>

<template>
  <div class="coin" :class="{ 'is-paid': paid }" aria-hidden="true">
    <!-- Frente: a cobrança aguardando o Pix -->
    <svg class="face" viewBox="0 0 200 200">
      <circle cx="100" cy="100" r="99" fill="var(--background)" />
      <circle cx="100" cy="100" :r="RIM_RADIUS" fill="none" stroke="var(--nickel-200)" stroke-width="10" />
      <circle
        cx="100"
        cy="100"
        :r="RIM_RADIUS"
        fill="none"
        stroke="var(--gold-500)"
        stroke-width="10"
        :stroke-dasharray="`${arc} ${RIM}`"
        transform="rotate(-90 100 100)"
      />
      <text
        x="100"
        y="101"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="IBM Plex Sans, system-ui, sans-serif"
        font-weight="600"
        font-size="56"
        letter-spacing="-2"
        fill="var(--gold-800)"
      >R$</text>
    </svg>

    <!-- Verso: a moeda cunhada -->
    <svg class="face face-back" viewBox="0 0 200 200">
      <defs>
        <clipPath id="presentation-coin-clip">
          <circle cx="100" cy="100" r="99" />
        </clipPath>
        <path id="presentation-coin-legend" :d="`M 100 ${100 - LEGEND_RADIUS} a ${LEGEND_RADIUS} ${LEGEND_RADIUS} 0 1 1 -0.01 0`" />
      </defs>

      <circle cx="100" cy="100" r="99" fill="var(--gold-600)" />
      <!-- Serrilha da borda -->
      <g stroke="var(--gold-400)" stroke-width="1.6" stroke-linecap="round">
        <line v-for="angle in TEETH" :key="angle" x1="100" y1="2.5" x2="100" y2="8" :transform="`rotate(${angle} 100 100)`" />
      </g>
      <circle cx="100" cy="100" r="91" fill="var(--gold-500)" />
      <circle cx="100" cy="100" r="72" fill="var(--gold-400)" />
      <circle cx="100" cy="100" r="72" fill="none" stroke="var(--gold-600)" stroke-width="2" />

      <text
        font-family="IBM Plex Sans, system-ui, sans-serif"
        font-weight="600"
        font-size="10.5"
        fill="var(--gold-900)"
        fill-opacity="0.78"
      >
        <textPath href="#presentation-coin-legend" :textLength="LEGEND_LENGTH - 4" lengthAdjust="spacing">{{ legendText }}</textPath>
      </text>

      <text
        x="100"
        y="101"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="IBM Plex Sans, system-ui, sans-serif"
        font-weight="600"
        font-size="56"
        letter-spacing="-2"
        fill="var(--gold-900)"
      >R$</text>

      <!-- Reflexo fixo do metal e o brilho que passa de tempos em tempos -->
      <path d="M 26 74 A 78 78 0 0 1 64 30" fill="none" stroke="var(--gold-300)" stroke-width="3.5" stroke-linecap="round" />
      <g clip-path="url(#presentation-coin-clip)">
        <rect class="shine" x="-60" y="-40" width="34" height="280" fill="var(--coin-shine)" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.coin {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  transform-style: preserve-3d;
  transition: transform 1100ms cubic-bezier(0.34, 1.36, 0.42, 1);
}

.coin.is-paid {
  transform: rotateY(180deg);
}

.face {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  backface-visibility: hidden;
}

.face-back {
  transform: rotateY(180deg);
}

.face circle[stroke-dasharray] {
  transition: stroke-dasharray 120ms linear;
}

.shine {
  transform: skewX(-18deg) translateX(0);
  transform-box: view-box;
  opacity: 0;
}

.is-paid .shine {
  animation: coin-shine 5s cubic-bezier(0.45, 0, 0.25, 1) 1.1s infinite;
}

@keyframes coin-shine {
  0% { transform: skewX(-18deg) translateX(0); opacity: 1; }
  28% { transform: skewX(-18deg) translateX(330px); opacity: 1; }
  29%, 100% { transform: skewX(-18deg) translateX(330px); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .coin {
    transition: none;
  }

  .is-paid .shine {
    animation: none;
  }
}
</style>
