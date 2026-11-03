import {
  serializeCentralCharge,
  serializeCentralChargeDetail,
  serializeCentralMerchant,
  serializeCharge,
  serializeMerchant,
  serializePix,
  serializePlaygroundCharge,
  serializePlaygroundWebhook,
  type ChargeRow,
  type MerchantRow,
  type PixRow,
  type PlaygroundWebhookRow,
} from '../../../server/domain/serializers';
import { DEFAULT_SIMULATION_SETTINGS } from '../../../server/db/schema';

const at = (iso: string) => new Date(iso);

const chargeRow: ChargeRow = {
  id: 'c1',
  merchant_id: 'm1',
  txid: 'tx1',
  location_id: 'loc1',
  amount: 4990,
  status: 'paid',
  description: 'Pedido',
  external_reference: 'ref',
  payer_name: 'Ana',
  payer_document: '52998224725',
  metadata: { a: 1 },
  qr_code: '000201',
  expires_in: 1800,
  expires_at: at('2026-10-31T12:30:00Z'),
  auto_pay_at: null,
  paid_at: at('2026-10-31T12:05:00Z'),
  e2e_id: 'E1',
  confirmed_by: 'simulation',
  cancelled_at: null,
  expired_at: null,
  idempotency_key: 'secret-key',
  webhook_url: 'http://own/hook',
  created_at: at('2026-10-31T12:00:00Z'),
  updated_at: at('2026-10-31T12:05:00Z'),
};

const merchantRow: MerchantRow = {
  id: 'm1',
  name: 'Loja',
  pix_key: 'chave',
  city: 'SAO PAULO',
  api_key_hash: 'hash',
  api_key_prefix: 'mpg_test_abcd…',
  webhook_url: null,
  webhook_secret: 'whsec_x',
  webhook_auth_mode: 'hmac',
  webhook_payload_mode: 'full',
  simulation_settings: { ...DEFAULT_SIMULATION_SETTINGS, outage: true },
  created_at: at('2026-10-01T00:00:00Z'),
  updated_at: at('2026-10-02T00:00:00Z'),
};

const pixRow: PixRow = {
  id: 'p1',
  merchant_id: 'm1',
  charge_id: 'c1',
  e2e_id: 'E1',
  txid: 'tx1',
  amount: 4990,
  info_payer: null,
  payer_name: 'Ana',
  payer_document: '52998224725',
  payer_ispb: '18236120',
  payer_bank_name: 'Nu Pagamentos S.A.',
  paid_at: at('2026-10-31T12:05:00Z'),
  created_at: at('2026-10-31T12:05:01Z'),
};

const webhookRow: PlaygroundWebhookRow = {
  id: 'w1',
  charge_id: 'c1',
  webhook_id: 'evt',
  delivery_id: 'd1',
  event: 'charge.paid',
  attempt: 1,
  duplicate: false,
  payload: { id: 'evt' },
  received_at: at('2026-10-31T12:05:02Z'),
};

describe('serializers', () => {
  it('serializeCharge exposes the public shape, with ISO dates and no internals', () => {
    const charge = serializeCharge(chargeRow);

    expect(charge).toEqual({
      id: 'c1',
      txid: 'tx1',
      location_id: 'loc1',
      amount: 4990,
      status: 'paid',
      description: 'Pedido',
      external_reference: 'ref',
      payer: { name: 'Ana', document: '52998224725' },
      metadata: { a: 1 },
      qr_code: '000201',
      expires_in: 1800,
      expires_at: '2026-10-31T12:30:00.000Z',
      auto_pay_at: null,
      paid_at: '2026-10-31T12:05:00.000Z',
      e2e_id: 'E1',
      confirmed_by: 'simulation',
      cancelled_at: null,
      expired_at: null,
      created_at: '2026-10-31T12:00:00.000Z',
      updated_at: '2026-10-31T12:05:00.000Z',
    });
    expect(charge).not.toHaveProperty('idempotency_key');
    expect(charge).not.toHaveProperty('webhook_url');
    expect(charge).not.toHaveProperty('merchant_id');
    expect(serializeCharge({ ...chargeRow, metadata: null }).metadata).toBeNull();
  });

  it('serializeCentralCharge adds only the owner id and name', () => {
    expect(serializeCentralCharge(chargeRow, merchantRow).merchant).toEqual({ id: 'm1', name: 'Loja' });
  });

  it('serializeCentralChargeDetail adds the paying Pix, or null', () => {
    expect(serializeCentralChargeDetail(chargeRow, merchantRow, pixRow)).toMatchObject({ txid: 'tx1', merchant: { id: 'm1' }, pix: { e2e_id: 'E1', payer: { name: 'Ana', bank_name: 'Nu Pagamentos S.A.' } } });
    expect(serializeCentralChargeDetail(chargeRow, merchantRow, null).pix).toBeNull();
  });

  it('serializePix nests the payer', () => {
    expect(serializePix(pixRow)).toEqual({
      id: 'p1',
      e2e_id: 'E1',
      txid: 'tx1',
      charge_id: 'c1',
      amount: 4990,
      info_payer: null,
      payer: { name: 'Ana', document: '52998224725', ispb: '18236120', bank_name: 'Nu Pagamentos S.A.' },
      paid_at: '2026-10-31T12:05:00.000Z',
      created_at: '2026-10-31T12:05:01.000Z',
    });
  });

  it('serializeMerchant never leaks credentials nor simulation settings', () => {
    const merchant = serializeMerchant(merchantRow);

    expect(merchant).toEqual({
      id: 'm1',
      name: 'Loja',
      pix_key: 'chave',
      city: 'SAO PAULO',
      api_key_prefix: 'mpg_test_abcd…',
      webhook_url: null,
      webhook_auth_mode: 'hmac',
      webhook_payload_mode: 'full',
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-02T00:00:00.000Z',
    });
  });

  it('serializeCentralMerchant adds the secret, the scenarios and the counts', () => {
    expect(serializeCentralMerchant(merchantRow, { pending: 2, total: 5 })).toMatchObject({
      webhook_secret: 'whsec_x',
      simulation_settings: { outage: true },
      pending_charges: 2,
      charges_total: 5,
    });
    expect(serializeCentralMerchant(merchantRow)).toMatchObject({ pending_charges: 0, charges_total: 0 });
    expect(serializeCentralMerchant(merchantRow)).not.toHaveProperty('api_key_hash');
  });

  it('serializes playground webhooks and charges', () => {
    expect(serializePlaygroundWebhook(webhookRow)).toEqual({
      id: 'w1',
      webhook_id: 'evt',
      delivery_id: 'd1',
      event: 'charge.paid',
      attempt: 1,
      duplicate: false,
      payload: { id: 'evt' },
      received_at: '2026-10-31T12:05:02.000Z',
    });

    const playground = serializePlaygroundCharge(chargeRow, merchantRow, pixRow, [webhookRow]);
    expect(playground.charge.merchant).toEqual({ id: 'm1', name: 'Loja' });
    expect(playground.charge.pix?.e2e_id).toBe('E1');
    expect(serializePlaygroundCharge(chargeRow, merchantRow, null, []).charge.pix).toBeNull();
    expect(playground.webhook_url).toBe('http://own/hook');
    expect(playground.webhooks).toHaveLength(1);
  });
});
