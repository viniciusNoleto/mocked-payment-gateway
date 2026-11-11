/**
 * A central não tem login: quem alcança a porta vê segredos de webhook, cria clientes e paga cobranças.
 * O padrão no código é desligada; quando alguém liga, o log da subida deixa isso explícito.
 */
export default defineNitroPlugin(() => {
  if (import.meta.prerender) return;

  if (useRuntimeConfig().centralEnabled) {
    console.warn('[central] NUXT_CENTRAL_ENABLED=true: painel e /api/central/* abertos, sem login. Não exponha esta porta fora da sua máquina ou rede de testes.');
  }
});
