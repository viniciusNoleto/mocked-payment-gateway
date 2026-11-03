import { expect, test } from '../support/fixtures';
import { choose } from '../support/ui';

const PAGES = [
  { path: '/docs', title: 'Como funciona', next: 'Integração' },
  { path: '/docs/integracao', title: 'Integração', next: 'Webhooks' },
  { path: '/docs/webhooks', title: 'Webhooks', next: 'Simulação' },
  { path: '/docs/simulacao', title: 'Simulação', next: 'Referência da API' },
  { path: '/docs/api', title: 'Referência da API', next: null },
];

test.describe('documentation', () => {
  for (const { path, title, next } of PAGES) {
    test(`${path} renders with its table of contents`, async ({ page }) => {
      await page.goto(path);

      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      const toc = page.getByRole('navigation', { name: 'Nesta página' });
      const anchors = toc.getByRole('link');
      expect(await anchors.count()).toBeGreaterThan(1);

      // Cada item do índice leva a uma seção que existe, com o mesmo título.
      for (const anchor of await anchors.all()) {
        const id = (await anchor.getAttribute('href'))!.slice(1);
        await expect(page.locator(`[id="${id}"]`)).toContainText((await anchor.innerText()).trim());
      }

      if (next) {
        await expect(page.getByRole('link', { name: new RegExp(`A seguir\\s*${next}`) })).toBeVisible();
      } else {
        await expect(page.getByText('A seguir', { exact: true })).toHaveCount(0);
      }
    });
  }

  test('the "next" links walk through the docs in order', async ({ page }) => {
    await page.goto('/docs');

    for (const { title, next } of PAGES) {
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      if (!next) break;
      await page.getByRole('link', { name: new RegExp(`A seguir\\s*${next}`) }).click();
    }

    await expect(page).toHaveURL('/docs/api');
  });

  test('the table of contents follows the section being read', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/docs/api');

    const toc = page.getByRole('navigation', { name: 'Nesta página' });
    const current = toc.locator('[aria-current="location"]');
    await expect(current).toHaveText('Convenções');

    // Rolando até uma seção do meio, o destaque vai junto.
    await page.locator('#recebidos').evaluate(section => section.scrollIntoView({ block: 'start' }));
    await expect(current).toHaveText('Pix recebidos');

    // No fim da página vale a última seção, mesmo curta.
    await page.locator('main').evaluate(main => main.scrollTo({ top: main.scrollHeight }));
    await expect(current).toHaveText('Códigos');

    // Clicar no índice destaca o destino, mesmo que ele não chegue ao topo.
    await toc.getByRole('link', { name: 'Eventos em tempo real' }).click();
    await expect(current).toHaveText('Eventos em tempo real');
    await expect(current).toHaveCount(1);
  });

  test('the overview shows the charge lifecycle and links to the panel', async ({ page }) => {
    await page.goto('/docs');

    const lifecycle = page.locator('figure').filter({ hasText: 'pending' }).first();
    for (const event of ['charge.paid', 'charge.expired', 'charge.cancelled']) await expect(lifecycle).toContainText(event);

    await page.getByRole('article').getByRole('link', { name: 'Clientes', exact: true }).first().click();
    await expect(page).toHaveURL('/clientes');
  });

  test('examples use this gateway url, and the language choice applies to every example', async ({ page, baseURL }) => {
    await page.goto('/docs/integracao');

    await expect(page.locator('pre').filter({ hasText: 'PIX_GATEWAY_URL=' }).first()).toContainText(`PIX_GATEWAY_URL=${baseURL}`);

    const tabLists = page.getByRole('tablist', { name: 'Code' });
    const first = tabLists.first();
    await expect(first.getByRole('tab', { name: 'curl' })).toHaveAttribute('aria-selected', 'true');
    await expect(first.locator('xpath=ancestor::figure').locator('pre')).toContainText(`curl -X POST ${baseURL}/api/charges`);

    await first.getByRole('tab', { name: 'Node' }).click();
    await expect(first.getByRole('tab', { name: 'Node' })).toHaveAttribute('aria-selected', 'true');
    await expect(first.locator('xpath=ancestor::figure').locator('pre')).not.toContainText('curl -X POST');

    // A escolha vale para os outros exemplos e sobrevive ao recarregar.
    for (const list of await tabLists.all()) await expect(list.getByRole('tab', { name: 'Node' })).toHaveAttribute('aria-selected', 'true');
    await page.reload();
    await expect(tabLists.first().getByRole('tab', { name: 'Node' })).toHaveAttribute('aria-selected', 'true');
  });

  test('copies a code example', async ({ page, baseURL }) => {
    await page.goto('/docs/integracao');
    const env = page.locator('figure').filter({ hasText: 'PIX_GATEWAY_URL=' }).first();

    await env.getByRole('button', { name: 'Copiar' }).click();

    await expect(env.getByRole('button', { name: 'Copiado' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`PIX_GATEWAY_URL=${baseURL}`);
  });

  test('the API reference lists only integration routes and expands the body fields', async ({ page }) => {
    await page.goto('/docs/api');
    const main = page.getByRole('main');

    for (const route of ['/api/charges', '/api/charges/:txid', '/api/charges/:txid/cancel', '/api/received', '/api/received/:e2e_id', '/api/me', '/api/events']) {
      await expect(main.getByRole('cell', { name: route, exact: true }).first()).toBeVisible();
    }
    await expect(main).not.toContainText('/api/central');
    await expect(main).not.toContainText('/api/simulate');

    const more = main.getByText('Ver mais sobre o corpo');
    await expect(main.getByRole('cell', { name: 'payer.document' })).toBeHidden();
    await more.click();
    await expect(main.getByRole('cell', { name: 'payer.document' })).toBeVisible();
    await expect(main.getByText('obrigatório')).toBeVisible();
    await main.getByText('Ver menos').click();
    await expect(main.getByRole('cell', { name: 'payer.document' })).toBeHidden();

    await expect(main.getByRole('cell', { name: 'gateway_unavailable' })).toBeVisible();
  });

  test('follows the panel language', async ({ page }) => {
    await page.goto('/docs/api');

    await choose(page, page.locator('#pref-language'), 'English');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('API reference');
    await expect(page.getByText('See more about the body')).toBeVisible();

    await choose(page, page.locator('#pref-language'), 'Español');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Referencia de la API');
  });
});
