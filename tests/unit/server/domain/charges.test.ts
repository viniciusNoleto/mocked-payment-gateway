import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { pixPayments } from '../../../../server/db/schema';
import {
  autoPayDueCharges,
  cancelCharge,
  centralChargeStats,
  createCharge,
  expireDueCharges,
  findChargeByTxid,
  findChargeWithMerchant,
  forceExpireCharge,
  listCentralCharges,
  listCharges,
  locationUrl,
} from '../../../../server/domain/charges';
import { confirmChargePayment } from '../../../../server/domain/payments';
import { parseBrCode } from '../../../../server/utils/pix/brcode';
import { TXID_REGEX } from '../../../../server/utils/pix/ids';
import { EChargeStatus } from '#shared/resources/charge/enums/ChargeStatus';
import { EChargeConfirmationSource } from '#shared/resources/charge/enums/ChargeConfirmationSource';
import { deliveriesOf, makeCharge, makeMerchant, reloadCharge, setChargeTimes } from './fixtures';

const past = (seconds = 5) => new Date(Date.now() - seconds * 1000);

describe('charges domain', () => {
  it('locationUrl uses the public base url without a trailing slash', () => {
    expect(locationUrl('abc')).toBe('http://gateway.test/api/qr/abc');
  });

  describe('createCharge', () => {
    it('creates a pending charge with a BR Code that points to its location', async () => {
      const { merchant } = await makeMerchant({ name: 'Padaria Pão Quente', city: 'CURITIBA' });
      const before = Date.now();

      const { charge, created } = await createCharge(merchant, {
        amount: 4990,
        expires_in: 600,
        description: 'Pedido 1',
        external_reference: 'order-1',
        payer: { name: 'Maria', document: '52998224725' },
        metadata: { order: 1 },
      }, null);

      expect(created).toBe(true);
      expect(charge).toMatchObject({
        merchant_id: merchant.id,
        amount: 4990,
        status: EChargeStatus.PENDING,
        description: 'Pedido 1',
        external_reference: 'order-1',
        payer_name: 'Maria',
        payer_document: '52998224725',
        metadata: { order: 1 },
        expires_in: 600,
        auto_pay_at: null,
        webhook_url: null,
        idempotency_key: null,
      });
      expect(charge.txid).toMatch(TXID_REGEX);
      expect(charge.expires_at.getTime() - charge.created_at.getTime()).toBeGreaterThanOrEqual(599_000);
      expect(charge.expires_at.getTime()).toBeGreaterThanOrEqual(before + 600_000);

      const brCode = parseBrCode(charge.qr_code);
      expect(brCode.amount).toBe(4990);
      expect(brCode.locationUrl).toBe(`gateway.test/api/qr/${charge.location_id}`);
      expect(brCode.fields['59']).toBe('PADARIA PAO QUENTE');
      expect(brCode.fields['60']).toBe('CURITIBA');
    });

    it('keeps a custom txid and refuses a duplicated one', async () => {
      const { merchant } = await makeMerchant();
      const txid = 'a'.repeat(30);

      const charge = await makeCharge(merchant, { txid });
      expect(charge.txid).toBe(txid);

      await expect(makeCharge(merchant, { txid })).rejects.toMatchObject({ status: 409, code: 'txid_taken' });
    });

    it('replays the original charge for the same Idempotency-Key, per merchant', async () => {
      const { merchant } = await makeMerchant({ name: 'A' });
      const { merchant: other } = await makeMerchant({ name: 'B' });

      const first = await createCharge(merchant, { amount: 100, expires_in: 60 }, 'key-1');
      // Mesmo corpo, com os campos em outra ordem: continua sendo a mesma requisição.
      const replay = await createCharge(merchant, { expires_in: 60, amount: 100 }, 'key-1');
      const otherMerchant = await createCharge(other, { amount: 100, expires_in: 60 }, 'key-1');

      expect(replay).toEqual({ charge: first.charge, created: false });
      expect(otherMerchant.created).toBe(true);
      expect(otherMerchant.charge.id).not.toBe(first.charge.id);
    });

    it('refuses the same Idempotency-Key with a different body (key reused by mistake)', async () => {
      const { merchant } = await makeMerchant();
      await createCharge(merchant, { amount: 100, expires_in: 60 }, 'key-1');

      await expect(createCharge(merchant, { amount: 999, expires_in: 60 }, 'key-1')).rejects.toMatchObject({ status: 422, code: 'idempotency_key_mismatch' });
      expect((await listCharges(merchant.id, { page: 1, perPage: 10 })).total).toBe(1);
    });

    it('resolves a race on the same Idempotency-Key to a single charge', async () => {
      const { merchant } = await makeMerchant();

      const results = await Promise.all(Array.from({ length: 5 }, () => createCharge(merchant, { amount: 100, expires_in: 60 }, 'race')));

      expect(new Set(results.map(result => result.charge.id)).size).toBe(1);
      expect(results.filter(result => result.created)).toHaveLength(1);
    });

    it('schedules auto-pay from the merchant scenario, unless the input overrides it', async () => {
      const { merchant } = await makeMerchant({}, { auto_pay_after_seconds: 30 });

      const fromScenario = await makeCharge(merchant);
      const overridden = await makeCharge(merchant, { auto_pay_after_seconds: 0 });

      expect(fromScenario.auto_pay_at!.getTime() - fromScenario.created_at.getTime()).toBeGreaterThanOrEqual(29_000);
      expect(Math.abs(overridden.auto_pay_at!.getTime() - overridden.created_at.getTime())).toBeLessThan(1000);
    });

    it('stores the charge-level webhook url (playground)', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant, { webhook_url: 'http://own/hook' });

      expect(charge.webhook_url).toBe('http://own/hook');
    });
  });

  describe('lookups', () => {
    it('findChargeByTxid is scoped to the merchant', async () => {
      const { merchant } = await makeMerchant({ name: 'A' });
      const { merchant: other } = await makeMerchant({ name: 'B' });
      const charge = await makeCharge(merchant);

      expect((await findChargeByTxid(merchant.id, charge.txid)).id).toBe(charge.id);
      await expect(findChargeByTxid(other.id, charge.txid)).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });

    it('findChargeWithMerchant returns the owner of any txid', async () => {
      const { merchant } = await makeMerchant({ name: 'Dona' });
      const charge = await makeCharge(merchant);

      const found = await findChargeWithMerchant(charge.txid);

      expect(found.charge.id).toBe(charge.id);
      expect(found.merchant.name).toBe('Dona');
      await expect(findChargeWithMerchant('nope')).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('listCharges (integration API)', () => {
    it('filters by status, external reference and period, newest first, paginated', async () => {
      const { merchant } = await makeMerchant({ name: 'A' });
      const { merchant: other } = await makeMerchant({ name: 'B' });

      const old = await makeCharge(merchant, { external_reference: 'ref-old' });
      await setChargeTimes(old.id, { created_at: new Date('2026-01-01T00:00:00Z') });
      const paid = await makeCharge(merchant, { external_reference: 'ref-paid' });
      await confirmChargePayment(paid.id, { source: EChargeConfirmationSource.SIMULATION });
      const pending = await makeCharge(merchant, { external_reference: 'ref-pending' });
      await makeCharge(other);

      const page = { page: 1, perPage: 15 };

      expect((await listCharges(merchant.id, page)).total).toBe(3);
      expect((await listCharges(merchant.id, page)).items.map(item => item.id)).toEqual([pending.id, paid.id, old.id]);
      expect((await listCharges(merchant.id, { ...page, status: EChargeStatus.PAID })).items.map(item => item.id)).toEqual([paid.id]);
      expect((await listCharges(merchant.id, { ...page, external_reference: 'ref-pending' })).items.map(item => item.id)).toEqual([pending.id]);
      expect((await listCharges(merchant.id, { ...page, from: new Date('2026-01-02T00:00:00Z') })).total).toBe(2);
      expect((await listCharges(merchant.id, { ...page, to: new Date('2026-01-02T00:00:00Z') })).items.map(item => item.id)).toEqual([old.id]);

      const second = await listCharges(merchant.id, { page: 2, perPage: 2 });
      expect(second.total).toBe(3);
      expect(second.items.map(item => item.id)).toEqual([old.id]);
    });
  });

  describe('central lists', () => {
    it('listCentralCharges spans every merchant and filters by status and merchant', async () => {
      const { merchant: a } = await makeMerchant({ name: 'A' });
      const { merchant: b } = await makeMerchant({ name: 'B' });
      const fromA = await makeCharge(a);
      const fromB = await makeCharge(b);
      await cancelCharge(b, fromB.txid);

      const all = await listCentralCharges({ page: 1, perPage: 10 });
      expect(all.total).toBe(2);
      expect(all.items.map(row => row.merchant.name)).toEqual(['B', 'A']);

      const onlyA = await listCentralCharges({ merchant_id: a.id, page: 1, perPage: 10 });
      expect(onlyA.items.map(row => row.charge.id)).toEqual([fromA.id]);

      const cancelled = await listCentralCharges({ status: EChargeStatus.CANCELLED, page: 1, perPage: 10 });
      expect(cancelled.items.map(row => row.charge.id)).toEqual([fromB.id]);
    });

    it('centralChargeStats counts every status and sums what is pending', async () => {
      const { merchant: a } = await makeMerchant({ name: 'A' });
      const { merchant: b } = await makeMerchant({ name: 'B' });
      await makeCharge(a, { amount: 1000 });
      await makeCharge(a, { amount: 250 });
      const paid = await makeCharge(a, { amount: 700 });
      await confirmChargePayment(paid.id, { source: EChargeConfirmationSource.SIMULATION });
      const expired = await makeCharge(b, { amount: 300 });
      await forceExpireCharge(b, expired.txid);

      expect(await centralChargeStats()).toEqual({ counts: { pending: 2, paid: 1, expired: 1, cancelled: 0 }, pending_amount: 1250 });
      expect(await centralChargeStats(b.id)).toEqual({ counts: { pending: 0, paid: 0, expired: 1, cancelled: 0 }, pending_amount: 0 });
    });
  });

  describe('terminal transitions', () => {
    it('cancelCharge cancels a pending charge and enqueues charge.cancelled', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const charge = await makeCharge(merchant);

      const cancelled = await cancelCharge(merchant, charge.txid);

      expect(cancelled.status).toBe(EChargeStatus.CANCELLED);
      expect(cancelled.cancelled_at).toBeInstanceOf(Date);
      expect(cancelled.expired_at).toBeNull();

      const [delivery] = await deliveriesOf(merchant.id);
      expect(delivery).toMatchObject({ event: 'charge.cancelled', txid: charge.txid, url: 'http://merchant/hook', status: 'pending' });
      expect((delivery!.payload as any).data.charge.status).toBe('cancelled');
    });

    it('cancelCharge refuses a charge that is no longer pending', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant);
      await cancelCharge(merchant, charge.txid);

      await expect(cancelCharge(merchant, charge.txid)).rejects.toMatchObject({ status: 409, code: 'charge_not_pending' });
      await expect(cancelCharge(merchant, 'missing')).rejects.toMatchObject({ status: 404 });
    });

    it('forceExpireCharge expires now and enqueues charge.expired', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const charge = await makeCharge(merchant);

      const expired = await forceExpireCharge(merchant, charge.txid);

      expect(expired.status).toBe(EChargeStatus.EXPIRED);
      expect(expired.expired_at).toBeInstanceOf(Date);
      expect((await deliveriesOf(merchant.id)).map(delivery => delivery.event)).toEqual(['charge.expired']);
      await expect(forceExpireCharge(merchant, charge.txid)).rejects.toMatchObject({ status: 409, code: 'charge_not_pending' });
    });

    it('sends the transition webhook to the charge url when it has one', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const charge = await makeCharge(merchant, { webhook_url: 'http://own/hook' });

      await cancelCharge(merchant, charge.txid);

      expect((await deliveriesOf(merchant.id)).map(delivery => delivery.url)).toEqual(['http://own/hook']);
    });
  });

  describe('worker jobs', () => {
    it('expireDueCharges expires only pending charges whose deadline passed', async () => {
      const { merchant } = await makeMerchant();
      const due = await makeCharge(merchant);
      const notDue = await makeCharge(merchant);
      const paid = await makeCharge(merchant);
      await confirmChargePayment(paid.id, { source: EChargeConfirmationSource.SIMULATION });
      await setChargeTimes(due.id, { expires_at: past() });
      await setChargeTimes(paid.id, { expires_at: past() });

      expect(await expireDueCharges()).toBe(1);
      expect((await reloadCharge(due.id)).status).toBe('expired');
      expect((await reloadCharge(notDue.id)).status).toBe('pending');
      expect((await reloadCharge(paid.id)).status).toBe('paid');
      expect(await expireDueCharges()).toBe(0);
    });

    it('autoPayDueCharges pays due charges that have not expired yet', async () => {
      const { merchant } = await makeMerchant();
      const due = await makeCharge(merchant, { auto_pay_after_seconds: 60 });
      const later = await makeCharge(merchant, { auto_pay_after_seconds: 60 });
      const dueButExpired = await makeCharge(merchant, { auto_pay_after_seconds: 60 });
      const manual = await makeCharge(merchant);
      await setChargeTimes(due.id, { auto_pay_at: past() });
      await setChargeTimes(dueButExpired.id, { auto_pay_at: past(), expires_at: past(1) });

      expect(await autoPayDueCharges()).toBe(1);

      const paid = await reloadCharge(due.id);
      expect(paid.status).toBe('paid');
      expect(paid.confirmed_by).toBe('auto_pay');
      expect((await db.select().from(pixPayments).where(eq(pixPayments.charge_id, due.id)))).toHaveLength(1);
      expect((await reloadCharge(later.id)).status).toBe('pending');
      expect((await reloadCharge(dueButExpired.id)).status).toBe('pending');
      expect((await reloadCharge(manual.id)).status).toBe('pending');
    });
  });
});
