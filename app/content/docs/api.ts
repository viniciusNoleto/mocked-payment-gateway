import type { SupportedLocale } from '#shared/constants/locale';
import type { DocsBlock, DocsPageDefinition, DocsSectionContent } from './types';
import { errorResponseSample, listEnvelopeSample, streamEventSamples, streamSample } from './samples';

type Text = Record<SupportedLocale, string>;
type BodyField = { name: string; type: string; required?: boolean; text: Text };
type Route = { method: string; path: string; text: Text; body?: { fields: BodyField[]; example: string } };

const t = (pt: string, es: string, en: string): Text => ({ 'pt-br': pt, 'es-mx': es, 'en-us': en });

const CHARGE_BODY_EXAMPLE = `{
  "amount": 4990,
  "expires_in": 1800,
  "txid": "Pedido1042K7m2Q9w4E8r6T1y5",
  "description": "Pedido 1042",
  "external_reference": "1042",
  "payer": { "name": "Maria Souza", "document": "52998224725" },
  "metadata": { "channel": "checkout" }
}`;

/** Os eventos de `GET /api/events`, na ordem em que costumam chegar. O exemplo é o JSON que vem em `data:`; os vazios não têm. */
const EVENTS: [string, Text][] = [
  ['ready', t('Logo que a conexão abre. Daí em diante, o stream já recebe tudo.', 'En cuanto se abre la conexión. Desde ahí, el stream ya recibe todo.', 'As soon as the connection opens. From then on, the stream receives everything.')],
  ['charge.created', t('Uma cobrança foi criada, já com o `qr_code`. Repetir o `POST` com a mesma `Idempotency-Key` não gera outro. Só existe no stream: não tem webhook.', 'Se creó un cobro, ya con el `qr_code`. Repetir el `POST` con la misma `Idempotency-Key` no genera otro. Solo existe en el stream: no tiene webhook.', 'A charge was created, already with its `qr_code`. Repeating the `POST` with the same `Idempotency-Key` does not send another. Stream only: there is no webhook for it.')],
  ['charge.paid', t('Um Pix do valor exato pagou a cobrança, no mesmo momento do webhook `charge.paid`. Aqui `pix` é um objeto só; no webhook, é uma lista.', 'Un Pix por el monto exacto pagó el cobro, en el mismo momento del webhook `charge.paid`. Aquí `pix` es un solo objeto; en el webhook, es una lista.', 'A Pix for the exact amount paid the charge, at the same moment as the `charge.paid` webhook. Here `pix` is a single object; in the webhook, it is a list.')],
  ['charge.expired', t('O prazo (`expires_at`) venceu sem pagamento e o gateway encerrou a cobrança.', 'El plazo (`expires_at`) venció sin pago y el gateway cerró el cobro.', 'The deadline (`expires_at`) passed without payment and the gateway closed the charge.')],
  ['charge.cancelled', t('A cobrança pendente foi cancelada com `PATCH /api/charges/:txid/cancel`.', 'El cobro pendiente se canceló con `PATCH /api/charges/:txid/cancel`.', 'The pending charge was cancelled with `PATCH /api/charges/:txid/cancel`.')],
  ['pix.received', t('Chegou um Pix sem cobrança (`txid: null`), transferido direto para a chave. Entra na reconciliação, mas não paga nenhum pedido.', 'Llegó un Pix sin cobro (`txid: null`), transferido directo a la llave. Entra en la conciliación, pero no paga ningún pedido.', 'A Pix arrived without a charge (`txid: null`), sent straight to the key. It counts for reconciliation but pays no order.')],
  ['ping', t('A cada 20 s, para proxies e o navegador não fecharem a conexão parada. Pode ignorar.', 'Cada 20 s, para que los proxies y el navegador no cierren la conexión inactiva. Puedes ignorarlo.', 'Every 20 s, so proxies and the browser keep the idle connection open. Safe to ignore.')],
];

/** Só as rotas que os sistemas dos clientes chamam, como na referência de um PSP real. A central e a simulação ficam fora. */
const GROUPS: { id: string; title: Text; lead?: Text; routes: Route[]; after?: (locale: SupportedLocale, origin: string) => DocsBlock[] }[] = [
  {
    id: 'cobrancas',
    title: t('Cobranças', 'Cobros', 'Charges'),
    lead: t(
      'A cobrança é o que você espera receber: um valor, um prazo e o BR Code que o pagador lê. Ela é identificada pelo `txid`.',
      'El cobro es lo que esperas recibir: un monto, un plazo y el BR Code que lee el pagador. Se identifica por el `txid`.',
      'A charge is what you expect to receive: an amount, a deadline and the BR Code the payer scans. It is identified by its `txid`.',
    ),
    routes: [
      {
        method: 'POST',
        path: '/api/charges',
        text: t('Cria a cobrança. Aceita o header `Idempotency-Key`: repetir a chamada com a mesma chave devolve a cobrança original.', 'Crea el cobro. Acepta el header `Idempotency-Key`: repetir la llamada con la misma clave devuelve el cobro original.', 'Creates the charge. Accepts the `Idempotency-Key` header: repeating the call with the same key returns the original charge.'),
        body: {
          example: CHARGE_BODY_EXAMPLE,
          fields: [
            { name: 'amount', type: 'integer', required: true, text: t('Valor em centavos, maior que zero. `4990` é R$ 49,90.', 'Monto en centavos, mayor que cero. `4990` son R$ 49,90.', 'Amount in cents, greater than zero. `4990` is R$ 49.90.') },
            { name: 'expires_in', type: 'integer', text: t('Segundos até expirar, de 1 a 604800 (7 dias). Padrão: 1800.', 'Segundos hasta expirar, de 1 a 604800 (7 días). Por defecto: 1800.', 'Seconds until it expires, 1 to 604800 (7 days). Default: 1800.') },
            { name: 'txid', type: 'string', text: t('De 26 a 35 letras e números. Sem ele, o gateway gera um.', 'De 26 a 35 letras y números. Sin él, el gateway genera uno.', '26 to 35 letters and digits. If omitted, the gateway generates one.') },
            { name: 'description', type: 'string', text: t('Até 140 caracteres. Aparece para o pagador.', 'Hasta 140 caracteres. Lo ve el pagador.', 'Up to 140 characters. Shown to the payer.') },
            { name: 'external_reference', type: 'string', text: t('Até 100 caracteres. O id do pedido no seu sistema; serve de filtro na listagem.', 'Hasta 100 caracteres. El id del pedido en tu sistema; sirve de filtro en la lista.', 'Up to 100 characters. The order id in your system; usable as a list filter.') },
            { name: 'payer', type: 'object', text: t('Quem deve pagar. Informativo: o Pix pode vir de outra pessoa.', 'Quién debe pagar. Informativo: el Pix puede venir de otra persona.', 'Who is expected to pay. Informational: the Pix may come from someone else.') },
            { name: 'payer.name', type: 'string', text: t('Até 200 caracteres.', 'Hasta 200 caracteres.', 'Up to 200 characters.') },
            { name: 'payer.document', type: 'string', text: t('CPF (11 dígitos) ou CNPJ (14 dígitos), só números.', 'CPF (11 dígitos) o CNPJ (14 dígitos), solo números.', 'CPF (11 digits) or CNPJ (14 digits), digits only.') },
            { name: 'metadata', type: 'object', text: t('Pares chave-valor livres, devolvidos como foram enviados.', 'Pares clave-valor libres, devueltos tal como se enviaron.', 'Free key-value pairs, returned as sent.') },
          ],
        },
      },
      { method: 'GET', path: '/api/charges', text: t('Lista. Filtros: status, external_reference, from, to, page, per_page.', 'Lista. Filtros: status, external_reference, from, to, page, per_page.', 'Lists. Filters: status, external_reference, from, to, page, per_page.') },
      { method: 'GET', path: '/api/charges/:txid', text: t('Fonte da verdade: status, paid_at, e2e_id e qr_code (o BR Code; a imagem é com o seu sistema).', 'Fuente de verdad: status, paid_at, e2e_id y qr_code (el BR Code; la imagen la genera tu sistema).', 'Source of truth: status, paid_at, e2e_id and qr_code (the BR Code; your system renders the image).') },
      { method: 'PATCH', path: '/api/charges/:txid/cancel', text: t('Cancela uma cobrança pendente.', 'Cancela un cobro pendiente.', 'Cancels a pending charge.') },
    ],
  },
  {
    id: 'recebidos',
    title: t('Pix recebidos', 'Pix recibidos', 'Received Pix'),
    lead: t(
      'O Pix é o dinheiro que de fato entrou na conta, identificado pelo `e2e_id` do SPI. Quase todo Pix paga uma cobrança, mas nem todo: quem paga direto na chave gera um Pix sem cobrança (`txid: null`). Por isso as duas coisas têm rotas próprias. Use estas para a reconciliação diária e para conferir um comprovante; para saber se um pedido foi pago, consulte a cobrança.',
      'El Pix es el dinero que de verdad entró en la cuenta, identificado por el `e2e_id` del SPI. Casi todo Pix paga un cobro, pero no todos: quien paga directo a la llave genera un Pix sin cobro (`txid: null`). Por eso cada cosa tiene sus rutas. Usa estas para la conciliación diaria y para verificar un comprobante; para saber si un pedido se pagó, consulta el cobro.',
      'A Pix is money that actually reached the account, identified by its SPI `e2e_id`. Almost every Pix pays a charge, but not all: paying straight to the key creates a Pix without a charge (`txid: null`). That is why each has its own routes. Use these for daily reconciliation and to check a receipt; to know whether an order was paid, look up the charge.',
    ),
    routes: [
      { method: 'GET', path: '/api/received', text: t('Pix recebidos no período (from, to; padrão últimas 24 h). Filtros: txid, with_charge (`false` traz só os sem cobrança).', 'Pix recibidos en el periodo (from, to; últimas 24 h por defecto). Filtros: txid, with_charge (`false` trae solo los sin cobro).', 'Pix received in the period (from, to; default last 24 h). Filters: txid, with_charge (`false` returns only those without a charge).') },
      { method: 'GET', path: '/api/received/:e2e_id', text: t('Um Pix pelo endToEndId, o mesmo do comprovante do pagador.', 'Un Pix por su endToEndId, el mismo del comprobante del pagador.', 'One Pix by its endToEndId, the same as on the payer’s receipt.') },
    ],
  },
  {
    id: 'conta',
    title: t('Conta', 'Cuenta', 'Account'),
    lead: t(
      'Serve para conferir a credencial: se a API key for válida, devolve o cliente dono dela, com a chave Pix e o webhook configurados na central.',
      'Sirve para verificar la credencial: si la API key es válida, devuelve el cliente dueño de ella, con la llave Pix y el webhook configurados en la central.',
      'Use it to check the credential: if the API key is valid, it returns the client that owns it, with the Pix key and webhook set up in the center.',
    ),
    routes: [
      { method: 'GET', path: '/api/me', text: t('O cliente dono da API key: id, name, pix_key, city, api_key_prefix e a configuração do webhook.', 'El cliente dueño de la API key: id, name, pix_key, city, api_key_prefix y la configuración del webhook.', 'The client that owns the API key: id, name, pix_key, city, api_key_prefix and the webhook settings.') },
    ],
  },
  {
    id: 'eventos',
    title: t('Eventos em tempo real', 'Eventos en tiempo real', 'Real-time events'),
    lead: t(
      'Um stream de Server-Sent Events com as mudanças do cliente dono da API key, para uma tela acompanhar ao vivo. Cada evento é publicado na mesma transação que mudou o estado e só chega depois do commit. O stream não substitui o [webhook](/docs/webhooks): o que chega com a conexão fechada se perde.',
      'Un stream de Server-Sent Events con los cambios del cliente dueño de la API key, para que una pantalla lo siga en vivo. Cada evento se publica en la misma transacción que cambió el estado y llega solo después del commit. El stream no sustituye al [webhook](/docs/webhooks): lo que llega con la conexión cerrada se pierde.',
      'A Server-Sent Events stream with the changes of the API key owner, so a screen can follow along live. Each event is published in the same transaction that changed the state and only arrives after the commit. The stream does not replace the [webhook](/docs/webhooks): whatever happens while the connection is closed is lost.',
    ),
    routes: [
      { method: 'GET', path: '/api/events', text: t('Abre o stream. O `EventSource` do navegador não envia headers: use `fetch` e leia o corpo como stream.', 'Abre el stream. El `EventSource` del navegador no envía headers: usa `fetch` y lee el cuerpo como stream.', 'Opens the stream. The browser’s `EventSource` sends no headers: use `fetch` and read the body as a stream.') },
    ],
    after: (locale, origin) => [
      {
        type: 'p',
        text: t(
          'Cada mensagem tem o nome do evento em `event:` e, em `data:`, um JSON com `id`, `event`, `created_at`, `merchant` (id e nome) e `data`. Se o objeto passar do limite do Postgres, `data` vem só com o `txid`: consulte `GET /api/charges/:txid`.',
          'Cada mensaje trae el nombre del evento en `event:` y, en `data:`, un JSON con `id`, `event`, `created_at`, `merchant` (id y nombre) y `data`. Si el objeto supera el límite de Postgres, `data` trae solo el `txid`: consulta `GET /api/charges/:txid`.',
          'Each message carries the event name in `event:` and, in `data:`, a JSON with `id`, `event`, `created_at`, `merchant` (id and name) and `data`. If the object exceeds the Postgres limit, `data` carries only the `txid`: call `GET /api/charges/:txid`.',
        )[locale],
      },
      {
        type: 'events',
        head: t('Evento|Quando chega', 'Evento|Cuándo llega', 'Event|When it arrives')[locale].split('|') as [string, string],
        exampleLabel: t('Exemplo', 'Ejemplo', 'Example')[locale],
        rows: EVENTS.map(([name, text]) => ({ name, description: text[locale], example: streamEventSamples[name] })),
      },
      { type: 'code', lang: 'bash', code: streamSample(origin) },
    ],
  },
];

const CODES: [string, string, Text][] = [
  ['ok', '200', t('Consulta respondida.', 'Consulta respondida.', 'Lookup answered.')],
  ['charge_created', '201', t('Cobrança criada.', 'Cobro creado.', 'Charge created.')],
  ['charge_replayed', '200', t('Mesma Idempotency-Key: devolve a cobrança original.', 'Misma Idempotency-Key: devuelve el cobro original.', 'Same Idempotency-Key: returns the original charge.')],
  ['charge_cancelled', '200', t('Cobrança cancelada.', 'Cobro cancelado.', 'Charge cancelled.')],
  ['invalid_payload', '400', t('Corpo que não é JSON válido.', 'Cuerpo que no es JSON válido.', 'Body is not valid JSON.')],
  ['unauthorized', '401', t('API key ausente ou inválida.', 'API key ausente o inválida.', 'Missing or invalid API key.')],
  ['not_found', '404', t('Registro não encontrado (ou de outro cliente).', 'Registro no encontrado (o de otro cliente).', 'Record not found (or owned by another client).')],
  ['route_not_found', '404', t('Rota inexistente.', 'Ruta inexistente.', 'No such route.')],
  ['txid_taken', '409', t('Já existe cobrança com este txid.', 'Ya existe un cobro con este txid.', 'A charge with this txid already exists.')],
  ['charge_not_pending', '409', t('Cancelar uma cobrança que não está pendente.', 'Cancelar un cobro que no está pendiente.', 'Cancelling a charge that is not pending.')],
  ['idempotency_key_mismatch', '422', t('Mesma Idempotency-Key com outro corpo: a chave foi reaproveitada por engano.', 'Misma Idempotency-Key con otro cuerpo: la clave se reutilizó por error.', 'Same Idempotency-Key with a different body: the key was reused by mistake.')],
  ['validation_error', '422', t('Campos inválidos em data.errors: [{ path, code }].', 'Campos inválidos en data.errors: [{ path, code }].', 'Invalid fields in data.errors: [{ path, code }].')],
  ['server_error', '500', t('Erro inesperado. Tente de novo.', 'Error inesperado. Inténtalo de nuevo.', 'Unexpected error. Try again.')],
  ['gateway_unavailable', '503', t('PSP temporariamente fora do ar. Tente de novo mais tarde.', 'PSP temporalmente caído. Inténtalo más tarde.', 'PSP temporarily unavailable. Try again later.')],
];

const COPY = {
  'pt-br': {
    title: 'Referência da API',
    lead: 'As rotas que os sistemas dos clientes chamam. Clientes, chaves, webhook e a fila ao vivo são geridos pela central, que não faz parte da integração.',
    conventions: 'Convenções',
    conventionsItems: [
      'Autenticação: `Authorization: Bearer <api_key>`, a chave gerada em [Clientes](/clientes).',
      'Respostas em `{ success, code, data }`, sem mensagens de texto. Decida pelo HTTP status e pelo `code`.',
      'Chaves JSON em `snake_case`, valores em centavos inteiros, datas em ISO 8601.',
      'Listas paginadas com `?page=1&per_page=15` (máximo 100).',
    ],
    list: 'Lista paginada',
    codes: 'Códigos',
    codesLead: 'Todo envelope traz um `code`. Os de erro vêm com `success: false`.',
    codesHead: ['code', 'HTTP', 'Quando'],
    errors: 'Exemplos de erro',
    head: ['Método', 'Rota', 'Para quê'] as [string, string, string],
    body: { body: 'Corpo (JSON)', required: 'obrigatório', more: 'Ver mais sobre o corpo', less: 'Ver menos', head: ['Campo', 'Tipo', 'Descrição'] as [string, string, string] },
  },
  'es-mx': {
    title: 'Referencia de la API',
    lead: 'Las rutas que llaman los sistemas de los clientes. Clientes, claves, webhook y la fila en vivo se gestionan en la central, que no forma parte de la integración.',
    conventions: 'Convenciones',
    conventionsItems: [
      'Autenticación: `Authorization: Bearer <api_key>`, la clave generada en [Clientes](/clientes).',
      'Respuestas en `{ success, code, data }`, sin mensajes de texto. Decide por el estado HTTP y el `code`.',
      'Claves JSON en `snake_case`, montos en centavos enteros, fechas en ISO 8601.',
      'Listas paginadas con `?page=1&per_page=15` (máximo 100).',
    ],
    list: 'Lista paginada',
    codes: 'Códigos',
    codesLead: 'Todo sobre trae un `code`. Los de error vienen con `success: false`.',
    codesHead: ['code', 'HTTP', 'Cuándo'],
    errors: 'Ejemplos de error',
    head: ['Método', 'Ruta', 'Para qué'] as [string, string, string],
    body: { body: 'Cuerpo (JSON)', required: 'obligatorio', more: 'Ver más sobre el cuerpo', less: 'Ver menos', head: ['Campo', 'Tipo', 'Descripción'] as [string, string, string] },
  },
  'en-us': {
    title: 'API reference',
    lead: 'The routes client systems call. Clients, keys, the webhook and the live queue are managed in the center, which is not part of the integration.',
    conventions: 'Conventions',
    conventionsItems: [
      'Authentication: `Authorization: Bearer <api_key>`, the key generated in [Clients](/clientes).',
      'Responses are `{ success, code, data }`, with no text messages. Decide on the HTTP status and the `code`.',
      'JSON keys in `snake_case`, amounts in integer cents, dates in ISO 8601.',
      'Paginated lists with `?page=1&per_page=15` (max 100).',
    ],
    list: 'Paginated list',
    codes: 'Codes',
    codesLead: 'Every envelope carries a `code`. Error codes come with `success: false`.',
    codesHead: ['code', 'HTTP', 'When'],
    errors: 'Error examples',
    head: ['Method', 'Route', 'What for'] as [string, string, string],
    body: { body: 'Body (JSON)', required: 'required', more: 'See more about the body', less: 'See less', head: ['Field', 'Type', 'Description'] as [string, string, string] },
  },
};

export const apiDocs: DocsPageDefinition = ({ origin }) => {
  const build = (locale: SupportedLocale) => {
    const copy = COPY[locale];
    const sections: DocsSectionContent[] = [
      {
        id: 'convencoes',
        title: copy.conventions,
        blocks: [
          { type: 'ul', items: copy.conventionsItems },
          { type: 'code', lang: 'json', title: copy.list, code: listEnvelopeSample },
        ],
      },
      ...GROUPS.map((group): DocsSectionContent => ({
        id: group.id,
        title: group.title[locale],
        blocks: [
          ...(group.lead ? [{ type: 'p' as const, text: group.lead[locale] }] : []),
          {
            type: 'endpoints',
            head: copy.head,
            bodyLabels: copy.body,
            rows: group.routes.map(route => ({
              method: route.method,
              path: route.path,
              description: route.text[locale],
              body: route.body && {
                example: route.body.example,
                fields: route.body.fields.map(field => ({ name: field.name, type: field.type, required: field.required, text: field.text[locale] })),
              },
            })),
          },
          ...(group.after?.(locale, origin) ?? []),
        ],
      })),
      {
        id: 'codigos',
        title: copy.codes,
        blocks: [
          { type: 'p', text: copy.codesLead },
          { type: 'table', head: copy.codesHead, code: [0], numeric: [1], rows: CODES.map(([code, status, text]) => [code, status, text[locale]]) },
          { type: 'code', lang: 'http', title: copy.errors, code: errorResponseSample },
        ],
      },
    ];

    return { title: copy.title, lead: copy.lead, sections };
  };

  return { 'pt-br': build('pt-br'), 'es-mx': build('es-mx'), 'en-us': build('en-us') };
};
