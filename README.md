# Mocked Payment Gateway

Gateway de pagamento **Pix** mockado, para testar integrações sem usar (nem pagar) um PSP de verdade. Ele se comporta como um provedor real: cria cobranças com BR Code, é a fonte da verdade do status, envia webhooks assinados com retentativas e lista os Pix recebidos. Uma cobrança é sempre paga pelo valor exato (não há pagamento parcial) e não há devoluções. A simulação (marcar um Pix como pago, expirar cobranças, provocar falhas) é gerida só pela central, por cobrança e por cliente.

Feito em **Nuxt 4.6** (Nitro) + **PostgreSQL** + **Drizzle ORM**, com um painel em **shadcn-vue + Tailwind 4**: documentação de integração e uma fila ao vivo para marcar Pix como pagos.

## Subindo

```bash
cp .env.example .env   # ajuste APP_PORT e POSTGRES_PORT
make install           # build, npm install, containers, migrations e seed
```

A seed cria um merchant e mostra a `api_key` e o `webhook_secret` no terminal. Para ter credenciais fixas entre reinstalações, preencha `SEED_MERCHANT_API_KEY` e `SEED_MERCHANT_WEBHOOK_SECRET` no `.env`.

Outros comandos: `make up`, `make down`, `make logs`, `make db-migrate`, `make db-seed`, `make test`, `make test-e2e`, `make in-app`.

Sem Docker: suba um Postgres, use `POSTGRES_HOST=localhost` e rode `npm install && npm run db:migrate && npm run db:seed && npm run dev`. A versão do Node está em `.nvmrc` (`nvm use`).

> **Testes no host:** os testes (Vitest e Playwright) rodam fora do container e leem o mesmo `.env`, por isso o `.env.example` traz `POSTGRES_HOST=localhost` e a porta publicada em `POSTGRES_PORT`. O container do app não usa esses dois valores: o compose os sobrescreve pelo nome do serviço.

> **Playground:** o worker entrega os webhooks das cobranças do playground no próprio gateway, em `NUXT_INTERNAL_BASE_URL` (padrão `http://127.0.0.1:3000`, a porta de dentro do container, não a `APP_PORT`).

> **Webhook para um projeto no host:** com o gateway no Docker, cadastre a URL como `http://host.docker.internal:PORTA/...` (o compose já mapeia esse host).

## Painel

Abra `http://localhost:APP_PORT`. É uma central aberta (sem login, ligada por `NUXT_CENTRAL_ENABLED`) que vê todos os clientes. No código ela vem **desligada**; o `.env.example` a liga para o uso local, e o servidor avisa no log ao subir com ela ligada. Não exponha a porta fora da sua máquina ou rede de testes:

- **Cobranças ao vivo** (`/`): as cobranças de todos os clientes, com o dono de cada uma, aparecendo assim que são criadas. Cada uma é uma moeda cujo aro é o prazo restante. Um clique em **Marcar como pago** simula o pagamento (sempre pelo valor exato); o detalhe mostra o copia e cola, permite perder, atrasar ou duplicar o webhook, expirar ou cancelar, e lista os **webhooks da cobrança**: cada entrega com o status, as tentativas (HTTP devolvido, erro, duração) e a próxima tentativa, com **Reenviar** para as já resolvidas. Filtro por cliente em `?cliente=<id>`.
- **Clientes** (`/clientes`): cria clientes (os sistemas que integram), mostra a API key uma única vez, gera nova API key ou novo segredo de webhook, edita a URL e os modos do webhook e configura os **cenários de simulação** de cada cliente (onde também se envia um Pix sem cobrança).
- **Playground** (`/playground`): demonstra o fluxo completo de uma cobrança de um cliente. **Gerar cobrança** cria uma cobrança de valor aleatório e mostra o QR Code (gerado no navegador a partir do BR Code); ao lado ficam os dados dela e as ações de pagar e cancelar. A cobrança tem um webhook próprio (`charges.webhook_url`), que recebe só os eventos dela, no lugar do webhook do cliente: a tela só dá o pagamento como recebido quando o `charge.paid` chega lá. Valem os cenários de simulação do cliente (modo do payload, autenticação, perda, atraso, duplicatas).
- **Documentação** (`/docs`): como funciona, integração passo a passo (curl, Node, Laravel), webhooks, simulação e a referência das rotas de integração. Os exemplos usam a URL do próprio gateway.
- **Apresentação** (`/presentation`): tela de abertura animada para vídeo, fora da navegação e sem o layout do painel. `npm run demo:video` grava um vídeo de todas as telas (Playwright, banco `<POSTGRES_DB>_demo`, porta `DEMO_PORT`, padrão 3200) em `videos/`.

Idioma (pt-BR, es-MX, en-US) e tema (claro, escuro, sistema) ficam na barra lateral e são guardados no navegador. Os textos estão em `app/locales/` e o conteúdo da documentação em `app/content/docs/`.

O navegador não recebe webhooks, então o painel ouve `GET /api/central/events` (Server-Sent Events). O domínio publica cada mudança com `pg_notify` dentro da mesma transação do webhook (`server/domain/realtime.ts`), e o plugin `server/plugins/realtime.ts` repassa aos painéis conectados. Funciona com várias instâncias.

## Convenções da API

- Autenticação: `Authorization: Bearer <api_key>` nas rotas de integração. As rotas `/api/central/*` são abertas.
- As rotas de integração respondem só com código, sem mensagens, porque a conversa é entre sistemas:

  ```json
  { "success": false, "code": "charge_not_pending", "data": null }
  ```

  Os códigos estão em `shared/constants/apiCode.ts` (`EApiCode`). As rotas da central acrescentam `message` (`pt-br`, `es-mx`, `en-us`) para o painel.

- Chaves JSON em `snake_case`. Valores monetários em **centavos inteiros** (`5000` = R$ 50,00).
- Listas paginadas: `?page=1&per_page=15` → `data: { items, meta: { page, per_page, total, last_page } }`.
- Erro de validação: HTTP 422, `code: validation_error` e `data.errors: [{ path, code }]` (código do Zod, como `too_small`, ou da regra, como `paid_at_in_future`).

## Rotas

### Cobranças

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/api/charges` | Cria a cobrança. Aceita header `Idempotency-Key` (mesma chave e mesmo corpo devolvem a original com `charge_replayed`; mesma chave com outro corpo é `422 idempotency_key_mismatch`). Corpo: `amount`, `expires_in` (s, padrão 1800), `txid?`, `description?`, `external_reference?`, `payer?`, `metadata?` |
| GET | `/api/charges` | Lista. Filtros: `status`, `external_reference`, `from`, `to` |
| GET | `/api/charges/:txid` | **Fonte da verdade**: status, `paid_at`, `e2e_id` e `qr_code` (o BR Code copia e cola; a imagem do QR Code é gerada pelo sistema do cliente) |
| PATCH | `/api/charges/:txid/cancel` | Cancela uma cobrança pendente |
| GET | `/api/qr/:location_id` | Location pública do BR Code (o que o app do banco lê ao escanear) |

Status: `pending` → `paid` · `expired` · `cancelled`. A expiração é feita pelo próprio gateway quando `expires_at` vence.

### Pix recebidos

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/received` | Pix recebidos no período (`from`, `to`; padrão últimas 24h). Filtros: `txid`, `with_charge` |
| GET | `/api/received/:e2e_id` | Um Pix |

### Tempo real

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/events` | Server-Sent Events do merchant: `charge.created`, `charge.paid`, `charge.expired`, `charge.cancelled`, `pix.received`. Mesmo formato do webhook. Autentica por `Authorization`, então use `fetch` com stream (o `EventSource` não envia headers) |

### Conta

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/me` | Merchant dono da API key (sem os cenários de simulação) |
| GET | `/api/health` | Saúde: `status` `ok`, `degraded` (worker parado ou com erro, LISTEN caído) ou `down` (banco fora, HTTP 503), com o detalhe em `checks` |

### Central (interna, usada pelo painel)

Sem autenticação, ligadas por `NUXT_CENTRAL_ENABLED`. Não fazem parte da integração e ficam fora da referência da API no painel.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET/POST | `/api/central/merchants` | Lista (com `pending_charges` e `charges_total`) / cria (a resposta traz a `api_key` uma única vez) |
| GET/PUT/DELETE | `/api/central/merchants/:id` | Consulta (inclui o `webhook_secret`) / atualiza / remove |
| PATCH | `/api/central/merchants/:id/rotate-api-key` | Gera nova API key e invalida a anterior |
| PATCH | `/api/central/merchants/:id/rotate-webhook-secret` | Gera novo segredo do webhook |
| PUT | `/api/central/merchants/:id/simulation` | Cenários de simulação do cliente (campos parciais) |
| GET/POST | `/api/central/charges` | Cobranças de todos os clientes (`status`, `merchant_id`) / cria uma cobrança de teste para um cliente (`auto_pay_after_seconds?`) |
| GET | `/api/central/charges/stats` | Contagem por status e total aguardando (`merchant_id?`) |
| GET | `/api/central/charges/:txid` | Uma cobrança, com o cliente dono e o Pix que a pagou (`pix`, ou `null`): quem pagou e de qual banco |
| GET | `/api/central/charges/:txid/webhooks` | As entregas de webhook da cobrança, com as tentativas (status HTTP, corpo da resposta, erro, duração) |
| POST | `/api/central/webhooks/:delivery_id/resend` | Reenvia uma entrega resolvida (perdida, falha ou entregue) como entrega nova do mesmo evento, para a URL atual; pendente responde `409 webhook_not_resendable` |
| POST | `/api/central/charges/:txid/pay` · `/expire` · `/cancel` | Paga (pelo valor exato, com `payer?` e `webhook: { mode, delay_seconds, duplicates }`), expira ou cancela |
| POST | `/api/central/pix` | Pix sem cobrança para um cliente (`merchant_id`, `amount`, `payer?`, `info_payer?`, `webhook?`) |
| GET | `/api/central/events` | Server-Sent Events de todos os clientes |
| POST | `/api/central/playground/charges` | Playground: cobrança de valor aleatório para um cliente (`merchant_id`), com webhook próprio |
| GET | `/api/central/playground/charges/:txid` | Playground: a cobrança (com o Pix que a pagou), a URL do webhook dela e os webhooks já recebidos |
| POST | `/api/central/playground/charges/:txid/webhook` | Playground: endpoint do webhook da cobrança, chamado pelo worker. Valida a assinatura com o segredo do cliente e recusa evento de outro txid (`webhook_txid_mismatch`) |
| GET | `/api/central/playground/charges/:txid/events` | Playground: Server-Sent Events só desta cobrança (os eventos dela e `playground.webhook_received`) |

## Webhooks

Eventos: `charge.paid`, `charge.expired`, `charge.cancelled` e `pix.received` (Pix sem cobrança).

```json
{
  "id": "evento-uuid",
  "event": "charge.paid",
  "created_at": "2026-10-29T01:39:41.000Z",
  "data": { "txid": "…", "charge": { }, "pix": [ { "e2e_id": "E…", "amount": 5000 } ] }
}
```

No modo `minimal`, `data` traz só `{ "txid": "…" }` (no `pix.received`, `{ "e2e_id": "…" }`) e o merchant precisa consultar `GET /api/charges/:txid` (ou `GET /api/received/:e2e_id`), como em alguns PSPs reais.

Headers: `X-Webhook-Id` (id do evento, igual entre duplicatas e retentativas), `X-Webhook-Delivery-Id`, `X-Webhook-Event`, `X-Webhook-Attempt`, `X-Webhook-Timestamp` e:

- `auth_mode = hmac`: `X-Webhook-Signature: t=<unix>,v1=<hex>`, com `v1` = HMAC-SHA256 de `"<t>.<corpo cru>"` com o `webhook_secret` (o formato do Stripe). Como o `t` está dentro da assinatura, o merchant recusa webhooks com `t` a mais de 5 minutos do relógio dele e um webhook capturado não pode ser reenviado depois (replay). O `X-Signature` (HMAC só do corpo) continua saindo por compatibilidade, mas não protege contra replay.
- `auth_mode = token`: `X-Webhook-Token` = o próprio `webhook_secret`.

Verificação no merchant (Node):

```ts
const parts = Object.fromEntries(String(req.headers['x-webhook-signature'] ?? '').split(',').map(p => p.split('=', 2)));
const t = Number(parts.t);
const expected = createHmac('sha256', process.env.PIX_WEBHOOK_SECRET!).update(`${t}.`).update(rawBody).digest('hex');
const fresh = Number.isInteger(t) && Math.abs(Date.now() / 1000 - t) <= 300;
if (!fresh || !safeEqual(expected, String(parts.v1 ?? ''))) return res.status(401).end();
```

Destinos de webhook em endereço link-local (como o metadado de nuvem `169.254.169.254`), não especificado ou multicast são recusados no cadastro (`webhook_url_blocked`) e, se um nome passar a resolver para eles, a entrega falha sem ser feita (`blocked_destination`). Loopback e redes privadas continuam liberados, porque o sistema do cliente costuma rodar na mesma máquina.

Qualquer resposta `2xx` conta como entregue. Fora disso (ou timeout de `NUXT_WEBHOOK_TIMEOUT_MS`), o gateway tenta de novo seguindo `NUXT_WEBHOOK_RETRY_SCHEDULE` (padrão: 10s, 30s, 1min, 5min, 15min, 30min, 1h, 2h, 4h, 8h). Esgotadas as tentativas, a entrega fica `failed` e o pagamento só é achado pela reconciliação (ou por um reenvio pela central). O histórico de entregas, tentativas e o que o playground recebeu é apagado pelo worker depois de `NUXT_RETENTION_DAYS` (padrão 30); entregas pendentes, cobranças e Pix nunca são apagados.

## Simulação

Gerida **só pela central**: o sistema do cliente não tem rota de simulação, só sente os efeitos. Nada disso aparece na referência da API do painel.

- **Por cobrança** (fila ao vivo ou `POST /api/central/charges/:txid/pay`): pagar entregando o webhook na hora, atrasado (`delay_seconds`), duplicado (`duplicates`) ou perdido (`mode: skip`, fica `dropped`); expirar; cancelar. O Pix chega sempre com o valor da cobrança.
- **Por cliente** (`/clientes` → Simulação, ou `PUT /api/central/merchants/:id/simulation`), em `merchants.simulation_settings`:

| Campo | Efeito |
| --- | --- |
| `outage` | Toda a API de integração do cliente responde 503 (PSP fora do ar) |
| `latency_ms` | Atraso em cada resposta |
| `failure_rate` | % de requisições que falham com 500 |
| `webhook_drop` | Todos os webhooks são perdidos |
| `webhook_delay_seconds` | Atraso antes da primeira tentativa de cada webhook |
| `webhook_duplicates` | Cópias extras de cada webhook, com o mesmo `X-Webhook-Id` |
| `auto_pay_after_seconds` | Toda cobrança nova é paga pelo gateway após N segundos (`null` desliga) |

- **Pix sem cobrança** (`POST /api/central/pix`): chega como `pix.received` com `txid` null, para a conferência diária.

## Do guia Laravel para o Nuxt

O guia de referência descreve o lado do merchant. Aqui está o lado do PSP, com as mesmas garantias:

| No guia (Laravel) | Aqui (Nuxt/Nitro) |
| --- | --- |
| Tabela `payments` com `txid` e `e2e_id` únicos, valores em centavos | `charges` e `pix_payments` com as mesmas restrições (`server/db/schema`) |
| Job idempotente com `lockForUpdate` e checagem de status | `confirmChargePayment` com `SELECT … FOR UPDATE` numa transação (`server/domain/payments.ts`) |
| Evento só após o commit | Outbox: o webhook é gravado na mesma transação e enviado pelo worker |
| Fila + `queue:work` + `schedule:run` | Plugin Nitro com worker em processo; reserva com `FOR UPDATE SKIP LOCKED`, seguro com várias instâncias |
| PSP reenvia webhook sem 2xx | Retentativas com intervalos crescentes e histórico de tentativas |
| Assinatura HMAC / token | `auth_mode` `hmac` ou `token` |
| `$gateway->find($txid)` | `GET /api/charges/:txid` |
| `listReceived(from, to)` | `GET /api/received?from&to` |
| Webhook perdido, atrasado, duplicado, PSP fora do ar | Cenários de simulação na central |

O mTLS e a allowlist de IP do guia ficam a cargo da infraestrutura (Nginx) e não são simulados.

## Testes

```bash
npm test               # Vitest: unit + domain (~10 s)
npm run test:unit      # só lógica pura, sem banco
npm run test:domain    # domínio contra o Postgres, no banco <POSTGRES_DB>_test
npm run test:e2e       # Playwright: API e telas, contra o gateway compilado
npm run test:all       # tudo
```

- **Vitest, projeto `unit`** (`tests/unit/**`): BR Code/CRC16, ids, CPF, crypto, envelope e handlers h3, validação, schemas, serializers, worker e plugins (com mocks), `appClient`, parser SSE, formatação, i18n (paridade dos três dicionários) e a documentação (mesma estrutura nos três idiomas, links e rotas que existem).
- **Vitest, projeto `domain`** (`tests/unit/server/domain/**`): o domínio contra um Postgres de verdade: cobranças, pagamentos, idempotência, outbox e entrega de webhooks (para um servidor HTTP local), retentativas, worker, LISTEN/NOTIFY, playground e o caos por cliente. Usa o Postgres do `.env` num banco próprio (`<POSTGRES_DB>_test`), criado e migrado sozinho.
- **Playwright** (`tests/e2e/api/**` e `tests/e2e/ui/**`): compila o app em `.nuxt-e2e`/`.output-e2e` (sem tocar no `.nuxt` do container de desenvolvimento), sobe na porta `E2E_PORT` (padrão 3100) com o banco `<POSTGRES_DB>_e2e` recriado a cada execução, worker a cada 200 ms e retentativas de 1 s. Cobre a API de integração, a central, simulação, webhooks, SSE, playground e todas as telas do painel. `E2E_SKIP_BUILD=1` reaproveita o último build; `npm run test:e2e:ui` abre o modo interativo.

O Postgres precisa estar de pé (`make up`). O Playwright roda no host (o container não tem navegador): na primeira vez, `npx playwright install chromium`.

## Estrutura

```
server/
├── api/          # rotas (uma por arquivo, sufixo do método HTTP)
├── domain/       # regras: cobranças, pagamentos, Pix, webhooks, tempo real, worker
├── schemas/      # schemas Zod compartilhados entre rotas
├── utils/        # envelope de resposta, auth, validação, cripto, utilidades Pix (BR Code, ids)
├── plugins/      # worker em processo e ouvinte do LISTEN/NOTIFY (tempo real)
└── db/           # schema Drizzle, migrations e seed
shared/
├── types/        # envelope, paginação, payloads
└── resources/    # models (I{Recurso}) e enums (E{Nome}) usados pelo back e pelo front
app/
├── pages/        # / (cobranças ao vivo), /clientes, /playground, /docs/* e /presentation
├── locales/      # textos do painel em pt-br, es-mx e en-us
├── content/docs/ # conteúdo da documentação nos três idiomas
├── components/   # ui/ (shadcn-vue), app/ (casca, moeda, preferências), charges/, clients/, docs/, playground/, presentation/
├── composables/  # idioma, stream ao vivo (painel e playground), ações de cobrança, formatação
├── utils/        # appClient (fetch das rotas da central), gatewayStream (SSE)
├── plugins/      # TanStack Vue Query
└── resources/    # services por recurso, um arquivo por endpoint
```

## Licença

Distribuído sob a licença [MIT](LICENSE): pode usar, copiar, modificar e distribuir, inclusive comercialmente, desde que o aviso de copyright e a licença acompanhem as cópias do código.

### Um pedido pessoal

Manter o rodapé "Criado por..." **não** é exigência da licença, e você pode removê-lo. Mesmo assim, se este projeto te poupou tempo ou ajudou no seu trabalho, eu ficaria grato se você mantivesse o link para o meu [LinkedIn](https://www.linkedin.com/in/vin%C3%ADcius-nol%C3%AAto-de-ara%C3%BAjo/) na sua versão, ou desse o crédito de outra forma. É um gesto pequeno que significa muito para mim. Obrigado!
