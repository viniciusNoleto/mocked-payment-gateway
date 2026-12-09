<script setup lang="ts">
import { ArrowRight } from '@lucide/vue';
import { useColorMode, usePreferredReducedMotion } from '@vueuse/core';
import { EChargeStatus } from '#shared/resources/charge/enums/ChargeStatus';
import { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';

/**
 * Tela de abertura para vídeo e apresentação. Fica fora da navegação de propósito:
 * nenhum link aponta para cá, e ela não usa o layout do painel.
 * A cena conta a vida de uma cobrança: nasce, o prazo corre, o Pix chega, a moeda é cunhada e o webhook sai.
 */
definePageMeta({ layout: false });

const AMOUNT = 14990;
const DEADLINE = 15 * 60;
const AUTHOR_LINKEDIN_URL = 'https://www.linkedin.com/in/vin%C3%ADcius-nol%C3%AAto-de-ara%C3%BAjo/';
/**
 * Moedinhas que sobem pela tela toda: posição, tamanho, duração e atraso fixos, para cada gravação sair igual.
 * Atrasos negativos: a tela já abre com moedas no meio do caminho, sem um começo vazio.
 */
const DRIFT = [
  { left: 3, size: 18, duration: 16, delay: -2 },
  { left: 11, size: 26, duration: 19, delay: -11 },
  { left: 19, size: 14, duration: 13, delay: -6 },
  { left: 27, size: 20, duration: 17, delay: -14 },
  { left: 35, size: 12, duration: 12, delay: -3 },
  { left: 43, size: 22, duration: 18, delay: -9 },
  { left: 51, size: 16, duration: 14, delay: -1 },
  { left: 58, size: 28, duration: 21, delay: -16 },
  { left: 65, size: 14, duration: 13, delay: -8 },
  { left: 72, size: 20, duration: 16, delay: -12 },
  { left: 79, size: 12, duration: 11, delay: -5 },
  { left: 86, size: 24, duration: 19, delay: -7 },
  { left: 93, size: 16, duration: 15, delay: -13 },
  { left: 98, size: 20, duration: 17, delay: -4 },
];

const { m } = useI18n();
// Sem o layout, ninguém mais aplica o tema guardado: a tela lê a mesma preferência do painel.
useColorMode({ storageKey: 'mpg:theme' });
const reducedMotion = usePreferredReducedMotion();

useHead({
  title: 'Mocked Payment Gateway',
  htmlAttrs: { lang: computed(() => m.value.intl) },
  meta: [{ name: 'robots', content: 'noindex' }],
});

type Phase = 'enter' | 'pending' | 'paid';

const phase = ref<Phase>('enter');
const amount = ref(0);
const secondsLeft = ref(DEADLINE);
const rim = ref(0);
const receivedAt = ref('');
/**
 * Como no gateway: a cobrança pendente não gera webhook. O `charge.paid` entra na fila junto com o pagamento
 * (mesma transação) e só depois o worker o entrega.
 */
const webhook = ref<'none' | 'queued' | 'delivered'>('none');
/** Muda a cada cunhagem para os anéis de impacto tocarem de novo. */
const burst = ref(0);

const status = computed(() => (phase.value === 'paid' ? EChargeStatus.PAID : EChargeStatus.PENDING));

let timers: ReturnType<typeof setTimeout>[] = [];
let frame = 0;

function at(ms: number, run: () => void) {
  timers.push(setTimeout(run, ms));
}

/** Interpola de `from` a `to` em `ms`, chamando `step` a cada quadro. */
function tween(ms: number, step: (t: number) => void, ease = (t: number) => 1 - (1 - t) ** 3) {
  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    step(ease(t));
    if (t < 1) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

function clock() {
  return new Intl.DateTimeFormat(m.value.intl, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
}

function settle() {
  phase.value = 'paid';
  amount.value = AMOUNT;
  rim.value = 1;
  secondsLeft.value = DEADLINE;
  receivedAt.value = clock();
  webhook.value = 'delivered';
}

function play() {
  timers.forEach(clearTimeout);
  timers = [];
  cancelAnimationFrame(frame);

  if (reducedMotion.value === 'reduce') {
    settle();
    return;
  }

  phase.value = 'enter';
  amount.value = 0;
  rim.value = 0;
  secondsLeft.value = DEADLINE;
  receivedAt.value = '';
  webhook.value = 'none';

  // A cobrança nasce: o valor sobe e o aro se fecha.
  at(700, () => {
    phase.value = 'pending';
    tween(1000, (t) => {
      amount.value = Math.round(AMOUNT * t);
      rim.value = t;
    });
  });

  // O prazo corre (em tempo acelerado) enquanto o Pix não chega.
  at(1900, () => {
    const spent = 6 * 60 + 20;
    tween(2100, (t) => {
      secondsLeft.value = DEADLINE - spent * t;
      rim.value = secondsLeft.value / DEADLINE;
    }, t => t);
  });

  // O Pix chega: a moeda gira e vira ouro.
  at(4300, () => {
    phase.value = 'paid';
    receivedAt.value = clock();
    webhook.value = 'queued';
    burst.value++;
  });

  at(5300, () => (webhook.value = 'delivered'));
}

onMounted(play);
onBeforeUnmount(() => {
  timers.forEach(clearTimeout);
  cancelAnimationFrame(frame);
});
</script>

<template>
  <div class="stage relative isolate grid min-h-dvh overflow-hidden bg-gold-50 text-foreground lg:h-dvh lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)_auto]">
    <!-- O fundo da tela: moedas cunhadas subindo devagar -->
    <div class="pointer-events-none fixed inset-0 -z-10" aria-hidden="true">
      <span
        v-for="(coin, i) in DRIFT"
        :key="i"
        class="drift absolute bottom-0"
        :style="{ left: `${coin.left}%`, '--dur': `${coin.duration}s`, '--delay': `${coin.delay}s` }"
      >
        <AppCoinMark status="mark" glyph="" :size="coin.size" />
      </span>
    </div>

    <!-- Texto: o nome, o que é e a porta de entrada -->
    <section class="flex flex-col justify-between gap-12 px-4 pt-4 pb-6 sm:px-8 sm:pt-6 lg:px-[clamp(32px,4.5vw,96px)] lg:pt-8 lg:pb-8">
      <div class="rise -ml-2" style="--d: 0ms">
        <AppWordmark />
      </div>

      <div class="flex flex-col">
        <h1 class="headline font-semibold text-foreground">
          <span class="line"><span class="rise" style="--d: 120ms">Mocked Payment</span></span>
          <span class="line"><span class="rise" style="--d: 220ms">Gateway</span></span>
        </h1>

        <p class="rise mt-8 max-w-[36rem] text-[clamp(17px,1.35vw,24px)] leading-[1.5] text-body" style="--d: 360ms">
          {{ m.presentation.lead }}
        </p>

        <div class="rise mt-10" style="--d: 480ms">
          <NuxtLink
            to="/"
            class="group inline-flex h-12 items-center gap-3 rounded-md bg-primary px-6 text-base font-medium text-primary-foreground transition-[background-color,transform] hover:bg-gold-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
          >
            {{ m.presentation.open }}
            <ArrowRight class="size-5 transition-transform duration-200 group-hover:translate-x-1" :stroke-width="1.75" />
          </NuxtLink>
        </div>
      </div>

      <p class="rise text-sm text-muted-foreground" style="--d: 620ms">
        {{ m.footer.createdBy }}
        <a
          :href="AUTHOR_LINKEDIN_URL"
          target="_blank"
          rel="noopener noreferrer"
          class="text-foreground underline underline-offset-4 transition-colors hover:text-link focus-visible:outline-2 focus-visible:outline-ring"
        >Vinícius Nolêto de Araújo</a>
      </p>
    </section>

    <!-- A cena: a moeda da cobrança e o recibo que acompanha -->
    <section
      class="relative flex flex-col items-center justify-center gap-[clamp(20px,3.5dvh,44px)] px-4 pt-6 pb-14 sm:px-8 lg:py-8"
      :aria-label="m.presentation.charge"
    >
      <button
        type="button"
        class="coin-stage pop relative rounded-full focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-ring"
        :aria-label="m.presentation.replay"
        @click="play"
      >
        <span v-if="burst" :key="burst" class="pointer-events-none absolute inset-0" aria-hidden="true">
          <span class="ring" style="--d: 0ms" />
          <span class="ring" style="--d: 160ms" />
          <span class="ring" style="--d: 320ms" />
        </span>
        <span class="block" :class="{ float: phase === 'paid' }">
          <PresentationCoin :paid="phase === 'paid'" :remaining="rim" :legend="m.presentation.legend" />
        </span>
      </button>

      <div class="receipt relative w-full max-w-[400px] rounded-xl bg-background p-5 sm:p-6">
        <div class="rise flex items-start justify-between gap-4" style="--d: 800ms">
          <div class="flex flex-col gap-1">
            <span class="text-sm text-muted-foreground">{{ m.presentation.charge }}</span>
            <span class="num text-[32px] leading-none font-semibold tracking-[-0.02em]">{{ formatMoney(amount) }}</span>
          </div>
          <Transition name="swap" mode="out-in">
            <ChargesStatusPill :key="status" :status="status" class="mt-0.5" />
          </Transition>
        </div>

        <div class="rise mt-5 h-5 text-sm" style="--d: 900ms">
          <Transition name="swap" mode="out-in">
            <p v-if="phase === 'paid'" key="paid" class="text-positive">
              {{ m.presentation.received }} <span class="num">{{ receivedAt }}</span>
            </p>
            <p v-else key="pending" class="text-body">
              {{ m.presentation.expiresIn }} <span class="num font-medium">{{ formatCountdown(secondsLeft) }}</span>
            </p>
          </Transition>
        </div>

        <div class="rise mt-5 flex items-center justify-between gap-4 text-sm" style="--d: 1000ms">
          <span class="flex items-center gap-1.5 text-muted-foreground">
            {{ m.presentation.webhook }}
            <Transition name="swap">
              <code v-if="webhook !== 'none'" class="font-mono text-xs text-foreground">{{ EWebhookEvent.CHARGE_PAID }}</code>
            </Transition>
          </span>
          <Transition name="swap" mode="out-in">
            <span v-if="webhook === 'delivered'" key="done" class="font-medium text-positive">{{ m.presentation.delivered }}</span>
            <!-- O pulso fica num filho: animação infinita no próprio elemento trava a saída do <Transition>. -->
            <span v-else-if="webhook === 'queued'" key="queued" class="text-[var(--pill-pending-ink)]"><span class="live-pulse">{{ m.presentation.queued }}</span></span>
            <span v-else key="none" class="text-muted-foreground">{{ m.presentation.noEvent }}</span>
          </Transition>
        </div>
      </div>
    </section>

    <!--
      Letreiro das funcionalidades, de ponta a ponta. A trilha tem duas metades iguais e anda exatamente
      meia trilha por volta: quando recomeça, a segunda metade está onde a primeira estava, e a emenda não aparece.
    -->
    <div class="marquee rise overflow-hidden bg-primary py-2 text-primary-foreground lg:col-span-2" style="--d: 700ms">
      <div class="marquee-track flex w-max">
        <ul
          v-for="half in 2"
          :key="half"
          class="flex shrink-0"
          :aria-hidden="half === 2 ? 'true' : undefined"
        >
          <template v-for="lap in 2" :key="lap">
            <li
              v-for="feature in m.presentation.features"
              :key="`${lap}-${feature}`"
              class="flex items-center gap-4 pr-4 text-[13px] font-medium whitespace-nowrap"
            >
              <span>{{ feature }}</span>
              <span class="size-1 rounded-full bg-primary-foreground" aria-hidden="true" />
            </li>
          </template>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.headline {
  display: flex;
  flex-direction: column;
  /* "Mocked Payment" ocupa ~7,4em: o tamanho acompanha a largura da coluna para o nome ficar em duas linhas. */
  font-size: clamp(40px, 10.5vw, 84px);
  line-height: 0.94;
  letter-spacing: -0.045em;
  white-space: nowrap;
}

@media (min-width: 1024px) {
  .headline {
    font-size: min(5.5vw, 16dvh);
  }
}

/* Cada linha do título sobe de dentro da própria caixa. */
.headline .line {
  display: block;
  overflow: hidden;
  padding-bottom: 0.06em;
}

.headline .line > .rise {
  display: inline-block;
  animation-name: rise-line;
  animation-duration: 1000ms;
}

.rise {
  animation: rise 800ms cubic-bezier(0.2, 0.7, 0.2, 1) var(--d, 0ms) both;
}

@keyframes rise {
  from { opacity: 0; transform: translateY(24px); }
  to { opacity: 1; transform: none; }
}

@keyframes rise-line {
  from { opacity: 0; transform: translateY(105%); }
  to { opacity: 1; transform: none; }
}

.marquee-track {
  animation: marquee 40s linear infinite;
}

@keyframes marquee {
  to { transform: translateX(-50%); }
}

.coin-stage {
  width: clamp(200px, min(44dvh, 34vw), 500px);
  perspective: 1400px;
  transition: transform 200ms ease;
}

.coin-stage:hover {
  transform: scale(1.02);
}

.coin-stage:active {
  transform: scale(0.98);
}

.pop {
  animation: pop 900ms cubic-bezier(0.34, 1.45, 0.5, 1) 300ms both;
}

@keyframes pop {
  from { opacity: 0; transform: scale(0.55) rotate(-25deg); }
  to { opacity: 1; transform: none; }
}

.float {
  animation: float 5.5s ease-in-out 1.1s infinite;
}

@keyframes float {
  0%, 100% { transform: translateY(0) rotate(0deg); }
  50% { transform: translateY(-12px) rotate(-2deg); }
}

.ring {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  border: 3px solid var(--gold-500);
  opacity: 0;
  animation: ring 1500ms cubic-bezier(0.1, 0.6, 0.3, 1) calc(500ms + var(--d)) both;
}

@keyframes ring {
  from { opacity: 0.7; transform: scale(0.95); }
  to { opacity: 0; transform: scale(1.9); }
}

.drift {
  opacity: 0;
  animation: drift var(--dur) linear var(--delay) infinite;
}

@keyframes drift {
  0% { opacity: 0; transform: translateY(40px) rotate(0deg); }
  12% { opacity: 0.5; }
  80% { opacity: 0.35; }
  100% { opacity: 0; transform: translateY(-100dvh) rotate(200deg); }
}

.swap-enter-active,
.swap-leave-active {
  transition: opacity 220ms ease, transform 220ms ease;
}

.swap-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.swap-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (prefers-reduced-motion: reduce) {
  .rise,
  .headline .line > .rise,
  .marquee-track,
  .pop,
  .float,
  .ring {
    animation: none;
  }

  .drift {
    display: none;
  }

  .coin-stage:hover,
  .coin-stage:active {
    transform: none;
  }
}
</style>
