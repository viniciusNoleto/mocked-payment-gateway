import { expect, type Locator, type Page } from '@playwright/test';

/** Escolhe uma opção num Select do shadcn (reka-ui): abre o combobox e clica na opção pelo nome. */
export async function choose(page: Page, trigger: Locator, option: string | RegExp) {
  await trigger.click();
  await page.getByRole('option', { name: option }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
}

/** Toast do vue-sonner com o texto dado. */
export function toast(page: Page, text: string | RegExp) {
  return page.locator('[data-sonner-toast]').filter({ hasText: text });
}

/** Linha da fila de cobranças, pelo rótulo acessível ("Cobrança de R$ 12,34 de Loja"). */
export function chargeRow(page: Page, amount: string, client: string) {
  return page.getByRole('button', { name: `Cobrança de ${amount} de ${client}` });
}

/** "R$ 12,34" com o espaço que o Intl usa (NBSP). */
export function brl(cents: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** O selo de status do detalhe (o texto "Paga" sozinho também aparece em "Paga em"). */
export function statusPill(scope: Locator, label: 'Aguardando' | 'Paga' | 'Expirada' | 'Cancelada') {
  return scope.getByText(label, { exact: true }).first();
}
