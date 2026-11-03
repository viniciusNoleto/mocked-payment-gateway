import { expect, test } from '../support/fixtures';

test.describe('presentation', () => {
  test('plays the charge until the coin is minted and links to the panel', async ({ page }) => {
    await page.goto('/presentation');

    await expect(page).toHaveTitle('Mocked Payment Gateway');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Mocked Payment\s*Gateway/);
    // Fora da navegação do painel: a tela não usa o layout com a sidebar.
    await expect(page.getByRole('navigation', { name: 'Principal' })).toHaveCount(0);

    // Pendente não gera webhook: o charge.paid só aparece depois do pagamento.
    await expect(page.getByText('Aguardando', { exact: true })).toBeVisible();
    await expect(page.getByText('nenhum evento ainda')).toBeVisible();
    await expect(page.getByText('charge.paid')).toHaveCount(0);

    await expect(page.getByText('Paga', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('charge.paid')).toBeVisible();
    await expect(page.getByText('entregue · 200')).toBeVisible({ timeout: 10_000 });

    // A moeda é um botão que toca a cena de novo.
    await page.getByRole('button', { name: 'Cunhar a moeda de novo' }).click();
    await expect(page.getByText('Aguardando', { exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Abrir o painel' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Cobranças ao vivo' })).toBeVisible();
  });
});
