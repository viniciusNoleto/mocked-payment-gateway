import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { charges, merchants, DEFAULT_SIMULATION_SETTINGS } from '../../../../server/db/schema';
import {
  chargeCountsByMerchant,
  createMerchant,
  deleteMerchant,
  findMerchant,
  listMerchants,
  rotateMerchantApiKey,
  rotateWebhookSecret,
  updateMerchant,
  updateSimulationSettings,
} from '../../../../server/domain/merchants';
import { cancelCharge } from '../../../../server/domain/charges';
import { sha256 } from '../../../../server/utils/crypto';
import { ApiError } from '../../../../server/utils/api';
import { makeCharge, makeMerchant } from './fixtures';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('merchants domain', () => {
  describe('createMerchant', () => {
    it('stores only the api key hash and prefix, with sensible defaults', async () => {
      const { merchant, apiKey, webhookSecret } = await createMerchant({ name: 'Loja' });

      expect(apiKey).toMatch(/^mpg_test_[A-Za-z0-9]{32}$/);
      expect(webhookSecret).toMatch(/^whsec_[A-Za-z0-9]{32}$/);
      expect(merchant.api_key_hash).toBe(sha256(apiKey));
      expect(merchant.api_key_prefix).toBe(`${apiKey.slice(0, 13)}…`);
      expect(merchant.webhook_secret).toBe(webhookSecret);
      expect(merchant.city).toBe('SAO PAULO');
      expect(merchant.pix_key).toMatch(/^[0-9a-f-]{36}$/);
      expect(merchant.webhook_url).toBeNull();
      expect(merchant.webhook_auth_mode).toBe('hmac');
      expect(merchant.webhook_payload_mode).toBe('full');
      expect(merchant.simulation_settings).toEqual(DEFAULT_SIMULATION_SETTINGS);
    });

    it('accepts fixed credentials and every optional field', async () => {
      const { merchant, apiKey, webhookSecret } = await createMerchant({
        name: 'Loja Fixa',
        pix_key: 'loja@example.com',
        city: 'RECIFE',
        webhook_url: 'http://localhost/hook',
        webhook_auth_mode: 'token' as never,
        webhook_payload_mode: 'minimal' as never,
        api_key: 'mpg_test_fixed',
        webhook_secret: 'whsec_fixed',
      });

      expect(apiKey).toBe('mpg_test_fixed');
      expect(webhookSecret).toBe('whsec_fixed');
      expect(merchant).toMatchObject({ pix_key: 'loja@example.com', city: 'RECIFE', webhook_url: 'http://localhost/hook', webhook_auth_mode: 'token', webhook_payload_mode: 'minimal' });
    });

    it('refuses an api key that is already in use', async () => {
      await createMerchant({ name: 'A', api_key: 'mpg_test_same' });

      await expect(createMerchant({ name: 'B', api_key: 'mpg_test_same' })).rejects.toMatchObject({ status: 409, code: 'api_key_taken' });
    });

    it('turns a race on the same api key into one merchant and a 409, not a 500', async () => {
      const results = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => createMerchant({ name: `R${i}`, api_key: 'mpg_test_race' })));

      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      for (const result of results.filter(result => result.status === 'rejected')) {
        expect((result as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'api_key_taken' });
      }
    });
  });

  it('findMerchant returns the row or a 404 ApiError', async () => {
    const { merchant } = await makeMerchant();

    expect((await findMerchant(merchant.id)).id).toBe(merchant.id);
    await expect(findMerchant(MISSING_ID)).rejects.toBeInstanceOf(ApiError);
    await expect(findMerchant(MISSING_ID)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('listMerchants paginates the newest first', async () => {
    for (const name of ['Primeira', 'Segunda', 'Terceira']) {
      await makeMerchant({ name });
      await new Promise(resolve => setTimeout(resolve, 5));
    }

    const first = await listMerchants(1, 2);
    const second = await listMerchants(2, 2);

    expect(first.total).toBe(3);
    expect(first.items.map(item => item.name)).toEqual(['Terceira', 'Segunda']);
    expect(second.items.map(item => item.name)).toEqual(['Primeira']);
  });

  it('updateMerchant changes only the given fields and bumps updated_at', async () => {
    const { merchant } = await makeMerchant({ name: 'Antes', city: 'RIO' });

    const updated = await updateMerchant(merchant.id, { name: 'Depois', webhook_url: 'https://loja.test/hook' });

    expect(updated).toMatchObject({ name: 'Depois', city: 'RIO', webhook_url: 'https://loja.test/hook' });
    expect(updated.updated_at.getTime()).toBeGreaterThanOrEqual(merchant.updated_at.getTime());
    await expect(updateMerchant(MISSING_ID, { name: 'x' })).rejects.toMatchObject({ status: 404 });
  });

  it('deleteMerchant removes the merchant and cascades to its charges', async () => {
    const { merchant } = await makeMerchant();
    await makeCharge(merchant);

    await deleteMerchant(merchant.id);

    expect(await db.select().from(merchants).where(eq(merchants.id, merchant.id))).toHaveLength(0);
    expect(await db.select().from(charges).where(eq(charges.merchant_id, merchant.id))).toHaveLength(0);
    await expect(deleteMerchant(merchant.id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('rotateMerchantApiKey replaces the hash: the old key stops matching', async () => {
    const { merchant, apiKey } = await makeMerchant();

    const rotated = await rotateMerchantApiKey(merchant.id);

    expect(rotated.apiKey).not.toBe(apiKey);
    expect(rotated.merchant.api_key_hash).toBe(sha256(rotated.apiKey));
    expect(rotated.merchant.api_key_prefix).toBe(`${rotated.apiKey.slice(0, 13)}…`);
    expect(await db.select().from(merchants).where(eq(merchants.api_key_hash, sha256(apiKey)))).toHaveLength(0);
    await expect(rotateMerchantApiKey(MISSING_ID)).rejects.toMatchObject({ status: 404 });
  });

  it('rotateWebhookSecret stores and returns a new secret', async () => {
    const { merchant, webhookSecret } = await makeMerchant();

    const secret = await rotateWebhookSecret(merchant.id);

    expect(secret).toMatch(/^whsec_/);
    expect(secret).not.toBe(webhookSecret);
    expect((await findMerchant(merchant.id)).webhook_secret).toBe(secret);
  });

  it('rotateWebhookSecret answers 404 for an unknown merchant', async () => {
    await expect(rotateWebhookSecret('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('updateSimulationSettings merges partial settings in the database', async () => {
    const { merchant } = await makeMerchant();

    await updateSimulationSettings(merchant.id, { outage: true, latency_ms: 200 });
    const updated = await updateSimulationSettings(merchant.id, { webhook_duplicates: 2 });

    expect(updated.simulation_settings).toEqual({ ...DEFAULT_SIMULATION_SETTINGS, outage: true, latency_ms: 200, webhook_duplicates: 2 });
    await expect(updateSimulationSettings(MISSING_ID, { outage: true })).rejects.toMatchObject({ status: 404 });
  });

  it('chargeCountsByMerchant counts pending and total charges per merchant', async () => {
    const { merchant: a } = await makeMerchant({ name: 'A' });
    const { merchant: b } = await makeMerchant({ name: 'B' });
    const { merchant: empty } = await makeMerchant({ name: 'C' });

    await makeCharge(a);
    const cancelled = await makeCharge(a);
    await cancelCharge(a, cancelled.txid);
    await makeCharge(b);

    const counts = await chargeCountsByMerchant([a.id, b.id, empty.id]);

    expect(counts.get(a.id)).toEqual({ pending: 1, total: 2 });
    expect(counts.get(b.id)).toEqual({ pending: 1, total: 1 });
    expect(counts.has(empty.id)).toBe(false);
    expect((await chargeCountsByMerchant([])).size).toBe(0);
  });
});
