<script setup lang="ts">
import type { DocsEvent } from '~/content/docs/types';

defineProps<{ head: [string, string]; rows: DocsEvent[]; exampleLabel: string }>();
</script>

<!--
  Lista em grid, não <table>: uma tabela cresce até a linha mais longa do exemplo e ganha
  scroll horizontal. Aqui o exemplo fica preso à largura da coluna.
-->
<template>
  <div class="rounded-lg border text-sm">
    <div class="hidden grid-cols-[10rem_minmax(0,1fr)] gap-4 border-b border-rule px-4 py-2.5 text-xs text-muted-foreground sm:grid">
      <span>{{ head[0] }}</span>
      <span>{{ head[1] }}</span>
    </div>
    <div class="divide-y divide-rule">
      <div v-for="row in rows" :key="row.name" class="grid gap-1 px-4 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-x-4">
        <span class="font-mono text-[13px]">{{ row.name }}</span>
        <p class="text-body">
          <DocsInline :text="row.description" />
        </p>
        <!-- O exemplo fica colado ao evento, como o corpo de uma rota; evento sem dados não tem exemplo. -->
        <DocsCodeBlock v-if="row.example" :code="row.example" lang="json" :title="exampleLabel" compact class="mt-1.5 sm:col-span-2" />
      </div>
    </div>
  </div>
</template>
