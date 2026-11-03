import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { pixPayments } from '../../../../server/db/schema';
import { confirmChargePayment, receiveUnsolicitedPix } from '../../../../server/domain/payments';
import { cancelCharge, forceExpireCharge } from '../../../../server/domain/charges';
import { findPixByChargeId, findPixByE2eId, listReceivedPix } from '../../../../server/domain/pix';
import { payCharge } from '../../../../server/domain/simulation';
import { END_TO_END_ID_REGEX } from '../../../../server/utils/pix/ids';
import { isValidCpf } from '../../../../server/utils/pix/payer';
import { EChargeConfirmationSource } from '#shared/resources/charge/enums/ChargeConfirmationSource';
import { deliveriesOf, makeCharge, makeMerchant, reloadCharge } from './fixtures';

const SIMULATION = { source: EChargeConfirmationSource.SIMULATION };

describe('payments domain', () => {
  describe('confirmChargePayment', () => {
    it('settles the exact amount, records the Pix and enqueues charge.paid', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const charge = await makeCharge(merchant, { amount: 12345 });

      const result = await confirmChargePayment(charge.id, { ...SIMULATION, payer: { name: 'Ana', document: '52998224725', ispb: '18236120' }, infoPayer: 'obrigado' });

      expect(result.outcome).toBe('paid');
      if (result.outcome !== 'paid') return;

      expect(result.charge).toMatchObject({ status: 'paid', e2e_id: result.pix.e2e_id, confirmed_by: 'simulation' });
      expect(result.charge.paid_at).toBeInstanceOf(Date);
      expect(result.pix).toMatchObject({
        merchant_id: merchant.id,
        charge_id: charge.id,
        txid: charge.txid,
        amount: 12345,
        info_payer: 'obrigado',
        payer_name: 'Ana',
        payer_document: '52998224725',
        payer_ispb: '18236120',
        payer_bank_name: 'Nu Pagamentos S.A.',
      });
      expect(result.pix.e2e_id).toMatch(END_TO_END_ID_REGEX);
      expect(result.pix.e2e_id.slice(1, 9)).toBe('18236120');

      const [delivery] = await deliveriesOf(merchant.id);
      const payload = delivery!.payload as any;
      expect(delivery).toMatchObject({ event: 'charge.paid', txid: charge.txid, status: 'pending' });
      expect(payload.event).toBe('charge.paid');
      expect(payload.data.txid).toBe(charge.txid);
      expect(payload.data.charge.status).toBe('paid');
      expect(payload.data.pix).toEqual([expect.objectContaining({ e2e_id: result.pix.e2e_id, amount: 12345 })]);
    });

    it('uses the payer stored on the charge and fills the rest with fictitious data', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant, { payer: { name: 'Cliente da Loja' } });

      const result = await confirmChargePayment(charge.id, SIMULATION);
      if (result.outcome !== 'paid') throw new Error('not paid');

      expect(result.pix.payer_name).toBe('Cliente da Loja');
      expect(isValidCpf(result.pix.payer_document)).toBe(true);
      expect(result.pix.payer_bank_name.length).toBeGreaterThan(0);
    });

    it('is idempotent: paying twice keeps a single Pix and a single webhook', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const charge = await makeCharge(merchant);

      const results = await Promise.all([confirmChargePayment(charge.id, SIMULATION), confirmChargePayment(charge.id, SIMULATION)]);

      expect(results.map(result => result.outcome).sort()).toEqual(['already_paid', 'paid']);
      expect(await db.select().from(pixPayments).where(eq(pixPayments.charge_id, charge.id))).toHaveLength(1);
      expect(await deliveriesOf(merchant.id)).toHaveLength(1);
    });

    it('refuses cancelled and expired charges, and payments after expires_at', async () => {
      const { merchant } = await makeMerchant();
      const cancelled = await makeCharge(merchant);
      await cancelCharge(merchant, cancelled.txid);
      const expired = await makeCharge(merchant);
      await forceExpireCharge(merchant, expired.txid);
      const late = await makeCharge(merchant, { expires_in: 60 });

      expect((await confirmChargePayment(cancelled.id, SIMULATION)).outcome).toBe('not_payable');
      expect((await confirmChargePayment(expired.id, SIMULATION)).outcome).toBe('not_payable');
      expect((await confirmChargePayment(late.id, { ...SIMULATION, paidAt: new Date(Date.now() + 120_000) })).outcome).toBe('not_payable');
      expect((await reloadCharge(late.id)).status).toBe('pending');
    });

    it('returns not_found for an unknown charge', async () => {
      expect(await confirmChargePayment('00000000-0000-4000-8000-000000000000', SIMULATION)).toEqual({ outcome: 'not_found' });
    });

    it('applies the per-payment webhook simulation (skip, delay, duplicates)', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
      const skipped = await makeCharge(merchant);
      const delayed = await makeCharge(merchant);

      await confirmChargePayment(skipped.id, { ...SIMULATION, webhook: { skip: true } });
      await confirmChargePayment(delayed.id, { ...SIMULATION, webhook: { delaySeconds: 120, duplicates: 2 } });

      const deliveries = await deliveriesOf(merchant.id);
      const skippedRows = deliveries.filter(delivery => delivery.txid === skipped.txid);
      const delayedRows = deliveries.filter(delivery => delivery.txid === delayed.txid);

      expect(skippedRows).toEqual([expect.objectContaining({ status: 'dropped', next_attempt_at: null })]);
      expect(delayedRows).toHaveLength(3);
      for (const row of delayedRows) expect(row.next_attempt_at!.getTime()).toBeGreaterThan(Date.now() + 100_000);
    });
  });

  describe('payCharge (central simulation)', () => {
    it('returns the paid charge and Pix', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant);

      const result = await payCharge(charge, SIMULATION);

      expect(result.charge.status).toBe('paid');
      expect(result.pix.charge_id).toBe(charge.id);
    });

    it('translates the outcomes into API errors', async () => {
      const { merchant } = await makeMerchant();
      const paid = await makeCharge(merchant);
      await payCharge(paid, SIMULATION);
      const cancelled = await makeCharge(merchant);
      await cancelCharge(merchant, cancelled.txid);

      await expect(payCharge(paid, SIMULATION)).rejects.toMatchObject({ status: 409, code: 'charge_already_paid' });
      await expect(payCharge(cancelled, SIMULATION)).rejects.toMatchObject({ status: 409, code: 'charge_not_payable' });
      await expect(payCharge({ ...paid, id: '00000000-0000-4000-8000-000000000000' }, SIMULATION)).rejects.toMatchObject({ status: 404 });
    });

    it('refuses a paid_at before the charge was created', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant);

      await expect(payCharge(charge, { ...SIMULATION, paidAt: new Date(charge.created_at.getTime() - 1000) })).rejects.toMatchObject({
        status: 422,
        code: 'validation_error',
        data: { errors: [{ path: 'paid_at', code: 'paid_at_before_creation' }] },
      });
    });
  });

  describe('receiveUnsolicitedPix', () => {
    it('records a Pix without charge and enqueues pix.received', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });

      const pix = await receiveUnsolicitedPix(merchant, { amount: 2500, infoPayer: 'presente', payer: { name: 'João' } });

      expect(pix).toMatchObject({ merchant_id: merchant.id, charge_id: null, txid: null, amount: 2500, info_payer: 'presente', payer_name: 'João' });
      expect(pix.e2e_id).toMatch(END_TO_END_ID_REGEX);

      const [delivery] = await deliveriesOf(merchant.id);
      expect(delivery).toMatchObject({ event: 'pix.received', txid: null });
      expect((delivery!.payload as any).data).toEqual({ txid: null, pix: [expect.objectContaining({ e2e_id: pix.e2e_id, amount: 2500 })] });
    });

    it('sends only the e2e_id in minimal mode, and honours skip', async () => {
      const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook', webhook_payload_mode: 'minimal' as never });

      const pix = await receiveUnsolicitedPix(merchant, { amount: 100, webhook: { skip: true } });

      const [delivery] = await deliveriesOf(merchant.id);
      expect(delivery!.status).toBe('dropped');
      expect((delivery!.payload as any).data).toEqual({ e2e_id: pix.e2e_id });
    });
  });

  describe('received Pix (reconciliation)', () => {
    it('listReceivedPix filters by period, txid and whether there is a charge', async () => {
      const { merchant } = await makeMerchant({ name: 'A' });
      const { merchant: other } = await makeMerchant({ name: 'B' });
      const charge = await makeCharge(merchant);
      const paid = await payCharge(charge, SIMULATION);
      const loose = await receiveUnsolicitedPix(merchant, { amount: 100 });
      await receiveUnsolicitedPix(other, { amount: 100 });

      const window = { from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000), page: 1, perPage: 15 };

      expect((await listReceivedPix(merchant.id, window)).total).toBe(2);
      expect((await listReceivedPix(merchant.id, { ...window, txid: charge.txid })).items.map(pix => pix.id)).toEqual([paid.pix.id]);
      expect((await listReceivedPix(merchant.id, { ...window, with_charge: true })).items.map(pix => pix.id)).toEqual([paid.pix.id]);
      expect((await listReceivedPix(merchant.id, { ...window, with_charge: false })).items.map(pix => pix.id)).toEqual([loose.id]);
      expect((await listReceivedPix(merchant.id, { ...window, from: new Date(Date.now() + 30_000) })).total).toBe(0);
      expect((await listReceivedPix(merchant.id, { ...window, page: 2, perPage: 1 })).items).toHaveLength(1);
    });

    it('findPixByChargeId returns the Pix that paid the charge, or null', async () => {
      const { merchant } = await makeMerchant();
      const charge = await makeCharge(merchant);

      expect(await findPixByChargeId(charge.id)).toBeNull();
      const { pix } = await payCharge(charge, SIMULATION);
      expect((await findPixByChargeId(charge.id))?.id).toBe(pix.id);
    });

    it('findPixByE2eId is scoped to the merchant', async () => {
      const { merchant } = await makeMerchant({ name: 'A' });
      const { merchant: other } = await makeMerchant({ name: 'B' });
      const pix = await receiveUnsolicitedPix(merchant, { amount: 100 });

      expect((await findPixByE2eId(merchant.id, pix.e2e_id)).id).toBe(pix.id);
      await expect(findPixByE2eId(other.id, pix.e2e_id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });
  });
});
