import tailwindcss from '@tailwindcss/vite';

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  devtools: { enabled: false },

  modules: ['shadcn-nuxt', '@nuxt/eslint'],

  css: ['~/assets/css/main.css', 'vue-sonner/style.css'],

  // O painel é uma SPA ao vivo (SSE + TanStack Query) sobre a central: renderizar no servidor não acrescenta nada.
  ssr: false,

  app: {
    head: {
      htmlAttrs: { lang: 'pt-BR' },
      title: 'Mocked Payment Gateway',
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap' },
      ],
    },
  },

  shadcn: {
    prefix: '',
    componentDir: './app/components/ui',
  },

  runtimeConfig: {
    // Central aberta (/api/central/* e o painel): vê e gerencia todos os clientes, sem login.
    // Desligada por padrão: quem sobe o gateway liga de propósito (NUXT_CENTRAL_ENABLED=true, como no .env.example).
    centralEnabled: false,
    // URL pública do gateway, usada na URL de location embutida no BR Code.
    publicBaseUrl: 'http://localhost:3000',
    // Como o próprio servidor se alcança: o worker entrega aqui os webhooks das cobranças do playground.
    internalBaseUrl: 'http://127.0.0.1:3000',
    // Worker em processo: entrega de webhooks, expiração e auto-pagamento.
    workerEnabled: true,
    workerIntervalMs: 1000,
    webhookTimeoutMs: 5000,
    // Segundos entre retentativas de webhook. A primeira entrega é imediata.
    webhookRetrySchedule: '10,30,60,300,900,1800,3600,7200,14400,28800',
    // Dias de histórico de webhooks (entregas, tentativas e o que o playground recebeu) antes da limpeza.
    retentionDays: 30,
  },

  typescript: {
    strict: true,
  },

  // Os testes e2e (Playwright) compilam numa pasta própria: o .nuxt do servidor de desenvolvimento fica intacto.
  ...(process.env.E2E_BUILD ? { buildDir: '.nuxt-e2e', nitro: { output: { dir: '.output-e2e' } } } : {}),

  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      include: ['@tanstack/vue-query'],
    },
  },
});
