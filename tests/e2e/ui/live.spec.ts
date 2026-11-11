import type { ICentralCharge } from '#shared/resources/charge/models/Charge';
import { central, expect, integration, test } from '../support/fixtures';
import { brl, chargeRow, choose, escapeRegExp, statusPill, toast } from '../support/ui';

test.describe('live charges page', () => {
  test('creates a test charge from the dialog and opens its detail', async ({ page, request, merchant }) => {
    await page.goto(`/?cliente=${merchant.id}`);
    await expect(page.getByRole('button', { name: 'Criar uma cobrança de teste' })).toBeVisible();

    await page.getByRole('button', { name: 'Nova cobrança de teste' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
    await expect(dialog.locator('#new-client')).toContainText(merchant.name);
    await dialog.getByLabel('Valor').fill('0');
    await expect(dialog.getByRole('button', { name: 'Criar cobrança' })).toBeDisabled();
    await dialog.getByLabel('Valor').fill('12,34');
    await choose(page, dialog.locator('#new-expires'), '5 minutos');
    await dialog.getByLabel('Descrição').fill('Pedido UI');
    await dialog.getByRole('button', { name: 'Criar cobrança' }).click();

    await expect(toast(page, `Cobrança criada. ${brl(1234)} · ${merchant.name}`)).toBeVisible();
    await expect(dialog).toBeHidden();

    const row = chargeRow(page, brl(1234), merchant.name);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Pedido UI');
    await expect(row).toHaveAttribute('aria-pressed', 'true');

    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    await expect(detail.getByRole('heading', { name: brl(1234) })).toBeVisible();
    await expect(detail).toContainText('Aguardando');
    await expect(detail).toContainText(/Expira em 0?4:\d\d ·\s+Pedido UI/);

    const [charge] = (await (await request.get(`/api/central/charges?merchant_id=${merchant.id}`)).json()).data.items as ICentralCharge[];
    expect(charge).toMatchObject({ amount: 1234, description: 'Pedido UI', expires_in: 300 });
    await expect(detail.getByText(charge!.qr_code)).toBeVisible();
    await expect(detail.getByText(charge!.txid, { exact: true })).toBeVisible();
  });

  test('creates a charge that pays itself', async ({ page, request, merchant }) => {
    await page.goto(`/?cliente=${merchant.id}`);

    await page.getByRole('button', { name: 'Nova cobrança de teste' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
    await dialog.getByLabel('Valor').fill('3,00');
    await dialog.locator('#new-autopay').click();
    await dialog.getByRole('spinbutton', { name: 'Segundos até pagar' }).fill('1');
    await dialog.getByRole('button', { name: 'Criar cobrança' }).click();

    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    await expect(statusPill(detail, 'Aguardando')).toBeVisible();
    await expect(statusPill(detail, 'Paga')).toBeVisible({ timeout: 15_000 });
    await expect(detail.locator('dd').filter({ hasText: /^Auto-pagamento$/ })).toBeVisible();

    const [charge] = (await (await request.get(`/api/central/charges?merchant_id=${merchant.id}`)).json()).data.items as ICentralCharge[];
    expect(charge).toMatchObject({ amount: 300, status: 'paid', confirmed_by: 'auto_pay' });
  });

  test('marks a charge as paid straight from the queue', async ({ page, request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge({ amount: 2590, description: 'Na fila' });
    await page.goto(`/?cliente=${merchant.id}`);

    const row = chargeRow(page, brl(2590), merchant.name);
    await row.getByRole('button', { name: 'Marcar como pago' }).click();

    await expect(toast(page, `Pix de ${brl(2590)} recebido`)).toBeVisible();
    await expect(toast(page, merchant.name)).toBeVisible();
    await expect(row).toBeHidden();
    expect((await central(request).getCharge(charge.txid)).status).toBe('paid');

    await page.getByRole('tab', { name: /^Pagas/ }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Pagas' })).toBeVisible();
    await expect(statusPill(chargeRow(page, brl(2590), merchant.name), 'Paga')).toBeVisible();
    await expect(chargeRow(page, brl(2590), merchant.name)).toContainText('paga às');
  });

  test('pays from the detail with payer and webhook options', async ({ page, request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge({ amount: 990 });
    await page.goto(`/?cliente=${hookedMerchant.id}`);

    await chargeRow(page, brl(990), hookedMerchant.name).click();
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    await expect(detail.getByText(`O Pix chega com o valor exato da cobrança, ${brl(990)}.`)).toBeVisible();

    await detail.getByLabel('Pagador').fill('Cliente Pagante');
    await choose(page, detail.locator('#pay-webhook'), 'Entregar duplicado');
    await expect(detail.getByText('O mesmo evento chega várias vezes, com o mesmo X-Webhook-Id.', { exact: false })).toBeVisible();
    await detail.getByRole('spinbutton', { name: 'Cópias extras' }).fill('1');
    await detail.getByRole('button', { name: 'Marcar como pago' }).click();

    // O toast traz o pagador do Pix; o "Pagador" do detalhe é o esperado pela cobrança.
    await expect(toast(page, `Pix de ${brl(990)} recebido`)).toContainText(`${hookedMerchant.name} · Cliente Pagante · `);
    await expect(statusPill(detail, 'Paga')).toBeVisible();
    await expect(detail).toContainText('Simulação (central)');
    await expect(detail.locator('dl > div').filter({ hasText: 'Pagador do Pix' })).toContainText(/Cliente Pagante · \S/);
    await expect(detail.locator('dl > div').filter({ hasText: 'Pagador esperado' })).toContainText('—');
    await expect(detail.getByRole('heading', { name: 'Simular o pagamento' })).toBeHidden();

    const copies = await receiver.waitFor(hook => hook.body?.data?.txid === charge.txid, { count: 2 });
    expect(copies[0]!.headers['x-webhook-id']).toBe(copies[1]!.headers['x-webhook-id']);
  });

  test('shows who paid when the payment comes from elsewhere, live', async ({ page, request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge({ amount: 640, payer: { name: 'Quem Deveria Pagar' } });
    await page.goto(`/?cliente=${merchant.id}`);
    await chargeRow(page, brl(640), merchant.name).click();
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    const expected = detail.locator('dl > div').filter({ hasText: 'Pagador esperado' });
    const pixPayer = detail.locator('dl > div').filter({ hasText: 'Pagador do Pix' });
    await expect(expected).toContainText('Quem Deveria Pagar');
    await expect(pixPayer).toContainText('—');

    // Pago fora da tela: o detalhe se atualiza pelo stream, com o Pix do evento.
    await central(request).pay(charge.txid, { payer: { name: 'Outra Pessoa', ispb: '18236120' } });

    await expect(statusPill(detail, 'Paga')).toBeVisible();
    await expect(pixPayer).toContainText('Outra Pessoa · Nu Pagamentos S.A.');
    await expect(expected).toContainText('Quem Deveria Pagar');
  });

  test('pays losing the webhook, sees it dropped in the history and resends it', async ({ page, request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge({ amount: 450 });
    await page.goto(`/?cliente=${hookedMerchant.id}`);

    await chargeRow(page, brl(450), hookedMerchant.name).click();
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    await choose(page, detail.locator('#pay-webhook'), 'Perder o webhook');
    await detail.getByRole('button', { name: 'Marcar como pago' }).click();

    await expect(statusPill(detail, 'Paga')).toBeVisible();

    // O histórico mostra a entrega perdida (estado gravado, sem esperar o relógio) e nada chegou ao cliente.
    const deliveries = detail.getByTestId('webhook-delivery');
    await expect(deliveries).toHaveCount(1);
    await expect(deliveries.first()).toContainText('charge.paid');
    await expect(deliveries.first()).toContainText('Perdido');
    expect(receiver.received).toEqual([]);

    await deliveries.first().getByRole('button', { name: 'Reenviar' }).click();
    await expect(toast(page, 'Webhook reenviado. O worker entrega em instantes.')).toBeVisible();
    await receiver.waitFor(hook => hook.body?.data?.txid === charge.txid);
    await expect(deliveries).toHaveCount(2);
    await expect(detail.getByTestId('charge-webhooks')).toContainText('Entregue');
    await expect(detail.getByTestId('charge-webhooks')).toContainText('reenvio');
  });

  test('pays with a delayed webhook', async ({ page, request, hookedMerchant, receiver }) => {
    const charge = await integration(request, hookedMerchant.api_key).createCharge({ amount: 460 });
    await page.goto(`/?cliente=${hookedMerchant.id}`);

    await chargeRow(page, brl(460), hookedMerchant.name).click();
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
    await choose(page, detail.locator('#pay-webhook'), 'Entregar atrasado');
    await detail.getByRole('spinbutton', { name: 'Atraso em segundos' }).fill('2');
    await detail.getByRole('button', { name: 'Marcar como pago' }).click();

    await expect(statusPill(detail, 'Paga')).toBeVisible();
    // O atraso é o agendamento gravado: a primeira tentativa fica para 2 s depois da criação da entrega.
    const [scheduled] = await central(request).webhooks(charge.txid);
    expect(Date.parse(scheduled!.next_attempt_at!) - Date.parse(scheduled!.created_at)).toBeGreaterThanOrEqual(2000);
    await receiver.waitFor(hook => hook.body?.data?.txid === charge.txid);
    await expect(detail.getByTestId('webhook-delivery').first()).toContainText('Entregue');
  });

  test('expires and cancels from the detail', async ({ page, request, merchant }) => {
    const api = integration(request, merchant.api_key);
    const toExpire = await api.createCharge({ amount: 111 });
    const toCancel = await api.createCharge({ amount: 222 });
    await page.goto(`/?cliente=${merchant.id}`);
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });

    await chargeRow(page, brl(111), merchant.name).click();
    await detail.getByRole('button', { name: 'Expirar agora' }).click();
    await expect(toast(page, `Cobrança expirada. ${brl(111)} · ${merchant.name}`)).toBeVisible();
    await expect(statusPill(detail, 'Expirada')).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Expirar agora' })).toBeHidden();

    await chargeRow(page, brl(222), merchant.name).click();
    await detail.getByRole('button', { name: 'Cancelar cobrança' }).click();
    await expect(toast(page, `Cobrança cancelada. ${brl(222)} · ${merchant.name}`)).toBeVisible();
    await expect(statusPill(detail, 'Cancelada')).toBeVisible();

    expect((await central(request).getCharge(toExpire.txid)).status).toBe('expired');
    expect((await central(request).getCharge(toCancel.txid)).status).toBe('cancelled');

    await page.getByRole('tab', { name: /^Expiradas/ }).click();
    await expect(chargeRow(page, brl(111), merchant.name)).toContainText('expirou às');
    await page.getByRole('tab', { name: /^Canceladas/ }).click();
    await expect(chargeRow(page, brl(222), merchant.name)).toContainText('cancelada às');

    await detail.getByRole('button', { name: 'Fechar detalhe' }).click();
    await expect(page.getByRole('heading', { name: 'Atividade ao vivo' }).first()).toBeVisible();
  });

  test('shows an error when an action fails', async ({ page, request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge({ amount: 333 });
    // Sem o canal ao vivo, a tela não fica sabendo na hora do que outra pessoa fez.
    await page.route('**/api/central/events', route => route.abort());
    await page.goto(`/?cliente=${merchant.id}`);
    await chargeRow(page, brl(333), merchant.name).click();
    await expect(page.getByRole('region', { name: 'Detalhe da cobrança' }).getByRole('button', { name: 'Expirar agora' })).toBeVisible();

    // Outra pessoa paga antes: o detalhe ainda mostra a cobrança como pendente.
    await central(request).pay(charge.txid);
    await page.getByRole('region', { name: 'Detalhe da cobrança' }).getByRole('button', { name: 'Expirar agora' }).click();

    await expect(toast(page, 'A cobrança não está pendente.')).toBeVisible();
  });

  test('counts by status and the next one to expire', async ({ page, request, merchant }) => {
    const gateway = central(request);
    await gateway.createCharge({ merchant_id: merchant.id, amount: 1000, expires_in: 3600 });
    await gateway.createCharge({ merchant_id: merchant.id, amount: 500, expires_in: 120 });
    const paid = await gateway.createCharge({ merchant_id: merchant.id, amount: 200 });
    await gateway.pay(paid.txid);

    await page.goto(`/?cliente=${merchant.id}`);

    await expect(page.getByRole('tab', { name: /^Aguardando/ })).toContainText(`2${brl(1500)}`);
    await expect(page.getByRole('tab', { name: /^Aguardando/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: /^Pagas/ })).toContainText('1');
    await expect(page.getByRole('tab', { name: /^Expiradas/ })).toContainText('0');
    await expect(page.getByText(new RegExp(`A próxima a expirar é a de ${escapeRegExp(brl(500))} de ${escapeRegExp(merchant.name)}, em 0[12]:\\d\\d\\.`))).toBeVisible();
    await expect(page.getByText('2 cobranças', { exact: true })).toBeVisible();
  });

  test('filters by client from the select', async ({ page, request, merchant }) => {
    const other = await central(request).createMerchant();
    await integration(request, merchant.api_key).createCharge({ amount: 1111 });
    await integration(request, other.api_key).createCharge({ amount: 2222 });

    await page.goto(`/?cliente=${merchant.id}`);
    await expect(chargeRow(page, brl(1111), merchant.name)).toBeVisible();
    await expect(chargeRow(page, brl(2222), other.name)).toHaveCount(0);

    await choose(page, page.getByRole('combobox', { name: 'Cliente' }), other.name);
    await expect(page).toHaveURL(`/?cliente=${other.id}`);
    await expect(chargeRow(page, brl(2222), other.name)).toBeVisible();
    await expect(chargeRow(page, brl(1111), merchant.name)).toHaveCount(0);

    await choose(page, page.getByRole('combobox', { name: 'Cliente' }), 'Todos os clientes');
    await expect(page).toHaveURL('/');
    await expect(chargeRow(page, brl(1111), merchant.name)).toBeVisible();
    await expect(chargeRow(page, brl(2222), other.name)).toBeVisible();

    await central(request).deleteMerchant(other.id);
  });

  test('new charges and payments arrive live, with the activity feed', async ({ page, request, merchant }) => {
    await page.goto(`/?cliente=${merchant.id}`);
    await expect(page.getByRole('status').filter({ hasText: 'Ao vivo' })).toBeVisible();

    const charge = await integration(request, merchant.api_key).createCharge({ amount: 4242 });
    await expect(chargeRow(page, brl(4242), merchant.name)).toBeVisible();

    await central(request).pay(charge.txid);
    await expect(chargeRow(page, brl(4242), merchant.name)).toBeHidden();

    const feed = page.locator('aside').getByRole('region', { name: 'Atividade ao vivo' });
    const created = feed.getByRole('button').filter({ hasText: merchant.name }).filter({ hasText: 'charge.created' });
    await expect(feed.getByRole('button').filter({ hasText: merchant.name }).filter({ hasText: `Cobrança paga · ${brl(4242)}` })).toBeVisible();
    await expect(created).toContainText(`Cobrança criada · ${brl(4242)}`);

    await created.click();
    await expect(page.getByRole('region', { name: 'Detalhe da cobrança' }).getByRole('heading', { name: brl(4242) })).toBeVisible();
  });

  test('falls back to polling when the live channel is down', async ({ page, request, merchant }) => {
    await page.route('**/api/central/events', route => route.abort());
    await page.goto(`/?cliente=${merchant.id}`);
    await expect(page.getByRole('status').filter({ hasText: 'Reconectando…' })).toBeVisible();

    await integration(request, merchant.api_key).createCharge({ amount: 5151 });

    await expect(chargeRow(page, brl(5151), merchant.name)).toBeVisible({ timeout: 8000 });
  });

  test('shows the empty client state and a load error with retry', async ({ page }) => {
    await page.route('**/api/central/merchants?*', route => route.fulfill({ json: { success: true, code: 'ok', data: { items: [], meta: { page: 1, per_page: 100, total: 0, last_page: 1 } }, message: {} } }));
    await page.goto('/');

    await expect(page.getByText('Nenhum cliente cadastrado.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Nova cobrança de teste' })).toBeDisabled();
    await page.getByRole('link', { name: 'Ir para Clientes' }).click();
    await expect(page).toHaveURL('/clientes');

    // Sem o canal ao vivo, eventos de outros testes em paralelo não recarregam a lista antes do "Tentar de novo".
    await page.route('**/api/central/events', route => route.abort());
    let fail = true;
    await page.route('**/api/central/charges?*', route => (fail
      ? route.fulfill({ status: 500, json: { success: false, code: 'server_error', data: null, message: { 'pt-br': 'Erro inesperado. Tente novamente.', 'es-mx': '', 'en-us': '' } } })
      : route.fallback()));
    await page.goto('/');
    await expect(page.getByText('Não foi possível carregar as cobranças. Erro inesperado. Tente novamente.')).toBeVisible();

    fail = false;
    await page.getByRole('button', { name: 'Tentar de novo' }).click();
    await expect(page.getByText('Não foi possível carregar as cobranças.', { exact: false })).toBeHidden();
  });

  test('copies the BR Code and links to the client', async ({ page, request, merchant }) => {
    const charge = await integration(request, merchant.api_key).createCharge({ amount: 777 });
    await page.goto(`/?cliente=${merchant.id}`);
    await chargeRow(page, brl(777), merchant.name).click();
    const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });

    await detail.getByRole('button', { name: 'Copiar', exact: true }).click();
    await expect(detail.getByRole('button', { name: 'Copiado' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(charge.qr_code);

    await detail.getByRole('link', { name: new RegExp(merchant.name) }).click();
    await expect(page).toHaveURL(`/clientes?id=${merchant.id}`);
    await expect(page.getByRole('heading', { level: 2, name: merchant.name })).toBeVisible();
  });

  test('opens the detail in a side sheet on narrower screens', async ({ page, request, merchant }) => {
    await integration(request, merchant.api_key).createCharge({ amount: 888 });
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto(`/?cliente=${merchant.id}`);

    await chargeRow(page, brl(888), merchant.name).click();
    const sheet = page.getByRole('dialog', { name: 'Detalhe da cobrança' });
    await expect(sheet.getByRole('heading', { name: brl(888) })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });
});
