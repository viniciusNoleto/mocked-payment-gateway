import { expect, test } from '../support/fixtures';
import { choose } from '../support/ui';

test.describe('layout', () => {
  test('navigates through every page with the breadcrumb and the tab title', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    const header = page.locator('header').first();

    await expect(page).toHaveTitle('Cobranças ao vivo · Mocked Payment Gateway');
    await expect(page.getByRole('heading', { level: 1, name: 'Cobranças ao vivo' })).toBeVisible();

    const pages: [string, string, string][] = [
      ['Clientes', '/clientes', 'Clientes'],
      ['Playground', '/playground', 'Playground'],
      ['Como funciona', '/docs', 'Como funciona'],
      ['Integração', '/docs/integracao', 'Integração'],
      ['Webhooks', '/docs/webhooks', 'Webhooks'],
      ['Simulação', '/docs/simulacao', 'Simulação'],
      ['Referência da API', '/docs/api', 'Referência da API'],
      ['Cobranças ao vivo', '/', 'Cobranças ao vivo'],
    ];

    for (const [link, path, heading] of pages) {
      await nav.getByRole('link', { name: link }).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      await expect(header).toContainText(link);
      await expect(page).toHaveTitle(`${link} · Mocked Payment Gateway`);
      await expect(nav.getByRole('link', { name: link })).toHaveClass(/font-medium/);
    }

    await page.goto('/docs/api');
    await expect(header).toContainText('Documentação');
  });

  test('shows the live connection status', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('status').filter({ hasText: 'Ao vivo' })).toBeVisible();
  });

  test('switches the language and remembers it', async ({ page }) => {
    await page.goto('/');

    await choose(page, page.locator('#pref-language'), 'English');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live charges');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Clients' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live charges');

    await choose(page, page.locator('#pref-language'), 'Español');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobros en vivo');
    await expect(page.getByRole('status').filter({ hasText: 'En vivo' })).toBeVisible();

    await choose(page, page.locator('#pref-language'), 'Português');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobranças ao vivo');
  });

  test('updates <html lang> with the language, also after navigating and reloading', async ({ page }) => {
    const html = page.locator('html');
    await page.goto('/');
    await expect(html).toHaveAttribute('lang', 'pt-BR');

    await choose(page, page.locator('#pref-language'), 'English');
    await expect(html).toHaveAttribute('lang', 'en-US');

    // Trocar de página muda o título: o head é atualizado de novo e o lang não pode voltar.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Clients' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clients');
    await expect(html).toHaveAttribute('lang', 'en-US');

    await page.reload();
    await expect(html).toHaveAttribute('lang', 'en-US');

    await choose(page, page.locator('#pref-language'), 'Español');
    await expect(html).toHaveAttribute('lang', 'es-MX');
  });

  test('switches the theme and remembers it', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const html = page.locator('html');
    const themes = page.getByRole('radiogroup', { name: 'Tema' });

    await themes.getByRole('radio', { name: 'Escuro' }).click();
    await expect(html).toHaveClass(/dark/);
    await expect(themes.getByRole('radio', { name: 'Escuro' })).toHaveAttribute('aria-checked', 'true');
    // O fundo da página fica no invólucro do <main> (o <main> só rola e é transparente).
    const sheet = page.locator('main').locator('..');
    const darkBackground = await sheet.evaluate(element => getComputedStyle(element).backgroundColor);
    expect(darkBackground).not.toBe('rgba(0, 0, 0, 0)');

    await page.reload();
    await expect(html).toHaveClass(/dark/);

    await themes.getByRole('radio', { name: 'Claro' }).click();
    await expect(html).not.toHaveClass(/dark/);
    expect(await sheet.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(darkBackground);

    await themes.getByRole('radio', { name: 'Sistema' }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveClass(/dark/);
  });

  test('opens the menu on small screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeHidden();
    await page.getByRole('button', { name: 'Abrir menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await menu.getByRole('link', { name: 'Clientes' }).click();

    await expect(page).toHaveURL('/clientes');
    await expect(menu).toBeHidden();
  });
});
