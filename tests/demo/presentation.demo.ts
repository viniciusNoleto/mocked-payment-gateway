import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { ICharge } from '#shared/resources/charge/models/Charge';
import { testDatabaseEnv, truncateAll } from '../support/database';
import { startWebhookReceiver, type WebhookReceiver } from '../support/webhookReceiver';
import { brl, chargeRow, statusPill, toast } from '../e2e/support/ui';

/**
 * Vídeo de apresentação do painel: um teste e2e só, que começa com o banco vazio (como quem acabou de instalar)
 * e passa por todas as telas e ações do front, sem pausas para explicar. Grava em tema claro; o escuro só
 * aparece na demonstração do tema. No fim, o ffmpeg corta o começo em branco e gera `videos/apresentacao.mp4`.
 *
 *   npm run demo:video
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const VIDEO_DIR = path.join(ROOT, 'videos');
const RAW_DIR = path.join(ROOT, 'test-results-demo', 'raw-video');
const SIZE = { width: 1440, height: 900 };
const RECEIVER_PORT = Number(process.env.DEMO_RECEIVER_PORT ?? 4580);

/** Quanto tempo o vídeo fica na tela de apresentação antes de abrir o painel. */
const OPENING_MS = 8000;

const LOJA = 'Loja do Bairro';
const MERCADO = 'Mercado Central';

/** Esvazia o banco `<POSTGRES_DB>_demo`: o vídeo começa do zero. */
async function cleanDatabase() {
  const env = testDatabaseEnv('demo');
  const client = new Client({ host: env.POSTGRES_HOST, port: Number(env.POSTGRES_PORT), user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB });
  await client.connect();
  try {
    await truncateAll(client);
  } finally {
    await client.end();
  }
}

/** Ações no ritmo do vídeo: curtas, só o suficiente para cada mudança aparecer na tela. */
function actions(page: Page) {
  const pause = (ms = 700) => page.waitForTimeout(ms);

  return {
    pause,

    async click(locator: Locator, after = 700) {
      await locator.click();
      await pause(after);
    },

    /** Digita como uma pessoa, apagando o que já havia no campo. */
    async type(locator: Locator, text: string) {
      await locator.click();
      await locator.fill('');
      await locator.pressSequentially(text, { delay: 35 });
    },

    /** Abre um Select do shadcn e escolhe a opção. */
    async pick(trigger: Locator, option: string | RegExp) {
      await trigger.click();
      await pause(300);
      await page.getByRole('option', { name: option }).click();
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await pause(300);
    },

    /** Rola o conteúdo principal suavemente. */
    async glide(pixels: number, ms = 1000) {
      await page.locator('main').evaluate((main, top) => main.scrollBy({ top, behavior: 'smooth' }), pixels);
      await pause(ms);
    },
  };
}

/** O sistema do cliente: chamadas na API de integração com a API key dele. */
function clientSystem(request: APIRequestContext, getKey: () => string) {
  const headers = () => ({ Authorization: `Bearer ${getKey()}` });
  return {
    createCharge: async (data: Record<string, unknown>) => {
      const response = await request.post('/api/charges', { headers: headers(), data });
      expect(response.status(), await response.text()).toBe(201);
      return (await response.json()).data as ICharge;
    },
    raw: (method: 'get' | 'post', url: string, data?: unknown) => request[method](url, { headers: headers(), data }),
  };
}

let receiver: WebhookReceiver;

test.beforeAll(async () => {
  receiver = await startWebhookReceiver('127.0.0.1', RECEIVER_PORT);
});

test.afterAll(async () => {
  await receiver?.close();
});

test('vídeo de apresentação: todas as funcionalidades do painel', async ({ browser, baseURL, request }, testInfo) => {
  await cleanDatabase();
  rmSync(RAW_DIR, { recursive: true, force: true });

  const context = await browser.newContext({
    baseURL,
    viewport: SIZE,
    deviceScaleFactor: 1,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    colorScheme: 'light',
    permissions: ['clipboard-read', 'clipboard-write'],
    recordVideo: { dir: RAW_DIR, size: SIZE },
  });

  // Aquece o cache do contexto (fontes, JS do painel) numa página descartável: a frio, a apresentação fica
  // parada por alguns segundos no meio da animação de entrada, e a gravação começaria travada.
  const warmup = await context.newPage();
  for (const url of ['/presentation', '/']) {
    await warmup.goto(url);
    await warmup.evaluate(() => document.fonts.ready);
  }
  await warmup.close();

  const page = await context.newPage();
  const a = actions(page);
  const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
  const nav = page.getByRole('navigation', { name: 'Principal' });
  const clientList = page.getByRole('navigation', { name: 'Clientes' });

  const keys = { loja: '', mercado: '' };
  const loja = clientSystem(request, () => keys.loja);
  const mercado = clientSystem(request, () => keys.mercado);
  const hooksFor = (txid: string) => receiver.received.filter(hook => hook.body?.data?.txid === txid);
  const apiKeyIn = async (dialog: Locator) => (await dialog.locator('pre').innerText()).match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;

  /** Um bloco do roteiro; se falhar, guarda a tela do momento. */
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      await page.screenshot({ path: testInfo.outputPath(`fail-${name}.png`) }).catch(() => {});
      throw error;
    }
  };

  // ─── Abertura: /presentation por 8 segundos ──────────────────────────────────────────────
  let presentationShownAt = 0;
  await step('presentation', async () => {
    await page.goto('/presentation');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Mocked Payment\s*Gateway/);
    presentationShownAt = Date.now();
    // Conta pelo relógio da página, a partir da primeira pintura (onde o vídeo começa depois do corte), e não
    // pelo do teste: a animação de entrada e o slowMo variam de uma gravação para outra.
    await page.waitForFunction((ms) => {
      const paint = performance.getEntriesByName('first-paint')[0]?.startTime ?? 0;
      return performance.now() - paint >= ms;
    }, OPENING_MS - 100, { polling: 50, timeout: OPENING_MS + 5000 });
    // As moedinhas que sobem pela tela passam por cima do botão: sem `force`, o clique espera elas saírem.
    await page.getByRole('link', { name: 'Abrir o painel' }).click({ force: true });
    await expect(page).toHaveURL('/');
    await expect(nav).toBeVisible();
  });

  // ─── 1. Painel recém-instalado ───────────────────────────────────────────────────────────
  await step('empty-panel', async () => {
    await expect(page.getByText('Nenhum cliente cadastrado.', { exact: false })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Ao vivo' })).toBeVisible();
    await a.pause(1500);
    await a.click(page.getByRole('link', { name: 'Ir para Clientes' }), 1000);
    await expect(page).toHaveURL('/clientes');
  });

  // ─── 2. Clientes ─────────────────────────────────────────────────────────────────────────
  await step('clients', async () => {
    await a.click(page.getByRole('button', { name: 'Novo cliente' }), 500);
    let dialog = page.getByRole('dialog', { name: 'Novo cliente' });
    await a.type(dialog.getByLabel('Nome'), LOJA);
    await a.type(dialog.getByLabel(/URL do webhook/), receiver.url('/webhooks/pix'));
    await a.click(dialog.getByRole('button', { name: 'Criar cliente' }), 900);

    await expect(toast(page, 'Cliente criado.')).toBeVisible();
    let keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
    const firstEnv = await keyDialog.locator('pre').innerText();
    keys.loja = await apiKeyIn(keyDialog);
    const firstSecret = firstEnv.match(/PIX_WEBHOOK_SECRET=(whsec_\w+)/)![1]!;
    await a.click(keyDialog.getByRole('button', { name: 'Copiar' }), 900);
    await a.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 900);
    await expect(clientList.getByRole('button', { name: new RegExp(LOJA) })).toHaveAttribute('aria-current', 'true');

    await a.click(page.getByRole('button', { name: 'Mostrar' }), 1000);
    await a.click(page.getByRole('button', { name: 'Ocultar' }), 400);
    await a.click(page.getByRole('button', { name: `Segredo do webhook: ${firstSecret}` }), 500);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(firstSecret);

    await a.type(page.locator('#detail-pix'), 'pix@lojadobairro.com.br');
    await a.type(page.locator('#detail-city'), 'NATAL');
    await a.click(page.getByRole('button', { name: 'Salvar', exact: true }), 600);
    await expect(toast(page, 'Cliente atualizado.')).toBeVisible();

    await a.click(page.getByRole('button', { name: 'Gerar nova API key' }), 500);
    await a.click(page.getByRole('dialog', { name: 'Gerar nova API key' }).getByRole('button', { name: 'Gerar nova API key' }), 1000);
    keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
    const oldKey = keys.loja;
    keys.loja = await apiKeyIn(keyDialog);
    expect(keys.loja).not.toBe(oldKey);
    await a.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 600);

    await a.click(page.getByRole('button', { name: 'Gerar novo segredo' }), 500);
    await a.click(page.getByRole('dialog', { name: 'Gerar novo segredo' }).getByRole('button', { name: 'Gerar novo segredo' }), 800);
    await expect(toast(page, 'Novo segredo do webhook gerado.')).toBeVisible();

    // Um segundo cliente, sem webhook e com o webhook no modo token + só o txid.
    await a.click(page.getByRole('button', { name: 'Novo cliente' }), 500);
    dialog = page.getByRole('dialog', { name: 'Novo cliente' });
    await a.type(dialog.getByLabel('Nome'), MERCADO);
    await a.click(dialog.getByRole('button', { name: 'Criar cliente' }), 900);
    keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
    keys.mercado = await apiKeyIn(keyDialog);
    await a.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 700);
    await expect(clientList.getByRole('button', { name: new RegExp(MERCADO) })).toContainText('Sem webhook');

    await a.pick(page.locator('#detail-auth'), 'Segredo no X-Webhook-Token');
    await a.pick(page.locator('#detail-payload'), 'Só o txid');
    await a.click(page.getByRole('button', { name: 'Salvar', exact: true }), 900);
    await expect(toast(page, 'Cliente atualizado.').first()).toBeVisible();
  });

  // ─── 3. Cobranças ao vivo ────────────────────────────────────────────────────────────────
  const created: Record<number, ICharge> = {};
  await step('live-charges', async () => {
    await a.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 1000);

    // O sistema da loja cria cobranças pela API: elas entram na fila ao vivo.
    const orders = [
      { amount: 8990, description: 'Pedido #1042' },
      { amount: 2450, description: 'Pedido #1043' },
      { amount: 15900, description: 'Assinatura mensal', payer: { name: 'Maria Souza' } },
    ];
    for (const order of orders) {
      created[order.amount] = await loja.createCharge(order);
      await expect(chargeRow(page, brl(order.amount), LOJA)).toBeVisible();
      await a.pause(800);
    }
    await mercado.createCharge({ amount: 5600, description: 'Compra #77' });
    await expect(chargeRow(page, brl(5600), MERCADO)).toBeVisible();
    await a.pause(1200);

    // Cobrança de teste pelo painel.
    await a.click(page.getByRole('button', { name: 'Nova cobrança de teste' }), 500);
    let dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
    await a.pick(dialog.locator('#new-client'), LOJA);
    await a.type(dialog.getByLabel('Valor'), '37,50');
    await a.pick(dialog.locator('#new-expires'), '5 minutos');
    await a.type(dialog.getByLabel('Descrição'), 'Pedido balcão');
    await a.click(dialog.getByRole('button', { name: 'Criar cobrança' }), 900);
    await expect(toast(page, `Cobrança criada. ${brl(3750)} · ${LOJA}`)).toBeVisible();
    await expect(detail.getByRole('heading', { name: brl(3750) })).toBeVisible();

    await a.click(detail.getByRole('button', { name: 'Copiar', exact: true }), 600);
    await expect(detail.getByRole('button', { name: 'Copiado' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^000201/);

    // Pagar com o webhook duplicado.
    await a.type(detail.getByLabel('Pagador'), 'João Pereira');
    await a.pick(detail.locator('#pay-webhook'), 'Entregar duplicado');
    await detail.getByRole('spinbutton', { name: 'Cópias extras' }).fill('1');
    await a.click(detail.getByRole('button', { name: 'Marcar como pago' }), 1200);
    await expect(toast(page, `Pix de ${brl(3750)} recebido`)).toBeVisible();
    await expect(statusPill(detail, 'Paga')).toBeVisible();
    const counterTxid = ((await (await request.get('/api/central/charges?status=paid')).json()).data.items as ICharge[])
      .find(charge => charge.amount === 3750)!.txid;
    const copies = await receiver.waitFor(hook => hook.body?.data?.txid === counterTxid, { count: 2 });
    expect(copies[0]!.headers['x-webhook-id']).toBe(copies[1]!.headers['x-webhook-id']);

    // Pagar direto da fila.
    await a.click(chargeRow(page, brl(2450), LOJA).getByRole('button', { name: 'Marcar como pago' }), 1000);
    await expect(toast(page, `Pix de ${brl(2450)} recebido`)).toBeVisible();
    await expect(chargeRow(page, brl(2450), LOJA)).toBeHidden();

    // Webhook atrasado.
    await a.click(chargeRow(page, brl(8990), LOJA), 700);
    await a.pick(detail.locator('#pay-webhook'), 'Entregar atrasado');
    await a.type(detail.getByRole('spinbutton', { name: 'Atraso em segundos' }), '2');
    await a.click(detail.getByRole('button', { name: 'Marcar como pago' }), 1000);
    await expect(statusPill(detail, 'Paga')).toBeVisible();

    // Webhook perdido: só a consulta acha o pagamento.
    await a.click(chargeRow(page, brl(15900), LOJA), 700);
    await expect(detail.locator('dl > div').filter({ hasText: 'Pagador esperado' })).toContainText('Maria Souza');
    await a.pick(detail.locator('#pay-webhook'), 'Perder o webhook');
    await a.click(detail.getByRole('button', { name: 'Marcar como pago' }), 1000);
    await expect(statusPill(detail, 'Paga')).toBeVisible();
    const lost = await (await loja.raw('get', `/api/charges/${created[15900]!.txid}`)).json();
    expect(lost.data.status).toBe('paid');
    await receiver.waitFor(hook => hook.body?.data?.txid === created[8990]!.txid, { timeoutMs: 15_000 });
    expect(hooksFor(created[15900]!.txid)).toEqual([]);

    // Cobrança que paga sozinha.
    await a.click(page.getByRole('button', { name: 'Nova cobrança de teste' }), 500);
    dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
    await a.type(dialog.getByLabel('Valor'), '12,00');
    await a.type(dialog.getByLabel('Descrição'), 'Café e pão de queijo');
    await a.click(dialog.locator('#new-autopay'), 300);
    await a.type(dialog.getByRole('spinbutton', { name: 'Segundos até pagar' }), '3');
    await a.click(dialog.getByRole('button', { name: 'Criar cobrança' }), 300);
    await expect(statusPill(detail, 'Aguardando')).toBeVisible();
    await expect(statusPill(detail, 'Paga')).toBeVisible({ timeout: 20_000 });
    await expect(detail.locator('dd').filter({ hasText: /^Auto-pagamento$/ })).toBeVisible();
    await a.pause(1200);

    // Expirar e cancelar.
    const toExpire = await loja.createCharge({ amount: 4200, description: 'Pedido #1050' });
    const toCancel = await loja.createCharge({ amount: 6300, description: 'Pedido #1051' });
    await expect(chargeRow(page, brl(6300), LOJA)).toBeVisible();
    await a.pause(600);
    await a.click(chargeRow(page, brl(4200), LOJA), 700);
    await a.click(detail.getByRole('button', { name: 'Expirar agora' }), 900);
    await expect(toast(page, `Cobrança expirada. ${brl(4200)} · ${LOJA}`)).toBeVisible();
    await a.click(chargeRow(page, brl(6300), LOJA), 700);
    await a.click(detail.getByRole('button', { name: 'Cancelar cobrança' }), 900);
    await expect(toast(page, `Cobrança cancelada. ${brl(6300)} · ${LOJA}`)).toBeVisible();
    await receiver.waitFor(hook => hook.body?.data?.txid === toCancel.txid);
    expect(hooksFor(toExpire.txid).map(hook => hook.body.event)).toEqual(['charge.expired']);

    // Abas por status.
    await a.click(page.getByRole('tab', { name: /^Pagas/ }), 1200);
    await expect(chargeRow(page, brl(2450), LOJA)).toContainText('paga às');
    await a.click(page.getByRole('tab', { name: /^Expiradas/ }), 1000);
    await a.click(page.getByRole('tab', { name: /^Canceladas/ }), 1000);
    await a.click(page.getByRole('tab', { name: /^Aguardando/ }), 800);

    // Atividade ao vivo.
    await a.click(detail.getByRole('button', { name: 'Fechar detalhe' }), 1200);
    const feed = page.locator('aside').getByRole('region', { name: 'Atividade ao vivo' });
    await a.click(feed.getByRole('button').filter({ hasText: 'Cobrança paga' }).filter({ hasText: brl(8990) }), 1000);
    await expect(detail.getByRole('heading', { name: brl(8990) })).toBeVisible();

    // Filtro por cliente.
    await a.pick(page.getByRole('combobox', { name: 'Cliente' }), MERCADO);
    await expect(chargeRow(page, brl(5600), MERCADO)).toBeVisible();
    await a.pause(1000);
    await a.pick(page.getByRole('combobox', { name: 'Cliente' }), 'Todos os clientes');
    await a.pause(600);
  });

  // ─── 4. Simulação por cliente ────────────────────────────────────────────────────────────
  await step('simulation', async () => {
    await a.click(chargeRow(page, brl(5600), MERCADO), 700);
    await a.click(detail.getByRole('link', { name: new RegExp(MERCADO) }), 900);
    await expect(page).toHaveURL(/\/clientes\?id=/);
    await a.click(clientList.getByRole('button', { name: new RegExp(LOJA) }), 900);

    const scenarios = page.locator('section[aria-labelledby="simulation-title"]');
    await expect(scenarios.getByText('Nenhum cenário ativo')).toBeVisible();
    await a.click(page.locator('#sim-outage'), 400);
    await a.click(page.getByRole('button', { name: 'Salvar cenários' }), 800);
    await expect(toast(page, 'Cenários de simulação salvos.')).toBeVisible();
    const outage = await loja.raw('post', '/api/charges', { amount: 1000 });
    expect(outage.status()).toBe(503);
    expect((await outage.json()).code).toBe('gateway_unavailable');

    await a.click(page.locator('#sim-outage'), 400);
    await a.type(page.locator('#sim-latency'), '400');
    await a.type(page.locator('#sim-duplicates'), '1');
    await a.click(page.locator('#sim-autopay'), 400);
    await a.click(page.locator('#sim-autopay'), 300);
    await a.click(page.getByRole('button', { name: 'Salvar cenários' }), 800);
    await expect(scenarios.getByText('2 cenários ativos')).toBeVisible();

    await a.type(page.getByRole('textbox', { name: 'Valor do Pix' }), '19,90');
    await a.click(page.getByRole('button', { name: 'Enviar Pix' }), 900);
    await expect(toast(page, 'Pix sem cobrança recebido.')).toBeVisible();
    const pixHooks = await receiver.waitFor(hook => hook.body?.event === 'pix.received', { count: 2 });
    expect(pixHooks[0]!.headers['x-webhook-id']).toBe(pixHooks[1]!.headers['x-webhook-id']);

    await a.click(clientList.getByRole('button', { name: new RegExp(MERCADO) }), 900);
    await a.click(page.locator('#sim-drop'), 400);
    await a.click(page.getByRole('button', { name: 'Salvar cenários' }), 800);
    await expect(scenarios.getByText('1 cenário ativo')).toBeVisible();

    await a.click(page.getByRole('link', { name: 'Ver cobranças' }), 1200);
    await expect(page).toHaveURL(/\/\?cliente=/);
    await expect(page.getByRole('combobox', { name: 'Cliente' })).toContainText(MERCADO);
  });

  // ─── 5. Playground ───────────────────────────────────────────────────────────────────────
  await step('playground', async () => {
    await a.click(nav.getByRole('link', { name: 'Playground' }), 900);
    await a.pick(page.getByRole('combobox', { name: 'Cliente' }), LOJA);
    await expect(page.getByRole('heading', { name: 'Nenhuma cobrança no playground' })).toBeVisible();
    await a.click(page.getByRole('button', { name: 'Gerar cobrança' }), 1500);
    await expect(page).toHaveURL(/txid=/);
    const checkout = page.getByRole('region', { name: 'Playground' });
    const info = page.getByRole('region', { name: 'Informações da cobrança' });
    await expect(checkout.getByRole('status')).toContainText('Aguardando o pagamento');

    await a.click(info.getByRole('button', { name: 'Marcar como paga' }), 300);
    await expect(toast(page, 'Webhook charge.paid recebido pela cobrança')).toBeVisible();
    await expect(checkout.getByRole('status')).toContainText('Pagamento recebido');
    await expect(info.getByRole('listitem').filter({ hasText: 'duplicado' })).toHaveCount(1);
    await a.pause(1200);
    const paidHook = info.getByRole('listitem').filter({ hasText: 'charge.paid' }).first();
    await a.click(paidHook.locator('summary'), 300);
    await paidHook.locator('pre').evaluate(element => element.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await a.pause(1600);

    await a.click(page.getByRole('button', { name: 'Nova cobrança' }), 1000);
    await expect(checkout.getByRole('status')).toContainText('Aguardando o pagamento');
    await a.click(info.getByRole('button', { name: 'Cancelar' }), 300);
    await expect(checkout.getByRole('status')).toContainText('Cobrança cancelada');
    await a.pause(1200);

    // Cliente que perde os webhooks: o gateway muda o status, mas a confirmação não chega.
    await a.pick(page.getByRole('combobox', { name: 'Cliente' }), MERCADO);
    await a.click(page.getByRole('button', { name: 'Gerar cobrança' }), 1000);
    await a.click(info.getByRole('button', { name: 'Marcar como paga' }), 300);
    await expect(checkout.getByRole('status')).toContainText('O gateway já mudou o status, mas o webhook ainda não chegou');
    await a.pause(1600);
  });

  // ─── 6. Documentação ─────────────────────────────────────────────────────────────────────
  await step('docs', async () => {
    await a.click(nav.getByRole('link', { name: 'Como funciona' }), 900);
    await a.glide(700);
    await a.glide(700);
    await a.click(page.getByRole('link', { name: /A seguir\s*Integração/ }), 900);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Integração');
    const tabs = page.getByRole('tablist', { name: 'Code' }).first();
    await a.click(tabs.getByRole('tab', { name: 'Node' }), 900);
    await a.click(tabs.getByRole('tab', { name: 'Laravel' }), 900);
    const envBlock = page.locator('figure').filter({ hasText: 'PIX_GATEWAY_URL=' }).first();
    await a.click(envBlock.getByRole('button', { name: 'Copiar' }), 700);
    await a.glide(800);
    await a.click(page.getByRole('link', { name: /A seguir\s*Webhooks/ }), 900);
    await a.glide(700);
    await a.click(page.getByRole('link', { name: /A seguir\s*Simulação/ }), 900);
    await a.glide(700);
    await a.click(page.getByRole('link', { name: /A seguir\s*Referência da API/ }), 900);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Referência da API');
    const more = page.getByRole('main').getByText('Ver mais sobre o corpo').first();
    await a.click(more, 1300);
    await a.click(page.getByRole('main').getByText('Ver menos').first(), 600);
    const toc = page.getByRole('navigation', { name: 'Nesta página' });
    await a.click(toc.getByRole('link', { name: 'Eventos em tempo real' }), 1100);
    await a.click(toc.getByRole('link', { name: 'Códigos' }), 1100);
  });

  // ─── 7. Idioma e tema ────────────────────────────────────────────────────────────────────
  await step('language-theme', async () => {
    await a.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 800);
    await a.pick(page.locator('#pref-language'), 'English');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live charges');
    await a.pause(1000);
    await a.pick(page.locator('#pref-language'), 'Español');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobros en vivo');
    await a.pause(1000);
    await a.pick(page.locator('#pref-language'), 'Português');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobranças ao vivo');

    // O vídeo é em tema claro: o escuro aparece só aqui, e a tela volta para o claro.
    const themes = page.getByRole('radiogroup', { name: 'Tema' });
    await a.click(themes.getByRole('radio', { name: 'Escuro' }), 1600);
    await expect(page.locator('html')).toHaveClass(/dark/);
    await a.click(themes.getByRole('radio', { name: 'Sistema' }), 1000);
    await a.click(themes.getByRole('radio', { name: 'Claro' }), 800);
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  // ─── 8. Telas menores ────────────────────────────────────────────────────────────────────
  await step('small-screens', async () => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await a.pause(700);
    await a.click(chargeRow(page, brl(5600), MERCADO), 1300);
    const sheet = page.getByRole('dialog', { name: 'Detalhe da cobrança' });
    await expect(sheet.getByRole('heading', { name: brl(5600) })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await a.pause(500);
    await page.setViewportSize({ width: 390, height: 844 });
    await a.pause(900);
    await a.click(page.getByRole('button', { name: 'Abrir menu' }), 900);
    await a.click(page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Clientes' }), 1000);
    await expect(page).toHaveURL('/clientes');
    await page.setViewportSize(SIZE);
    await a.pause(700);
  });

  // ─── 9. Remover um cliente ───────────────────────────────────────────────────────────────
  await step('delete-client', async () => {
    await a.click(clientList.getByRole('button', { name: new RegExp(MERCADO) }), 800);
    await a.click(page.getByRole('button', { name: 'Remover', exact: true }), 500);
    await a.click(page.getByRole('dialog', { name: `Remover ${MERCADO} e todas as cobranças dele?` }).getByRole('button', { name: 'Remover' }), 900);
    await expect(toast(page, 'Cliente removido.')).toBeVisible();
    await expect(clientList.getByRole('button', { name: new RegExp(MERCADO) })).toHaveCount(0);

    await a.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 1000);
    await a.click(page.getByRole('tab', { name: /^Pagas/ }), 1800);
  });

  // ─── Encerramento: a cena inteira da apresentação ───────────────────────────────────────
  await step('closing', async () => {
    await page.goto('/presentation', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('entregue · 200')).toBeVisible();
    await a.pause(2000);
  });
  const endedAt = Date.now();

  await context.close();
  await saveVideo(await page.video()!.path(), (endedAt - presentationShownAt) / 1000);
});

/**
 * Instante (s) em que a primeira tela pinta no vídeo cru: o primeiro quadro diferente da página em branco.
 * Limiar baixo e só nos 3 primeiros segundos: no tema claro, o fundo da apresentação é quase da cor da página
 * em branco, e uma troca de cena "de verdade" ali já seria a ida para o painel.
 */
function firstPaint(rawPath: string): number {
  const probe = spawnSync('ffmpeg', ['-v', 'info', '-t', '3', '-i', rawPath, '-vf', "select='gt(scene,0.005)',showinfo", '-f', 'null', '-'], { encoding: 'utf8' });
  const match = /pts_time:([\d.]+)/.exec(probe.stderr ?? '');
  return match ? Number(match[1]) : 0;
}

/**
 * Corta o começo em branco (antes de /presentation) e o fim (o vídeo segue gravando até o contexto fechar)
 * e gera o mp4. Sem ffmpeg, guarda o webm cru.
 */
async function saveVideo(rawPath: string, seconds: number) {
  mkdirSync(VIDEO_DIR, { recursive: true });
  const target = path.join(VIDEO_DIR, 'apresentacao.mp4');
  const result = spawnSync('ffmpeg', [
    '-y', '-v', 'error',
    '-ss', firstPaint(rawPath).toFixed(2),
    '-t', seconds.toFixed(2),
    '-i', rawPath,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    target,
  ], { stdio: 'inherit' });

  if (result.error || result.status !== 0) {
    const fallback = path.join(VIDEO_DIR, 'apresentacao.webm');
    spawnSync('cp', [rawPath, fallback]);
    console.log(`ffmpeg indisponível: vídeo sem corte em ${fallback}`);
    return;
  }
  console.log(`Vídeo salvo em ${target}`);
}
