import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { apiKeyPrefix, canonicalJson, generateApiKey, hmacSha256, safeEqual } from '../../../server/utils/crypto';

describe('crypto', () => {
  it('signs like a merchant would verify (hex HMAC-SHA256 of the raw body)', () => {
    const body = JSON.stringify({ id: '1', event: 'charge.paid' });
    const expected = createHmac('sha256', 'secret').update(body).digest('hex');

    expect(hmacSha256('secret', body)).toBe(expected);
  });

  it('compares strings in constant time without throwing on different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('generates api keys with a stable prefix', () => {
    const key = generateApiKey();

    expect(key).toMatch(/^mpg_test_[a-zA-Z0-9]{32}$/);
    expect(apiKeyPrefix(key)).toBe(`${key.slice(0, 13)}…`);
  });
});

describe('crypto (more)', () => {
  it('sha256 is the hex digest', async () => {
    const { sha256 } = await import('../../../server/utils/crypto');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('randomAlphanumeric respects length and alphabet', async () => {
    const { randomAlphanumeric } = await import('../../../server/utils/crypto');
    expect(randomAlphanumeric(64)).toMatch(/^[A-Za-z0-9]{64}$/);
    expect(randomAlphanumeric(20, '01')).toMatch(/^[01]{20}$/);
    expect(randomAlphanumeric(0)).toBe('');
    expect(new Set(Array.from({ length: 20 }, () => randomAlphanumeric(16))).size).toBe(20);
  });

  it('generates webhook secrets with the whsec_ prefix', async () => {
    const { generateWebhookSecret } = await import('../../../server/utils/crypto');
    expect(generateWebhookSecret()).toMatch(/^whsec_[A-Za-z0-9]{32}$/);
  });

  it('safeEqual rejects same-length different strings', () => {
    expect(safeEqual('abcd', 'abce')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('canonicalJson', () => {
  it('is the same text whatever the key order, at any depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('drops undefined fields, like JSON.stringify does', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson('x')).toBe('"x"');
  });
});
