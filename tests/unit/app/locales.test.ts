import { ptBr } from '~/locales/pt-br';
import { esMx } from '~/locales/es-mx';
import { enUs } from '~/locales/en-us';
import { EChargeStatus } from '#shared/resources/charge/enums/ChargeStatus';
import { ERealtimeEvent } from '#shared/resources/realtime/enums/RealtimeEvent';
import { EWebhookAuthMode } from '#shared/resources/webhook/enums/WebhookAuthMode';
import { EWebhookPayloadMode } from '#shared/resources/webhook/enums/WebhookPayloadMode';
import { EChargeConfirmationSource } from '#shared/resources/charge/enums/ChargeConfirmationSource';

type Shape = string | number | { fn: number } | { [key: string]: Shape };

/** A forma do dicionário: as chaves, e a aridade de cada função. */
function shape(value: unknown): Shape {
  if (typeof value === 'function') return { fn: value.length };
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]));
  return typeof value === 'string' ? 'string' : 'number';
}

function leaves(value: unknown, path = ''): [string, unknown][] {
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => leaves(inner, path ? `${path}.${key}` : key));
  return [[path, value]];
}

describe.each([
  ['es-mx', esMx],
  ['en-us', enUs],
])('locale %s', (_name, dictionary) => {
  it('has exactly the keys (and function arities) of pt-br', () => {
    expect(shape(dictionary)).toEqual(shape(ptBr));
  });

  it('has no empty text', () => {
    for (const [path, value] of leaves(dictionary)) {
      if (typeof value === 'string') expect(value.trim(), path).not.toBe('');
    }
  });

  it('actually translates most texts', () => {
    const base = Object.fromEntries(leaves(ptBr));
    const own = leaves(dictionary).filter(([path, value]) => typeof value === 'string' && value !== base[path]);
    expect(own.length / leaves(dictionary).length).toBeGreaterThan(0.6);
  });
});

describe('locale coverage of the enums', () => {
  it.each([['pt-br', ptBr], ['es-mx', esMx], ['en-us', enUs]])('%s labels every status, event and mode', (_name, m) => {
    for (const status of Object.values(EChargeStatus)) {
      expect(m.status[status]).toBeTruthy();
      expect(m.tabs[status]).toBeTruthy();
      expect(m.charges.sections[status]).toBeTruthy();
      expect(m.charges.empty[status]).toBeTruthy();
    }
    for (const event of Object.values(ERealtimeEvent)) expect(m.activity.events[event]).toBeTruthy();
    for (const mode of Object.values(EWebhookAuthMode)) expect(m.clients.authModes[mode]).toBeTruthy();
    for (const mode of Object.values(EWebhookPayloadMode)) expect(m.clients.payloadModes[mode]).toBeTruthy();
    for (const source of Object.values(EChargeConfirmationSource)) expect(m.detail.sources[source]).toBeTruthy();
  });

  it('pluralizes and interpolates', () => {
    expect(ptBr.charges.count(1)).toBe('1 cobrança');
    expect(ptBr.charges.count(2)).toBe('2 cobranças');
    expect(enUs.charges.count(1)).not.toBe(enUs.charges.count(2).replace('2', '1'));
    expect(ptBr.clients.pending(0)).toBe('nada aguardando');
    expect(ptBr.scenarios.active(0)).toBe('Nenhum cenário ativo');
    expect(ptBr.scenarios.active(3)).toBe('3 cenários ativos');
    expect(ptBr.validation('amount, name')).toBe('Confira os campos: amount, name.');
    expect(ptBr.clients.subtitle(0)).not.toBe(ptBr.clients.subtitle(2));
  });

  it('declares a valid Intl locale for each dictionary', () => {
    for (const m of [ptBr, esMx, enUs]) expect(() => new Intl.NumberFormat(m.intl)).not.toThrow();
    expect([ptBr.intl, esMx.intl, enUs.intl]).toEqual(['pt-BR', 'es-MX', 'en-US']);
  });
});
