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
 * e passa por todas as telas e ações do front. O Playwright grava a tela com o cursor e os capítulos;
 * no fim, o ffmpeg corta o começo em branco e gera `videos/apresentacao.mp4`.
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

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
}

type Disposable = { dispose: () => Promise<void> };

/** Roteiro: pausas, legendas, capítulos e o "terminal" do sistema do cliente, por cima da página gravada. */
function director(page: Page) {
  let caption: Disposable | null = null;

  const pause = (ms = 700) => page.waitForTimeout(ms);

  return {
    pause,

    async chapter(title: string, description: string) {
      await caption?.dispose();
      caption = null;
      await page.screencast.showChapter(title, { description, duration: 2800 });
      await pause(3000);
    },

    /** Legenda no rodapé, até a próxima. */
    async say(text: string, hold = 1600) {
      await caption?.dispose();
      caption = await page.screencast.showOverlay(`
        <div style="position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:900px;
          background:rgba(12,12,12,.88);color:#f5f1e6;padding:12px 22px;border-radius:12px;
          border:1px solid rgba(226,180,60,.55);box-shadow:0 8px 30px rgba(0,0,0,.35);
          font:500 18px/1.45 'IBM Plex Sans',system-ui,sans-serif;text-align:center">${escapeHtml(text)}</div>`);
      await pause(hold);
    },

    async hush() {
      await caption?.dispose();
      caption = null;
    },

    /** Cartão no canto, como o terminal do sistema do cliente: o que ele mandou e o que recebeu. */
    async system(title: string, lines: string[], hold = 3200) {
      const body = lines.map(line => `<div style="white-space:pre-wrap">${escapeHtml(line)}</div>`).join('');
      const card = await page.screencast.showOverlay(`
        <div style="position:fixed;top:64px;right:28px;width:470px;background:rgba(10,10,10,.94);color:#e8e4d8;
          border-radius:12px;border:1px solid rgba(226,180,60,.6);box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden">
          <div style="padding:9px 14px;background:rgba(226,180,60,.16);color:#f0c75a;font:600 12px/1 system-ui,sans-serif;
            letter-spacing:.08em;text-transform:uppercase">${escapeHtml(title)}</div>
          <div style="padding:12px 14px;font:13px/1.6 'IBM Plex Mono',ui-monospace,monospace">${body}</div>
        </div>`);
      await pause(hold);
      await card.dispose();
    },

    async click(locator: Locator, after = 650) {
      await locator.click();
      await pause(after);
    },

    /** Digita como uma pessoa, apagando o que já havia no campo. */
    async type(locator: Locator, text: string) {
      await locator.click();
      await locator.fill('');
      await locator.pressSequentially(text, { delay: 45 });
      await pause(350);
    },

    /** Abre um Select do shadcn e escolhe a opção. */
    async pick(trigger: Locator, option: string | RegExp) {
      await trigger.click();
      await pause(600);
      await page.getByRole('option', { name: option }).click();
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await pause(500);
    },

    /** Rola suavemente até o elemento. */
    async focus(locator: Locator, block: ScrollLogicalPosition = 'center') {
      await locator.evaluate((element, where) => element.scrollIntoView({ behavior: 'smooth', block: where }), block);
      await pause(900);
    },

    /** Rola o conteúdo principal suavemente. */
    async glide(pixels: number, ms = 1500) {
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

test('vídeo de apresentação: todas as funcionalidades do painel', async ({ browser, baseURL, request }) => {
  await cleanDatabase();
  rmSync(RAW_DIR, { recursive: true, force: true });

  const context = await browser.newContext({
    baseURL,
    viewport: SIZE,
    deviceScaleFactor: 1,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    colorScheme: 'dark',
    permissions: ['clipboard-read', 'clipboard-write'],
    recordVideo: {
      dir: RAW_DIR,
      size: SIZE,
      showActions: {
        cursor: 'pointer',
        duration: 800,
        style: {
          title: 'display:none',
          point: 'width:30px;height:30px;border-radius:50%;background:rgba(226,180,60,.28);border:2px solid rgba(240,199,90,.95)',
        },
      },
    },
  });

  const page = await context.newPage();
  const d = director(page);
  const detail = page.getByRole('region', { name: 'Detalhe da cobrança' });
  const nav = page.getByRole('navigation', { name: 'Principal' });
  const clientList = page.getByRole('navigation', { name: 'Clientes' });

  const keys = { loja: '', mercado: '' };
  const loja = clientSystem(request, () => keys.loja);
  const mercado = clientSystem(request, () => keys.mercado);
  const hooksFor = (txid: string) => receiver.received.filter(hook => hook.body?.data?.txid === txid);

  // ─── Abertura: /presentation por 8 segundos ──────────────────────────────────────────────
  await page.goto('/presentation');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Mocked Payment\s*Gateway/);
  const presentationShownAt = Date.now();
  // O cursor leva ~1 s até o botão: o painel abre perto dos 8 s de apresentação.
  await page.waitForTimeout(OPENING_MS - 1000);
  // As moedinhas que sobem pela tela passam por cima do botão: sem `force`, o clique espera elas saírem.
  await page.getByRole('link', { name: 'Abrir o painel' }).click({ force: true });
  await expect(page).toHaveURL('/');
  await expect(nav).toBeVisible();
  console.log(`Apresentação na tela por ${((Date.now() - presentationShownAt) / 1000).toFixed(1)} s`);
  await d.pause(1200);

  // ─── 1. Painel recém-instalado ───────────────────────────────────────────────────────────
  await d.chapter('Recém-instalado', 'Banco vazio: nenhum cliente, nenhuma cobrança');
  await expect(page.getByText('Nenhum cliente cadastrado.', { exact: false })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Ao vivo' })).toBeVisible();
  await d.say('O painel já abre conectado ao gateway por Server-Sent Events: tudo aqui atualiza ao vivo.', 3200);
  await d.say('Sem clientes, ainda não dá para criar cobranças. O primeiro passo é cadastrar um.', 2600);
  await d.click(page.getByRole('link', { name: 'Ir para Clientes' }), 1000);
  await expect(page).toHaveURL('/clientes');

  // ─── 2. Clientes ─────────────────────────────────────────────────────────────────────────
  await d.chapter('Clientes', 'Cada sistema que integra com o gateway é um cliente');
  await d.say('Um cliente é o sistema que cria cobranças e recebe os webhooks.', 2200);
  await d.click(page.getByRole('button', { name: 'Novo cliente' }));

  let dialog = page.getByRole('dialog', { name: 'Novo cliente' });
  await d.type(dialog.getByLabel('Nome'), LOJA);
  await d.type(dialog.getByLabel(/URL do webhook/), receiver.url('/webhooks/pix'));
  await d.say('A URL do webhook é o endpoint do sistema da loja que recebe os eventos.', 2200);
  await d.click(dialog.getByRole('button', { name: 'Criar cliente' }), 900);

  await expect(toast(page, 'Cliente criado.')).toBeVisible();
  let keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
  const firstEnv = await keyDialog.locator('pre').innerText();
  keys.loja = firstEnv.match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;
  const firstSecret = firstEnv.match(/PIX_WEBHOOK_SECRET=(whsec_\w+)/)![1]!;
  await d.say('A API key aparece uma única vez, já no formato do .env do sistema do cliente.', 3200);
  await d.click(keyDialog.getByRole('button', { name: 'Copiar' }), 900);
  await d.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 1000);
  await expect(clientList.getByRole('button', { name: new RegExp(LOJA) })).toHaveAttribute('aria-current', 'true');

  await d.say('No detalhe ficam as credenciais: só o prefixo da API key e o segredo que assina os webhooks.', 2800);
  await d.click(page.getByRole('button', { name: 'Mostrar' }), 1400);
  await d.click(page.getByRole('button', { name: 'Ocultar' }), 600);
  await d.click(page.getByRole('button', { name: `Segredo do webhook: ${firstSecret}` }), 800);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(firstSecret);

  await d.focus(page.locator('#detail-pix'));
  await d.say('Os dados do recebedor vão no BR Code de cada cobrança.', 1200);
  await d.type(page.locator('#detail-pix'), 'pix@lojadobairro.com.br');
  await d.type(page.locator('#detail-city'), 'NATAL');
  await d.click(page.getByRole('button', { name: 'Salvar', exact: true }), 600);
  await expect(toast(page, 'Cliente atualizado.')).toBeVisible();
  await d.pause(800);

  await d.focus(page.getByRole('button', { name: 'Gerar nova API key' }));
  await d.say('Perdeu a chave? Gere outra: a anterior para de funcionar na hora.', 1600);
  await d.click(page.getByRole('button', { name: 'Gerar nova API key' }));
  await d.click(page.getByRole('dialog', { name: 'Gerar nova API key' }).getByRole('button', { name: 'Gerar nova API key' }), 1200);
  keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
  const oldKey = keys.loja;
  keys.loja = (await keyDialog.locator('pre').innerText()).match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;
  expect(keys.loja).not.toBe(oldKey);
  await d.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 800);

  await d.click(page.getByRole('button', { name: 'Gerar novo segredo' }));
  await d.click(page.getByRole('dialog', { name: 'Gerar novo segredo' }).getByRole('button', { name: 'Gerar novo segredo' }), 800);
  await expect(toast(page, 'Novo segredo do webhook gerado.')).toBeVisible();
  await d.pause(800);

  // Um segundo cliente, sem webhook próprio e com o webhook no modo token + só o txid.
  await d.focus(page.getByRole('button', { name: 'Novo cliente' }), 'start');
  await d.say('Um segundo cliente, desta vez sem webhook.', 1200);
  await d.click(page.getByRole('button', { name: 'Novo cliente' }));
  dialog = page.getByRole('dialog', { name: 'Novo cliente' });
  await d.type(dialog.getByLabel('Nome'), MERCADO);
  await d.click(dialog.getByRole('button', { name: 'Criar cliente' }), 900);
  keyDialog = page.getByRole('dialog', { name: 'Guarde a API key agora' });
  keys.mercado = (await keyDialog.locator('pre').innerText()).match(/PIX_API_KEY=(mpg_test_\w+)/)![1]!;
  await d.click(keyDialog.getByRole('button', { name: 'Já guardei' }), 900);
  await expect(clientList.getByRole('button', { name: new RegExp(MERCADO) })).toContainText('Sem webhook');

  await d.focus(page.locator('#detail-auth'));
  await d.say('O webhook pode ser autenticado por HMAC ou por token, e levar o corpo completo ou só o txid.', 1800);
  await d.pick(page.locator('#detail-auth'), 'Segredo no X-Webhook-Token');
  await d.pick(page.locator('#detail-payload'), 'Só o txid');
  await d.click(page.getByRole('button', { name: 'Salvar', exact: true }), 600);
  await expect(toast(page, 'Cliente atualizado.').first()).toBeVisible();
  await d.pause(1000);

  // ─── 3. Cobranças ao vivo ────────────────────────────────────────────────────────────────
  await d.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 900);
  await d.chapter('Cobranças ao vivo', 'A fila de todos os clientes, atualizada em tempo real');
  await d.say('O sistema da loja começa a criar cobranças pela API de integração…', 1400);

  const orders = [
    { amount: 8990, description: 'Pedido #1042' },
    { amount: 2450, description: 'Pedido #1043' },
    { amount: 15900, description: 'Assinatura mensal', payer: { name: 'Maria Souza' } },
  ];
  const created: Record<number, ICharge> = {};
  for (const order of orders) {
    created[order.amount] = await loja.createCharge(order);
    await expect(chargeRow(page, brl(order.amount), LOJA)).toBeVisible();
    await d.system(`Sistema da ${LOJA}`, [
      'POST /api/charges',
      `{ "amount": ${order.amount}, "description": "${order.description}" }`,
      `→ 201 · txid ${created[order.amount]!.txid.slice(0, 12)}…`,
    ], 1700);
  }
  const mercadoCharge = await mercado.createCharge({ amount: 5600, description: 'Compra #77' });
  await expect(chargeRow(page, brl(5600), MERCADO)).toBeVisible();
  await d.say('Cada cobrança é uma moeda: o aro dourado é o prazo que ainda resta.', 2600);

  await d.say('Também dá para criar uma cobrança de teste direto pelo painel.', 1200);
  await d.click(page.getByRole('button', { name: 'Nova cobrança de teste' }));
  dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
  await d.pick(dialog.locator('#new-client'), LOJA);
  await d.type(dialog.getByLabel('Valor'), '37,50');
  await d.pick(dialog.locator('#new-expires'), '5 minutos');
  await d.type(dialog.getByLabel('Descrição'), 'Pedido balcão');
  await d.click(dialog.getByRole('button', { name: 'Criar cobrança' }), 900);
  await expect(toast(page, `Cobrança criada. ${brl(3750)} · ${LOJA}`)).toBeVisible();
  await expect(detail.getByRole('heading', { name: brl(3750) })).toBeVisible();

  await d.say('O detalhe traz o Pix copia e cola (BR Code) e as opções de simulação.', 1800);
  await d.click(detail.getByRole('button', { name: 'Copiar', exact: true }), 900);
  await expect(detail.getByRole('button', { name: 'Copiado' })).toBeVisible();

  const counter = await page.evaluate(() => navigator.clipboard.readText());
  expect(counter).toMatch(/^000201/);
  await d.type(detail.getByLabel('Pagador'), 'João Pereira');
  await d.pick(detail.locator('#pay-webhook'), 'Entregar duplicado');
  await detail.getByRole('spinbutton', { name: 'Cópias extras' }).fill('1');
  await d.say('Pagando com o webhook duplicado: o handler da loja precisa ser idempotente.', 2000);
  await d.click(detail.getByRole('button', { name: 'Marcar como pago' }), 600);
  await expect(toast(page, `Pix de ${brl(3750)} recebido`)).toBeVisible();
  await expect(statusPill(detail, 'Paga')).toBeVisible();
  const counterTxid = ((await (await request.get('/api/central/charges?status=paid')).json()).data.items as ICharge[])
    .find(charge => charge.amount === 3750)!.txid;
  const copies = await receiver.waitFor(hook => hook.body?.data?.txid === counterTxid, { count: 2 });
  await d.system(`Webhook recebido pela ${LOJA}`, [
    `2× charge.paid · ${brl(3750)}`,
    `X-Webhook-Id ${copies[0]!.headers['x-webhook-id']!.toString().slice(0, 18)}…`,
    'Mesmo id nas duas entregas: processe uma vez só.',
  ], 3400);

  await d.say('Direto da fila, um clique marca como pago.', 1200);
  await d.click(chargeRow(page, brl(2450), LOJA).getByRole('button', { name: 'Marcar como pago' }), 900);
  await expect(toast(page, `Pix de ${brl(2450)} recebido`)).toBeVisible();
  await expect(chargeRow(page, brl(2450), LOJA)).toBeHidden();

  await d.click(chargeRow(page, brl(8990), LOJA), 900);
  await d.say('Webhook atrasado: a reconciliação do sistema precisa achar o pagamento antes.', 1600);
  await d.pick(detail.locator('#pay-webhook'), 'Entregar atrasado');
  await d.type(detail.getByRole('spinbutton', { name: 'Atraso em segundos' }), '5');
  const delayedFrom = Date.now();
  await d.click(detail.getByRole('button', { name: 'Marcar como pago' }), 600);
  await expect(statusPill(detail, 'Paga')).toBeVisible();
  await d.say('A cobrança já está paga no gateway, mas o webhook ainda não saiu…', 1000);
  await receiver.waitFor(hook => hook.body?.data?.txid === created[8990]!.txid, { timeoutMs: 20_000 });
  await d.system(`Webhook recebido pela ${LOJA}`, [
    `charge.paid · ${brl(8990)}`,
    `chegou ${Math.round((Date.now() - delayedFrom) / 1000)} s depois do pagamento`,
  ], 2600);

  await d.click(chargeRow(page, brl(15900), LOJA), 900);
  await expect(detail.locator('dl > div').filter({ hasText: 'Pagador esperado' })).toContainText('Maria Souza');
  await d.say('Webhook perdido: só a consulta à API acha o pagamento.', 1400);
  await d.pick(detail.locator('#pay-webhook'), 'Perder o webhook');
  await d.click(detail.getByRole('button', { name: 'Marcar como pago' }), 1200);
  await expect(statusPill(detail, 'Paga')).toBeVisible();
  const lost = await (await loja.raw('get', `/api/charges/${created[15900]!.txid}`)).json();
  expect(hooksFor(created[15900]!.txid)).toEqual([]);
  await d.system(`Sistema da ${LOJA} · reconciliação`, [
    'Nenhum webhook chegou para esta cobrança.',
    `GET /api/charges/${created[15900]!.txid.slice(0, 12)}…`,
    `→ 200 · status "${lost.data.status}" · e2e ${String(lost.data.e2e_id).slice(0, 14)}…`,
  ], 3400);

  await d.say('Cobrança que paga sozinha: o gateway confirma depois de alguns segundos.', 1200);
  await d.click(page.getByRole('button', { name: 'Nova cobrança de teste' }));
  dialog = page.getByRole('dialog', { name: 'Nova cobrança de teste' });
  await d.type(dialog.getByLabel('Valor'), '12,00');
  await d.type(dialog.getByLabel('Descrição'), 'Café e pão de queijo');
  await d.click(dialog.locator('#new-autopay'));
  await d.type(dialog.getByRole('spinbutton', { name: 'Segundos até pagar' }), '4');
  await d.click(dialog.getByRole('button', { name: 'Criar cobrança' }), 600);
  await expect(statusPill(detail, 'Aguardando')).toBeVisible();
  await expect(statusPill(detail, 'Paga')).toBeVisible({ timeout: 20_000 });
  await expect(detail.locator('dd').filter({ hasText: /^Auto-pagamento$/ })).toBeVisible();
  await d.pause(1800);

  const toExpire = await loja.createCharge({ amount: 4200, description: 'Pedido #1050' });
  const toCancel = await loja.createCharge({ amount: 6300, description: 'Pedido #1051' });
  await d.pause(1200);
  await d.click(chargeRow(page, brl(4200), LOJA), 900);
  await d.say('Também dá para expirar ou cancelar uma cobrança pendente.', 1200);
  await d.click(detail.getByRole('button', { name: 'Expirar agora' }), 900);
  await expect(toast(page, `Cobrança expirada. ${brl(4200)} · ${LOJA}`)).toBeVisible();
  await d.click(chargeRow(page, brl(6300), LOJA), 900);
  await d.click(detail.getByRole('button', { name: 'Cancelar cobrança' }), 900);
  await expect(toast(page, `Cobrança cancelada. ${brl(6300)} · ${LOJA}`)).toBeVisible();
  await receiver.waitFor(hook => hook.body?.data?.txid === toCancel.txid);
  expect(hooksFor(toExpire.txid).map(hook => hook.body.event)).toEqual(['charge.expired']);

  await d.say('As abas filtram por status, com a contagem de cada um.', 1000);
  await d.click(page.getByRole('tab', { name: /^Pagas/ }), 1600);
  await expect(chargeRow(page, brl(2450), LOJA)).toContainText('paga às');
  await d.click(page.getByRole('tab', { name: /^Expiradas/ }), 1400);
  await d.click(page.getByRole('tab', { name: /^Canceladas/ }), 1400);
  await d.click(page.getByRole('tab', { name: /^Aguardando/ }), 1200);

  await d.click(detail.getByRole('button', { name: 'Fechar detalhe' }), 900);
  const feed = page.locator('aside').getByRole('region', { name: 'Atividade ao vivo' });
  await d.say('Sem uma cobrança aberta, o painel mostra a atividade ao vivo, com os nomes dos eventos do webhook.', 2800);
  await d.click(feed.getByRole('button').filter({ hasText: 'Cobrança paga' }).filter({ hasText: brl(8990) }), 1400);
  await expect(detail.getByRole('heading', { name: brl(8990) })).toBeVisible();

  await d.say('O filtro por cliente fica na URL.', 900);
  await d.pick(page.getByRole('combobox', { name: 'Cliente' }), MERCADO);
  await expect(chargeRow(page, brl(5600), MERCADO)).toBeVisible();
  await d.pause(1400);
  await d.pick(page.getByRole('combobox', { name: 'Cliente' }), 'Todos os clientes');
  await d.pause(800);

  // ─── 4. Simulação por cliente ────────────────────────────────────────────────────────────
  await d.click(chargeRow(page, brl(5600), MERCADO), 800);
  await d.click(detail.getByRole('link', { name: new RegExp(MERCADO) }), 1000);
  await expect(page).toHaveURL(/\/clientes\?id=/);
  await d.click(clientList.getByRole('button', { name: new RegExp(LOJA) }), 1000);
  await d.chapter('Simulação', 'Cenários de falha por cliente, só na central');
  const scenarios = page.locator('section[aria-labelledby="simulation-title"]');
  await d.focus(scenarios, 'start');
  await expect(scenarios.getByText('Nenhum cenário ativo')).toBeVisible();
  await d.say('PSP fora do ar: toda a API de integração do cliente passa a responder 503.', 1400);
  await d.click(page.locator('#sim-outage'));
  await d.click(page.getByRole('button', { name: 'Salvar cenários' }), 600);
  await expect(toast(page, 'Cenários de simulação salvos.')).toBeVisible();
  const outage = await loja.raw('post', '/api/charges', { amount: 1000 });
  const outageBody = await outage.json();
  expect(outage.status()).toBe(503);
  await d.system(`Sistema da ${LOJA}`, ['POST /api/charges', `→ ${outage.status()} · "${outageBody.code}"`], 2800);

  await d.click(page.locator('#sim-outage'));
  await d.say('Latência, falhas aleatórias, webhooks perdidos, atrasados ou duplicados, e auto-pagamento.', 1200);
  await d.type(page.locator('#sim-latency'), '400');
  await d.type(page.locator('#sim-duplicates'), '1');
  await d.click(page.locator('#sim-autopay'), 500);
  await d.click(page.locator('#sim-autopay'), 400);
  await d.click(page.getByRole('button', { name: 'Salvar cenários' }), 600);
  await expect(scenarios.getByText('2 cenários ativos')).toBeVisible();
  await d.pause(1000);

  await d.focus(page.getByRole('textbox', { name: 'Valor do Pix' }));
  await d.say('Pix sem cobrança: chega como pix.received e só a reconciliação liga a um pedido.', 1600);
  await d.type(page.getByRole('textbox', { name: 'Valor do Pix' }), '19,90');
  await d.click(page.getByRole('button', { name: 'Enviar Pix' }), 600);
  await expect(toast(page, 'Pix sem cobrança recebido.')).toBeVisible();
  const pixHooks = await receiver.waitFor(hook => hook.body?.event === 'pix.received', { count: 2 });
  expect(pixHooks[0]!.headers['x-webhook-id']).toBe(pixHooks[1]!.headers['x-webhook-id']);
  await d.system(`Webhook recebido pela ${LOJA}`, [
    `2× pix.received · ${brl(1990)} · X-Webhook-Id igual nas duas`,
    'Duplicado pelo cenário "Duplicar os webhooks".',
  ], 2800);

  await d.click(clientList.getByRole('button', { name: new RegExp(MERCADO) }), 1000);
  await d.focus(page.locator('section[aria-labelledby="simulation-title"]'), 'start');
  await d.say(`No ${MERCADO}, todos os webhooks se perdem.`, 1000);
  await d.click(page.locator('#sim-drop'));
  await d.click(page.getByRole('button', { name: 'Salvar cenários' }), 600);
  await expect(scenarios.getByText('1 cenário ativo')).toBeVisible();
  await d.pause(800);

  await d.focus(page.getByRole('link', { name: 'Ver cobranças' }));
  await d.click(page.getByRole('link', { name: 'Ver cobranças' }), 1600);
  await expect(page).toHaveURL(/\/\?cliente=/);
  await expect(page.getByRole('combobox', { name: 'Cliente' })).toContainText(MERCADO);

  // ─── 5. Playground ───────────────────────────────────────────────────────────────────────
  await d.click(nav.getByRole('link', { name: 'Playground' }), 900);
  await d.chapter('Playground', 'O fluxo completo de uma cobrança, com QR Code e webhook próprio');
  await d.pick(page.getByRole('combobox', { name: 'Cliente' }), LOJA);
  await expect(page.getByRole('heading', { name: 'Nenhuma cobrança no playground' })).toBeVisible();
  await d.click(page.getByRole('button', { name: 'Gerar cobrança' }), 900);
  await expect(page).toHaveURL(/txid=/);
  const checkout = page.getByRole('region', { name: 'Playground' });
  const info = page.getByRole('region', { name: 'Informações da cobrança' });
  await expect(checkout.getByRole('status')).toContainText('Aguardando o pagamento');
  await d.say('O QR Code é gerado no navegador a partir do BR Code. A cobrança tem um webhook só dela.', 3200);
  await d.click(info.getByRole('button', { name: 'Marcar como paga' }), 600);
  await expect(toast(page, 'Webhook charge.paid recebido pela cobrança')).toBeVisible();
  await expect(checkout.getByRole('status')).toContainText('Pagamento recebido');
  await d.say('A tela só dá o pagamento como recebido quando o charge.paid chega ao webhook da cobrança.', 2600);
  await expect(info.getByRole('listitem').filter({ hasText: 'duplicado' })).toHaveCount(1);
  const paidHook = info.getByRole('listitem').filter({ hasText: 'charge.paid' }).first();
  await d.focus(paidHook);
  await d.click(paidHook.locator('summary'), 900);
  await d.say('Cada webhook recebido mostra a tentativa e o corpo cru. A cópia duplicada vem marcada.', 3000);

  await d.focus(page.getByRole('button', { name: 'Nova cobrança' }));
  await d.click(page.getByRole('button', { name: 'Nova cobrança' }), 1200);
  await expect(checkout.getByRole('status')).toContainText('Aguardando o pagamento');
  await d.click(info.getByRole('button', { name: 'Cancelar' }), 800);
  await expect(checkout.getByRole('status')).toContainText('Cobrança cancelada');
  await d.pause(1600);

  await d.say(`Trocando para o ${MERCADO}, que perde todos os webhooks:`, 1000);
  await d.pick(page.getByRole('combobox', { name: 'Cliente' }), MERCADO);
  await d.click(page.getByRole('button', { name: 'Gerar cobrança' }), 1200);
  await d.click(info.getByRole('button', { name: 'Marcar como paga' }), 800);
  await expect(checkout.getByRole('status')).toContainText('O gateway já mudou o status, mas o webhook ainda não chegou');
  await d.say('O gateway mudou o status, mas o webhook não chega: é aqui que a reconciliação entra.', 3200);

  // ─── 6. Documentação ─────────────────────────────────────────────────────────────────────
  await d.click(nav.getByRole('link', { name: 'Como funciona' }), 900);
  await d.chapter('Documentação', 'Guia de integração em três idiomas, com a URL deste gateway');
  await d.hush();
  await d.glide(600, 1800);
  await d.glide(700, 1800);
  await d.click(page.getByRole('link', { name: /A seguir\s*Integração/ }), 1400);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Integração');
  const tabs = page.getByRole('tablist', { name: 'Code' }).first();
  await d.focus(tabs, 'start');
  await d.say('Exemplos em curl, Node e Laravel. A linguagem escolhida vale para a página toda.', 1200);
  await d.click(tabs.getByRole('tab', { name: 'Node' }), 1400);
  await d.click(tabs.getByRole('tab', { name: 'Laravel' }), 1400);
  const envBlock = page.locator('figure').filter({ hasText: 'PIX_GATEWAY_URL=' }).first();
  await d.focus(envBlock);
  await d.click(envBlock.getByRole('button', { name: 'Copiar' }), 1000);
  await d.hush();
  await d.glide(800, 1600);
  await d.click(page.getByRole('link', { name: /A seguir\s*Webhooks/ }), 1200);
  await d.glide(700, 1600);
  await d.click(page.getByRole('link', { name: /A seguir\s*Simulação/ }), 1200);
  await d.glide(700, 1600);
  await d.click(page.getByRole('link', { name: /A seguir\s*Referência da API/ }), 1200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Referência da API');
  await d.say('A referência lista só as rotas de integração, com os campos de cada corpo.', 1200);
  const more = page.getByRole('main').getByText('Ver mais sobre o corpo').first();
  await d.focus(more);
  await d.click(more, 1800);
  await d.click(page.getByRole('main').getByText('Ver menos').first(), 900);
  const toc = page.getByRole('navigation', { name: 'Nesta página' });
  await d.click(toc.getByRole('link', { name: 'Eventos em tempo real' }), 1600);
  await d.click(toc.getByRole('link', { name: 'Códigos' }), 1600);
  await d.hush();

  // ─── 7. Idioma e tema ────────────────────────────────────────────────────────────────────
  await d.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 900);
  await d.chapter('Idioma e tema', 'Português, español e english; claro, escuro ou do sistema');
  await d.pick(page.locator('#pref-language'), 'English');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live charges');
  await d.pause(1400);
  await d.pick(page.locator('#pref-language'), 'Español');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobros en vivo');
  await d.pause(1400);
  await d.pick(page.locator('#pref-language'), 'Português');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cobranças ao vivo');
  const themes = page.getByRole('radiogroup', { name: 'Tema' });
  await d.click(themes.getByRole('radio', { name: 'Claro' }), 2000);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await d.click(themes.getByRole('radio', { name: 'Escuro' }), 1600);
  await expect(page.locator('html')).toHaveClass(/dark/);
  await d.click(themes.getByRole('radio', { name: 'Sistema' }), 800);

  // ─── 8. Telas menores ────────────────────────────────────────────────────────────────────
  await d.chapter('Telas menores', 'O painel se adapta ao tablet e ao celular');
  await page.setViewportSize({ width: 1024, height: 900 });
  await d.pause(1000);
  await d.click(chargeRow(page, brl(5600), MERCADO), 1800);
  const sheet = page.getByRole('dialog', { name: 'Detalhe da cobrança' });
  await expect(sheet.getByRole('heading', { name: brl(5600) })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await d.pause(800);
  await page.setViewportSize({ width: 390, height: 844 });
  await d.pause(1200);
  await d.click(page.getByRole('button', { name: 'Abrir menu' }), 1200);
  await d.click(page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Clientes' }), 1400);
  await expect(page).toHaveURL('/clientes');
  await page.setViewportSize(SIZE);
  await d.pause(1000);

  // ─── 9. Remover um cliente ───────────────────────────────────────────────────────────────
  await d.click(clientList.getByRole('button', { name: new RegExp(MERCADO) }), 1000);
  await d.focus(page.getByRole('button', { name: 'Remover', exact: true }));
  await d.say('Remover um cliente apaga as cobranças e o histórico de webhooks dele.', 1400);
  await d.click(page.getByRole('button', { name: 'Remover', exact: true }));
  await d.click(page.getByRole('dialog', { name: `Remover ${MERCADO} e todas as cobranças dele?` }).getByRole('button', { name: 'Remover' }), 600);
  await expect(toast(page, 'Cliente removido.')).toBeVisible();
  await expect(clientList.getByRole('button', { name: new RegExp(MERCADO) })).toHaveCount(0);
  await d.pause(1200);

  await d.click(nav.getByRole('link', { name: 'Cobranças ao vivo' }), 1200);
  await d.say(`De volta à fila: o histórico da ${LOJA} continua aqui.`, 2400);
  await d.hush();
  await d.click(page.getByRole('tab', { name: /^Pagas/ }), 2600);

  // ─── Encerramento ───────────────────────────────────────────────────────────────────────
  // A cena inteira: a cobrança nasce, é paga e o webhook sai entregue.
  await page.goto('/presentation', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('entregue · 200')).toBeVisible();
  await d.pause(2500);
  const endedAt = Date.now();

  await context.close();
  await saveVideo(await page.video()!.path(), (endedAt - presentationShownAt) / 1000);
});

/** Instante (s) em que a primeira tela pinta no vídeo cru: a primeira troca de cena depois da página em branco. */
function firstPaint(rawPath: string): number {
  const probe = spawnSync('ffmpeg', ['-v', 'info', '-t', '10', '-i', rawPath, '-vf', "select='gt(scene,0.1)',showinfo", '-f', 'null', '-'], { encoding: 'utf8' });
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
