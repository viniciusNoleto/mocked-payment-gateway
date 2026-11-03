import { describe, expect, it } from 'vitest';
import { buildBrCode, crc16, parseBrCode } from '../../../server/utils/pix/brcode';

describe('brcode', () => {
  it('crc16 matches the CCITT-FALSE check value', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('crc16 matches the example from the BCB BR Code manual', () => {
    const payload = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
    expect(crc16(payload)).toBe('1D3D');
  });

  it('builds a dynamic BR Code that round-trips through the parser', () => {
    const code = buildBrCode({
      locationUrl: 'https://gateway.test/api/qr/2f1c6d1e-4b2a-4c3d-9e8f-0a1b2c3d4e5f',
      merchantName: 'Padaria São João & Filhos Ltda',
      merchantCity: 'São Paulo',
      amount: 12345,
    });

    const parsed = parseBrCode(code);

    expect(parsed.fields['01']).toBe('12');
    expect(parsed.fields['53']).toBe('986');
    expect(parsed.fields['54']).toBe('123.45');
    expect(parsed.fields['59']).toBe('PADARIA SAO JOAO FILHOS L');
    expect(parsed.fields['60']).toBe('SAO PAULO');
    expect(parsed.locationUrl).toBe('gateway.test/api/qr/2f1c6d1e-4b2a-4c3d-9e8f-0a1b2c3d4e5f');
    expect(parsed.amount).toBe(12345);
  });

  it('rejects a code with a tampered CRC', () => {
    const code = buildBrCode({ locationUrl: 'gateway.test/api/qr/x', merchantName: 'A', merchantCity: 'B', amount: 100 });
    const tampered = code.slice(0, -4) + (code.endsWith('0000') ? '1111' : '0000');

    expect(() => parseBrCode(tampered)).toThrow('Invalid CRC');
  });

  it('rejects a code with a tampered amount', () => {
    const code = buildBrCode({ locationUrl: 'gateway.test/api/qr/x', merchantName: 'A', merchantCity: 'B', amount: 100 });

    expect(() => parseBrCode(code.replace('54041.00', '54049.00'))).toThrow('Invalid CRC');
  });
});

describe('brcode (more)', () => {
  it('reads the BCB manual example (static, without amount)', () => {
    const parsed = parseBrCode('00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D');

    expect(parsed.amount).toBeNull();
    expect(parsed.locationUrl).toBeNull();
    expect(parsed.fields['59']).toBe('Fulano de Tal');
  });

  it('strips the scheme from the location and writes the amount with two decimals', () => {
    const code = buildBrCode({ locationUrl: 'http://localhost:3000/api/qr/x', merchantName: 'Loja', merchantCity: 'Rio', amount: 5 });
    const parsed = parseBrCode(code);

    expect(parsed.locationUrl).toBe('localhost:3000/api/qr/x');
    expect(parsed.fields['54']).toBe('0.05');
    expect(parsed.fields['62']).toBe('0503***');
  });

  it('falls back to NA when the name has no allowed character', () => {
    const code = buildBrCode({ locationUrl: 'g.test/x', merchantName: '!!!', merchantCity: '   ', amount: 100 });

    expect(parseBrCode(code).fields['59']).toBe('NA');
    expect(parseBrCode(code).fields['60']).toBe('NA');
  });

  it('accepts surrounding whitespace and a lowercase CRC', () => {
    const code = buildBrCode({ locationUrl: 'g.test/x', merchantName: 'A', merchantCity: 'B', amount: 100 });

    expect(parseBrCode(`  ${code.slice(0, -4)}${code.slice(-4).toLowerCase()}\n`).amount).toBe(100);
  });

  it('rejects strings without the CRC field', () => {
    expect(() => parseBrCode('000201')).toThrow('Missing CRC');
    expect(() => parseBrCode('0002016304ABCD'.replace('6304', '6305'))).toThrow('Missing CRC');
  });

  it('rejects a malformed TLV with a valid CRC', () => {
    const payload = '0002010xab';
    const code = `${payload}6304${crc16(`${payload}6304`)}`;

    expect(() => parseBrCode(code)).toThrow('Malformed BR Code');
  });
});
