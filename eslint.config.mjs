// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs';

/**
 * Regras do @nuxt/eslint (TypeScript + Vue). Formatação fica fora: o objetivo aqui é pegar erro e código
 * morto (imports sem uso, variáveis esquecidas), não reabrir discussão de estilo.
 */
export default withNuxt(
  {
    ignores: ['app/components/ui/**', 'server/db/migrations/**', '.taste-skill/**', 'videos/**', 'test-results*/**'],
  },
  {
    // Nos testes, payloads de webhook e respostas cruas são lidos campo a campo: tipar cada um não paga o custo.
    files: ['tests/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    rules: {
      // Variáveis prefixadas com _ são descartes de propósito (desestruturação para remover uma chave).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
    },
  },
);
