import type { ICentralMerchant } from '#shared/resources/merchant/models/Merchant';
import { central, envelope, expect, integration, test, uniqueName } from '../support/fixtures';
import { choose, toast } from '../support/ui';

test.describe('clients page', () => {
  test('creates a client and shows its credentials once', async ({ page, request }) => {
    const name = uniqueName('Loja UI');
    await page.goto('/clientes');

    await page.getByRole('button', { name: 'Novo cliente' }).click();
    const dialog = page.getByRole('dialog', { name: 'Novo cliente' });
    await expect(dialog.getByRole('button', { name: 'Criar cliente' })).toBeDisabled();
    await dialog.getByLabel('Nome').fill(name);
    await dialog.getByLabel(/URL do webhook/).fill('http://host.docker.internal:8000/webhooks/pix');
    await dialog.getByRole('button', { name: 'Criar cliente' }).click();

    await expect(toast(page, 'Cliente criado.')).toBeVisible();
    const keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
    await expect(keyDialog).toContainText(name);
    const env = await keyDialog.locator('pre').innerText();
    const apiKey = env.match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;
    expect(env).toContain(`PIX_GATEWAY_URL=${new URL(page.url()).origin}`);
    expect(env).toMatch(/PIX_WEBHOOK_SECRET=whsec_\w+/);

    // A chave mostrada funciona na API de integração.
    expect((await integration(request, apiKey).get('/api/me')).status()).toBe(200);

    await keyDialog.getByRole('button', { name: 'Já guardei' }).click();
    await expect(keyDialog).toBeHidden();

    const list = page.getByRole('navigation', { name: 'Clientes' });
    const item = list.getByRole('button', { name: new RegExp(name) });
    await expect(item).toHaveAttribute('aria-current', 'true');
    await expect(item).toContainText('http://host.docker.internal:8000/webhooks/pix');
    await expect(item).toContainText('nada aguardando');
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    await expect(page).toHaveURL(/\?id=/);

    const id = new URL(page.url()).searchParams.get('id')!;
    await expect(page.getByText(`${apiKey.slice(0, 13)}…`)).toBeVisible();
    await central(request).deleteMerchant(id);
  });

  test('shows a validation message when the server refuses the client', async ({ page }) => {
    await page.goto('/clientes');

    await page.getByRole('button', { name: 'Novo cliente' }).click();
    const dialog = page.getByRole('dialog', { name: 'Novo cliente' });
    await dialog.getByLabel('Nome').fill('Loja');
    // O input type=url aceita, mas o gateway só aceita http(s).
    await dialog.getByLabel(/URL do webhook/).fill('ftp://loja.test/hook');
    await dialog.getByRole('button', { name: 'Criar cliente' }).click();

    await expect(toast(page, 'Dados inválidos. Confira os campos: webhook_url.')).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test('edits the webhook and the receiver data', async ({ page, request, merchant }) => {
    await page.goto(`/clientes?id=${merchant.id}`);
    await expect(page.getByRole('heading', { level: 2, name: merchant.name })).toBeVisible();

    await page.locator('#detail-webhook').fill('https://loja.test/webhooks');
    await choose(page, page.locator('#detail-auth'), 'Segredo no X-Webhook-Token');
    await choose(page, page.locator('#detail-payload'), 'Só o txid');
    await page.locator('#detail-name').fill(`${merchant.name} Editado`);
    await page.locator('#detail-pix').fill('pix@loja.test');
    await page.locator('#detail-city').fill('NATAL');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();

    await expect(toast(page, 'Cliente atualizado.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: `${merchant.name} Editado` })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Clientes' }).getByRole('button', { name: new RegExp(`${merchant.name} Editado`) })).toContainText('https://loja.test/webhooks');

    expect(await central(request).getMerchant(merchant.id)).toMatchObject({
      name: `${merchant.name} Editado`,
      webhook_url: 'https://loja.test/webhooks',
      webhook_auth_mode: 'token',
      webhook_payload_mode: 'minimal',
      pix_key: 'pix@loja.test',
      city: 'NATAL',
    });

    await page.reload();
    await expect(page.locator('#detail-auth')).toContainText('Segredo no X-Webhook-Token');
    await expect(page.locator('#detail-payload')).toContainText('Só o txid');

    await page.locator('#detail-webhook').fill('');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(toast(page, 'Cliente atualizado.').first()).toBeVisible();
    await expect.poll(async () => (await central(request).getMerchant(merchant.id)).webhook_url).toBeNull();
  });

  test('rotates the api key after confirmation, invalidating the old one', async ({ page, request, merchant }) => {
    await page.goto(`/clientes?id=${merchant.id}`);

    await page.getByRole('button', { name: 'Gerar nova API key' }).click();
    const confirm = page.getByRole('dialog', { name: 'Gerar nova API key' });
    await confirm.getByRole('button', { name: 'Voltar' }).click();
    await expect(confirm).toBeHidden();
    expect((await integration(request, merchant.api_key).get('/api/me')).status()).toBe(200);

    await page.getByRole('button', { name: 'Gerar nova API key' }).click();
    await confirm.getByRole('button', { name: 'Gerar nova API key' }).click();

    const keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
    const newKey = (await keyDialog.locator('pre').innerText()).match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;
    expect(newKey).not.toBe(merchant.api_key);
    await keyDialog.getByRole('button', { name: 'Já guardei' }).click();

    await expect(page.getByText(`${newKey.slice(0, 13)}…`)).toBeVisible();
    expect((await integration(request, merchant.api_key).get('/api/me')).status()).toBe(401);
    expect((await integration(request, newKey).get('/api/me')).status()).toBe(200);
  });

  test('reveals, copies and rotates the webhook secret', async ({ page, request, merchant }) => {
    await page.goto(`/clientes?id=${merchant.id}`);
    const secret = merchant.webhook_secret;

    await expect(page.getByText(`${secret.slice(0, 8)}${'•'.repeat(20)}`)).toBeVisible();
    await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mostrar' }).click();
    await expect(page.getByText(secret, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ocultar' }).click();
    await expect(page.getByText(secret, { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: `Segredo do webhook: ${secret}` }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(secret);

    await page.getByRole('button', { name: 'Gerar novo segredo' }).click();
    await page.getByRole('dialog', { name: 'Gerar novo segredo' }).getByRole('button', { name: 'Gerar novo segredo' }).click();
    await expect(toast(page, 'Novo segredo do webhook gerado.')).toBeVisible();

    const rotated = (await central(request).getMerchant(merchant.id)).webhook_secret;
    expect(rotated).not.toBe(secret);
    await expect(page.getByText(rotated, { exact: true })).toBeVisible();
  });

  test('saves the simulation scenarios', async ({ page, request, merchant }) => {
    await page.goto(`/clientes?id=${merchant.id}`);
    const scenarios = page.getByRole('region', { name: 'Simulação' }).or(page.locator('section[aria-labelledby="simulation-title"]'));
    await expect(scenarios.getByText('Nenhum cenário ativo')).toBeVisible();

    await page.locator('#sim-outage').click();
    await page.locator('#sim-latency').fill('250');
    await page.locator('#sim-failure').fill('5');
    await page.locator('#sim-drop').click();
    await page.locator('#sim-delay').fill('30');
    await page.locator('#sim-duplicates').fill('2');
    await page.locator('#sim-autopay').click();
    await page.getByRole('spinbutton', { name: 'Segundos até pagar' }).fill('20');
    await page.getByRole('button', { name: 'Salvar cenários' }).click();

    await expect(toast(page, 'Cenários de simulação salvos.')).toBeVisible();
    await expect(scenarios.getByText('7 cenários ativos')).toBeVisible();
    expect((await central(request).getMerchant(merchant.id)).simulation_settings).toEqual({
      outage: true,
      latency_ms: 250,
      failure_rate: 5,
      webhook_drop: true,
      webhook_delay_seconds: 30,
      webhook_duplicates: 2,
      auto_pay_after_seconds: 20,
    });

    // O efeito vale na API de integração do cliente.
    expect((await integration(request, merchant.api_key).get('/api/me')).status()).toBe(503);

    await page.reload();
    await expect(page.locator('#sim-latency')).toHaveValue('250');
    await expect(page.locator('#sim-outage')).toHaveAttribute('data-state', 'checked');

    await page.locator('#sim-outage').click();
    await page.locator('#sim-autopay').click();
    await page.getByRole('button', { name: 'Salvar cenários' }).click();
    await expect(scenarios.getByText('5 cenários ativos')).toBeVisible();
    expect((await central(request).getMerchant(merchant.id)).simulation_settings).toMatchObject({ outage: false, auto_pay_after_seconds: null });
  });

  test('sends a Pix without charge', async ({ page, request, merchant }) => {
    await page.goto(`/clientes?id=${merchant.id}`);
    const amount = page.getByRole('textbox', { name: 'Valor do Pix' });

    await amount.fill('abc');
    await expect(page.getByRole('button', { name: 'Enviar Pix' })).toBeDisabled();
    await amount.fill('12,34');
    await page.getByRole('button', { name: 'Enviar Pix' }).click();

    await expect(toast(page, 'Pix sem cobrança recebido.')).toBeVisible();
    const received = await envelope(await integration(request, merchant.api_key).get('/api/received?with_charge=false'));
    expect(received.data.items).toEqual([expect.objectContaining({ amount: 1234, txid: null })]);
  });

  test('shows the client counts and links to its charges', async ({ page, request, merchant }) => {
    const api = integration(request, merchant.api_key);
    await api.createCharge();
    await api.createCharge();
    const cancelled = await api.createCharge();
    await api.patch(`/api/charges/${cancelled.txid}/cancel`);

    await page.goto(`/clientes?id=${merchant.id}`);
    await expect(page.getByText(/2 aguardando · 3 cobranças/)).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Clientes' }).getByRole('button', { name: new RegExp(merchant.name) })).toContainText('2 aguardando');

    await page.getByRole('link', { name: 'Ver cobranças' }).click();
    await expect(page).toHaveURL(`/?cliente=${merchant.id}`);
    await expect(page.getByRole('combobox', { name: 'Cliente' })).toContainText(merchant.name);
  });

  test('deletes a client after confirmation', async ({ page, request }) => {
    const doomed = await central(request).createMerchant();
    await page.goto(`/clientes?id=${doomed.id}`);

    await page.getByRole('button', { name: 'Remover', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: `Remover ${doomed.name} e todas as cobranças dele?` });
    await confirm.getByRole('button', { name: 'Remover' }).click();

    await expect(toast(page, 'Cliente removido.')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Clientes' }).getByRole('button', { name: new RegExp(doomed.name) })).toHaveCount(0);
    expect((await request.get(`/api/central/merchants/${doomed.id}`)).status()).toBe(404);
  });

  test('handles an empty list and a failing list', async ({ page }) => {
    await page.route('**/api/central/merchants?*', route => route.fulfill({
      json: { success: true, code: 'ok', data: { items: [] as ICentralMerchant[], meta: { page: 1, per_page: 100, total: 0, last_page: 1 } }, message: {} },
    }));
    await page.goto('/clientes');

    await expect(page.getByText('Nenhum cliente ainda.')).toBeVisible();
    await expect(page.getByText('Selecione um cliente para ver as credenciais, o webhook e a simulação.')).toBeVisible();
    await expect(page.getByText('Cada cliente é um sistema que integra com o gateway. Crie um para gerar a API key dele.')).toBeVisible();

    await page.unroute('**/api/central/merchants?*');
    await page.route('**/api/central/merchants?*', route => route.fulfill({
      status: 500,
      json: { success: false, code: 'server_error', data: null, message: { 'pt-br': 'Erro inesperado. Tente novamente.', 'es-mx': '', 'en-us': '' } },
    }));
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Clientes' })).toContainText('Erro inesperado. Tente novamente.');
  });
});
