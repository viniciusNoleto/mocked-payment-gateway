<script setup lang="ts">
import { Menu } from '@lucide/vue';

const route = useRoute();
const { m } = useI18n();
const stream = useGatewayStream();

onMounted(() => stream.connect());

const menuOpen = ref(false);

/** O scroll é do `<main>`, não da janela: o router não o zera sozinho ao trocar de página. */
const mainEl = ref<HTMLElement | null>(null);
watch(() => route.path, () => mainEl.value?.scrollTo({ top: 0 }));

type NavKey = keyof typeof m.value.nav;

/** As páginas declaram `section` e `title` como chaves de `m.nav`, então o breadcrumb segue o idioma. */
const crumb = computed(() => ({
  section: m.value.nav[(route.meta.section as NavKey | undefined) ?? 'panel'],
  title: route.meta.title ? m.value.nav[route.meta.title as NavKey] : '',
}));

useHead({
  title: computed(() => (crumb.value.title ? `${crumb.value.title} · Mocked Payment Gateway` : 'Mocked Payment Gateway')),
  // O `<html lang>` é do unhead: gravar direto no DOM seria desfeito na próxima atualização do head.
  htmlAttrs: { lang: computed(() => m.value.intl) },
});
</script>

<template>
  <!-- Moldura fixa: sidebar, barra superior e rodapé ficam parados; só o <main> rola. -->
  <div class="flex h-dvh flex-col overflow-hidden bg-frame lg:grid lg:grid-cols-[228px_minmax(0,1fr)] lg:grid-rows-[48px_minmax(0,1fr)_auto]">
    <aside class="hidden flex-col gap-8 px-3 pt-2.5 pb-4 lg:row-span-3 lg:flex">
      <AppWordmark />
      <AppNav />
      <AppPreferences class="mt-auto px-2" />
    </aside>

    <header class="z-30 flex h-12 shrink-0 items-center gap-3 bg-frame px-4 lg:pr-6 lg:pl-0">
      <Button variant="ghost" size="icon-sm" class="lg:hidden" :aria-label="m.nav.openMenu" @click="menuOpen = true">
        <Menu class="size-5" :stroke-width="1.5" />
      </Button>

      <p class="flex min-w-0 items-center gap-2 text-sm">
        <span class="hidden text-muted-foreground sm:inline">{{ crumb.section }}</span>
        <span class="hidden text-nickel-400 sm:inline" aria-hidden="true">/</span>
        <span class="truncate font-medium">{{ crumb.title }}</span>
      </p>

      <div class="ml-auto flex items-center gap-4">
        <AppStreamStatus />
      </div>
    </header>

    <!-- O arredondamento fica num invólucro com overflow-hidden: no próprio elemento que rola, a barra de rolagem escapa dos cantos. -->
    <div class="flex min-h-0 flex-1 flex-col bg-background lg:mr-2 lg:overflow-hidden lg:rounded-sheet lg:border">
      <main ref="mainEl" class="min-h-0 flex-1 overflow-y-auto">
        <slot />
      </main>
    </div>

    <AppAttributionFooter />

    <Sheet v-model:open="menuOpen">
      <SheetContent side="left" class="w-[280px] gap-8 bg-frame px-3 pt-3 pb-5">
        <SheetTitle class="sr-only">
          {{ m.nav.menu }}
        </SheetTitle>
        <AppWordmark />
        <AppNav @navigate="menuOpen = false" />
        <AppPreferences class="mt-auto px-2" />
      </SheetContent>
    </Sheet>
  </div>
</template>
