import type { MaybeRefOrGetter } from 'vue';
import { pickActiveSection } from '~/utils/activeSection';

/** Linha de leitura: um pouco abaixo do topo, para a seção valer assim que o título dela assenta lá em cima. */
const READING_LINE_PX = 96;
/** Sem rolagem por este tempo, a navegação por clique terminou. */
const SCROLL_IDLE_MS = 150;

/** O ancestral que de fato rola (no painel é o `<main>` do layout, não a janela). */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * Seção que o leitor está vendo, para o "Nesta página" destacar. Lê a posição das seções a cada
 * rolagem (no máximo uma vez por frame). Depois de um clique no índice, o destino vale até a rolagem
 * parar: perto do fim da página a seção clicada pode não chegar à linha de leitura.
 */
export function useActiveSection(anchor: Ref<HTMLElement | null>, ids: MaybeRefOrGetter<string[]>) {
  const active = ref<string | null>(null);
  let container: HTMLElement | null = null;
  let frame = 0;
  let pinned: string | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const measure = () => {
    frame = 0;
    if (!container) return;
    const list = toValue(ids);
    const top = container.getBoundingClientRect().top;
    const tops = list.map(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) - top);
    const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
    active.value = pinned ?? pickActiveSection(list, tops, READING_LINE_PX, atBottom);
  };

  const onScroll = () => {
    if (pinned) {
      clearTimeout(idle);
      idle = setTimeout(() => {
        pinned = null;
      }, SCROLL_IDLE_MS);
    }
    if (!frame) frame = requestAnimationFrame(measure);
  };

  /** Chamado no clique de um item do índice. */
  const pin = (id: string) => {
    pinned = id;
    active.value = id;
    clearTimeout(idle);
    // Se a página já está no lugar, não haverá rolagem para soltar o destino.
    idle = setTimeout(() => {
      pinned = null;
    }, SCROLL_IDLE_MS * 4);
  };

  onMounted(() => {
    if (!anchor.value) return;
    container = scrollParent(anchor.value);
    container?.addEventListener('scroll', onScroll, { passive: true });
    measure();
  });

  onBeforeUnmount(() => {
    container?.removeEventListener('scroll', onScroll);
    cancelAnimationFrame(frame);
    clearTimeout(idle);
  });

  watch(() => toValue(ids), () => nextTick(measure));

  return { active, pin };
}
