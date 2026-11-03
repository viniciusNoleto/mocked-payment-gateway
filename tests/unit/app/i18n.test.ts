import { computed, nextTick, ref, watch } from 'vue';
import { ptBr } from '~/locales/pt-br';
import { esMx } from '~/locales/es-mx';
import { enUs } from '~/locales/en-us';
import { formatMoney, setFormatLocale } from '~/composables/useFormat';

vi.stubGlobal('computed', computed);
vi.stubGlobal('watch', watch);
vi.stubGlobal('ref', ref);
vi.stubGlobal('setFormatLocale', setFormatLocale);

const { useI18n } = await import('~/composables/useI18n');
const { useApiErrorText } = await import('~/composables/useApiErrorText');
vi.stubGlobal('useI18n', useI18n);

describe('useI18n', () => {
  afterEach(() => {
    useI18n().locale.value = 'pt-br';
  });

  it('starts in pt-br (no browser) and lists the three languages', () => {
    const { locale, m, options } = useI18n();

    expect(locale.value).toBe('pt-br');
    expect(m.value).toBe(ptBr);
    expect(options).toEqual([
      { value: 'pt-br', label: ptBr.languageName },
      { value: 'es-mx', label: esMx.languageName },
      { value: 'en-us', label: enUs.languageName },
    ]);
  });

  it('switches the dictionary and the number formatting together, for every caller', async () => {
    const first = useI18n();
    const second = useI18n();

    first.locale.value = 'en-us';
    await nextTick();

    expect(second.m.value).toBe(enUs);
    expect(formatMoney(100)).toBe('R$1.00');

    first.locale.value = 'es-mx';
    await nextTick();
    expect(second.m.value.charges.title).toBe(esMx.charges.title);
  });
});

describe('useApiErrorText', () => {
  afterEach(() => {
    useI18n().locale.value = 'pt-br';
  });

  const envelope = { success: false, code: 'not_found', data: null, message: { 'pt-br': 'Registro não encontrado.', 'es-mx': 'Registro no encontrado.', 'en-us': 'Record not found.' } };

  it('returns the message in the current language', async () => {
    const text = useApiErrorText();

    expect(text(envelope)).toBe('Registro não encontrado.');
    useI18n().locale.value = 'en-us';
    await nextTick();
    expect(text(envelope)).toBe('Record not found.');
  });

  it('appends the invalid fields of a validation error', () => {
    const text = useApiErrorText();
    const failure = { ...envelope, code: 'validation_error', message: { ...envelope.message, 'pt-br': 'Dados inválidos.' }, data: { errors: [{ path: 'amount', code: 'too_small' }, { path: '', code: 'custom' }, { path: 'name', code: 'too_big' }] } };

    expect(text(failure)).toBe('Dados inválidos. Confira os campos: amount, name.');
  });

  it('falls back to a generic text for anything that is not an envelope', () => {
    const text = useApiErrorText();

    expect(text(new Error('boom'))).toBe(ptBr.common.unexpected);
    expect(text(null)).toBe(ptBr.common.unexpected);
  });
});
