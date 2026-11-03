<script setup lang="ts">
const AUTHOR_LINKEDIN_URL = 'https://www.linkedin.com/in/vin%C3%ADcius-nol%C3%AAto-de-ara%C3%BAjo/';

const { m } = useI18n();
</script>

<template>
  <footer class="flex h-10 shrink-0 items-center justify-center px-4 text-xs text-muted-foreground lg:pr-6 lg:pl-0">
    <span>
      {{ m.footer.createdBy }}
      <a
        :href="AUTHOR_LINKEDIN_URL"
        target="_blank"
        rel="noopener noreferrer"
        class="underline underline-offset-2 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >Vinícius Nolêto de Araújo</a>
    </span>
  </footer>
</template>
