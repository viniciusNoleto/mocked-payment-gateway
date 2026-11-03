import { encode } from 'uqr';
import type { IPlaygroundCharge } from '#shared/resources/playground/models/PlaygroundCharge';
import { central, envelope, expect, test } from '../support/fixtures';
import { brl, choose, escapeRegExp, toast } from '../support/ui';
import type { Page } from '@playwright/test';

/** O mesmo desenho que o QrCode.vue faz a partir do BR Code. */
function expectedQrPath(value: string) {
  const qr = encode(value, { ecc: 'M', border: 2 });
  let d = '';
  qr.data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) d += `M${x} ${y}h1v1h-1z`;
  }));
  return d;
}

async function generate(page: Page) {
  await page.getByRole('button', { name: 'Gerar cobrança' }).click();
  await expect(page).toHaveURL(/txid=/);
  const txid = new URL(page.url()).searchParams.get('txid')!;
  const playground = (await envelope<IPlaygroundCharge>(await page.request.get(`/api/central/playground/charges/${txid}`))).data;
  return playground;
}

test.describe('playground page', () => {
  test('generates a charge with a scannable QR Code and waits for its webhook', async ({ page, merchant }) => {
    await page.goto(`/playground?cliente=${merchant.id}`);
    await expect(page.getByRole('heading', { name: 'Nenhuma cobrança no playground' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Informações da cobrança' })).toContainText('Os dados da cobrança gerada aparecem aqui');

    const { charge, webhook_url } = await generate(page);
    const amount = brl(charge.amount);

    await expect(page).toHaveURL(`/playground?cliente=${merchant.id}&txid=${charge.txid}`);
    const checkout = page.getByRole('region', { name: 'Playground' });
    await expect(checkout).toContainText(merchant.name);
    await expect(checkout.getByText(amount, { exact: true })).toBeVisible();
    await expect(checkout.getByRole('status')).toContainText('Aguardando o pagamento');
    await expect(checkout).toContainText(/Expira em (10:00|0?9:\d\d)/);
    await expect(checkout.getByText(charge.qr_code)).toBeVisible();

    const qr = checkout.getByRole('img', { name: `QR Code Pix de ${amount}` });
    await expect(qr.locator('path')).toHaveAttribute('d', expectedQrPath(charge.qr_code));

    const info = page.getByRole('region', { name: 'Informações da cobrança' });
    await expect(info).toContainText('Status no gatewayAguardando');
    await expect(info.getByText(webhook_url)).toBeVisible();
    await expect(info.getByText(charge.txid, { exact: true })).toBeVisible();
    await expect(info).toContainText('Nenhum webhook recebido ainda.');
  });

  test('pays and confirms through the charge webhook', async ({ page, merchant }) => {
    await page.goto(`/playground?cliente=${merchant.id}`);
    const { charge } = await generate(page);
    const info = page.getByRole('region', { name: 'Informações da cobrança' });

    await info.getByRole('button', { name: 'Marcar como paga' }).click();

    await expect(toast(page, `Pix de ${brl(charge.amount)} recebido`)).toBeVisible();
    await expect(toast(page, 'Webhook charge.paid recebido pela cobrança')).toBeVisible();
    const checkout = page.getByRole('region', { name: 'Playground' });
    await expect(checkout.getByRole('status')).toContainText('Pagamento recebido');
    await expect(checkout.getByRole('status')).toContainText(/Confirmado pelo webhook charge\.paid às \d\d:\d\d:\d\d\./);
    await expect(info).toContainText('Status no gatewayPaga');
    await expect(info.locator('dl > div').filter({ hasText: 'Pagador do Pix' })).toContainText(/\S+ \S+ · \S/);
    await expect(info.getByRole('button', { name: 'Marcar como paga' })).toBeDisabled();
    await expect(info.getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    const webhook = info.getByRole('listitem').filter({ hasText: 'charge.paid' });
    await expect(webhook).toContainText('tentativa 1');
    await webhook.locator('summary').click();
    await expect(webhook.locator('pre')).toContainText(`"txid": "${charge.txid}"`);
    await expect(webhook.locator('pre')).toContainText('"event": "charge.paid"');
  });

  test('cancels and confirms through the charge webhook', async ({ page, merchant }) => {
    await page.goto(`/playground?cliente=${merchant.id}`);
    await generate(page);

    await page.getByRole('region', { name: 'Informações da cobrança' }).getByRole('button', { name: 'Cancelar' }).click();

    await expect(toast(page, 'Webhook charge.cancelled recebido pela cobrança')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Playground' }).getByRole('status')).toContainText('Cobrança cancelada');
  });

  test('confirms an expiration from the queue', async ({ page, merchant, request }) => {
    await page.goto(`/playground?cliente=${merchant.id}`);
    const { charge } = await generate(page);

    await request.post(`/api/central/charges/${charge.txid}/expire`);

    await expect(page.getByRole('region', { name: 'Playground' }).getByRole('status')).toContainText('Cobrança expirada');
  });

  test('warns when the gateway changed but the webhook was lost', async ({ page, request, merchant }) => {
    await central(request).simulate(merchant.id, { webhook_drop: true });
    await page.goto(`/playground?cliente=${merchant.id}`);
    await generate(page);

    await page.getByRole('region', { name: 'Informações da cobrança' }).getByRole('button', { name: 'Marcar como paga' }).click();

    const status = page.getByRole('region', { name: 'Playground' }).getByRole('status');
    await expect(status).toContainText('O gateway já mudou o status, mas o webhook ainda não chegou');
    await expect(status).toContainText('Confira os cenários do cliente');
  });

  test('marks duplicated webhooks', async ({ page, request, merchant }) => {
    await central(request).simulate(merchant.id, { webhook_duplicates: 1 });
    await page.goto(`/playground?cliente=${merchant.id}`);
    await generate(page);
    const info = page.getByRole('region', { name: 'Informações da cobrança' });

    await info.getByRole('button', { name: 'Marcar como paga' }).click();

    await expect(toast(page, 'Webhook charge.paid duplicado (mesmo X-Webhook-Id)')).toBeVisible();
    await expect(info.getByRole('listitem')).toHaveCount(2);
    await expect(info.getByRole('listitem').filter({ hasText: 'duplicado' })).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Playground' }).getByRole('status')).toContainText('Pagamento recebido');
  });

  test('keeps the charge on reload and generates a new one', async ({ page, merchant }) => {
    await page.goto(`/playground?cliente=${merchant.id}`);
    const first = await generate(page);

    await page.reload();
    await expect(page.getByRole('region', { name: 'Informações da cobrança' }).getByText(first.charge.txid, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Nova cobrança' }).click();
    await expect(page).not.toHaveURL(new RegExp(escapeRegExp(first.charge.txid)));
    await expect(page.getByRole('region', { name: 'Playground' }).getByRole('status')).toContainText('Aguardando o pagamento');
  });

  test('switches the client', async ({ page, request, merchant }) => {
    const other = await central(request).createMerchant();
    await page.goto(`/playground?cliente=${merchant.id}`);
    await generate(page);

    await choose(page, page.getByRole('combobox', { name: 'Cliente' }), other.name);
    await expect(page).toHaveURL(`/playground?cliente=${other.id}`);
    await expect(page.getByRole('heading', { name: 'Nenhuma cobrança no playground' })).toBeVisible();

    const { charge } = await generate(page);
    expect(charge.merchant.id).toBe(other.id);
    await central(request).deleteMerchant(other.id);
  });

  test('asks for a client when there is none, and shows load errors', async ({ page }) => {
    await page.route('**/api/central/merchants?*', route => route.fulfill({ json: { success: true, code: 'ok', data: { items: [], meta: { page: 1, per_page: 100, total: 0, last_page: 1 } }, message: {} } }));
    await page.goto('/playground');

    await expect(page.getByText('Crie um cliente para usar o playground.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Gerar cobrança' })).toBeDisabled();
    await expect(page.getByRole('combobox', { name: 'Cliente' })).toBeDisabled();

    await page.goto('/playground?txid=does-not-exist');
    await expect(page.getByText('Falha ao carregar a cobrança. Registro não encontrado.')).toBeVisible();
  });
});
