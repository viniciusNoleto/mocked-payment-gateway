import {
  centsToInput,
  formatAgo,
  formatClock,
  formatCountdown,
  formatDate,
  formatDateTime,
  formatMoney,
  parseMoneyInput,
  setFormatLocale,
} from '~/composables/useFormat';

const nbsp = (value: string) => value.replace(/\u00a0|\u202f/g, ' ');

describe('format', () => {
  afterEach(() => setFormatLocale('pt-BR'));

  it('parseMoneyInput accepts Brazilian and dotted decimals', () => {
    expect(parseMoneyInput('49,90')).toBe(4990);
    expect(parseMoneyInput('49.90')).toBe(4990);
    expect(parseMoneyInput('R$ 1.234,56')).toBe(123456);
    expect(parseMoneyInput('10')).toBe(1000);
    expect(parseMoneyInput('0,5')).toBe(50);
    expect(parseMoneyInput(' 1.000.000 ')).toBe(100_000_000);
  });

  it('parseMoneyInput rejects zero and garbage', () => {
    expect(parseMoneyInput('0')).toBeNull();
    expect(parseMoneyInput('0,00')).toBeNull();
    expect(parseMoneyInput('abc')).toBeNull();
    expect(parseMoneyInput('1,234')).toBeNull();
    expect(parseMoneyInput('')).toBeNull();
    expect(parseMoneyInput('-5')).toBeNull();
  });

  it('centsToInput round-trips', () => {
    expect(centsToInput(4990)).toBe('49,90');
    expect(centsToInput(5)).toBe('0,05');
    expect(parseMoneyInput(centsToInput(123456))).toBe(123456);
  });

  it('formatCountdown pads and clamps', () => {
    expect(formatCountdown(252)).toBe('04:12');
    expect(formatCountdown(3852)).toBe('1:04:12');
    expect(formatCountdown(59.9)).toBe('00:59');
    expect(formatCountdown(-5)).toBe('00:00');
  });

  it('formatMoney writes reais in the current locale', () => {
    expect(nbsp(formatMoney(4990))).toBe('R$ 49,90');
    setFormatLocale('en-US');
    expect(formatMoney(123456)).toBe('R$1,234.56');
  });

  it('formats clock, date-time and date in the current locale', () => {
    const iso = '2026-10-31T15:04:05Z';
    const local = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');

    expect(formatClock(iso)).toBe(`${pad(local.getHours())}:${pad(local.getMinutes())}:${pad(local.getSeconds())}`);
    expect(formatDateTime(iso)).toContain(`${pad(local.getDate())}/10/2026`);
    expect(formatDate(iso)).toMatch(/2026/);
    setFormatLocale('en-US');
    expect(formatDateTime(iso)).toContain('10/31/2026');
  });

  it('formatAgo picks the unit and follows the locale', () => {
    const now = Date.parse('2026-10-31T12:00:00Z');
    const ago = (seconds: number) => formatAgo(new Date(now - seconds * 1000).toISOString(), now);

    expect(ago(2)).toBe('agora');
    expect(ago(12)).toBe('há 12 seg.');
    expect(ago(4 * 60)).toBe('há 4 min.');
    expect(ago(3 * 3600)).toBe('há 3 h');
    expect(ago(2 * 86_400)).toBe('anteontem');
    expect(formatAgo(new Date(now + 10_000).toISOString(), now)).toBe('agora');
    setFormatLocale('en-US');
    expect(ago(12)).toBe('12 sec. ago');
  });
});
