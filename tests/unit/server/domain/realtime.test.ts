import { randomUUID } from 'node:crypto';
import { db } from '../../../../server/utils/db';
import {
  publishPlaygroundEvent,
  publishRealtimeEvent,
  realtimeListenerStatus,
  startRealtimeListener,
  subscribeChargeRealtime,
  subscribeRealtime,
} from '../../../../server/domain/realtime';
import { createCharge } from '../../../../server/domain/charges';
import { confirmChargePayment } from '../../../../server/domain/payments';
import { EChargeConfirmationSource } from '#shared/resources/charge/enums/ChargeConfirmationSource';
import { ERealtimeEvent } from '#shared/resources/realtime/enums/RealtimeEvent';
import { EPlaygroundEvent } from '#shared/resources/playground/enums/PlaygroundEvent';
import type { IRealtimeMessage } from '#shared/resources/realtime/models/RealtimeMessage';
import { makeMerchant } from './fixtures';

async function eventually<T>(read: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Timed out');
}

describe('realtime (LISTEN/NOTIFY)', () => {
  let stop: () => Promise<void>;

  beforeAll(async () => {
    stop = startRealtimeListener();
    // Espera o LISTEN estar de fato registrado (em vez de um tempo fixo) antes do primeiro NOTIFY.
    await eventually(() => (realtimeListenerStatus().listening ? true : undefined));
  });

  afterAll(async () => {
    await stop();
  });

  it('delivers domain events to the merchant, to the central and to the charge channel', async () => {
    const { merchant } = await makeMerchant({ name: 'Ao Vivo' });
    const { merchant: other } = await makeMerchant({ name: 'Outro' });
    const forMerchant: IRealtimeMessage[] = [];
    const forOther: IRealtimeMessage[] = [];
    const forAll: IRealtimeMessage[] = [];
    const forCharge: unknown[] = [];

    const offs = [
      subscribeRealtime(merchant.id, message => forMerchant.push(message)),
      subscribeRealtime(other.id, message => forOther.push(message)),
      subscribeRealtime(null, message => forAll.push(message)),
    ];

    const { charge } = await createCharge(merchant, { amount: 700, expires_in: 60 }, null);
    offs.push(subscribeChargeRealtime(charge.txid, message => forCharge.push(message)));
    await confirmChargePayment(charge.id, { source: EChargeConfirmationSource.SIMULATION });

    await eventually(() => (forMerchant.length >= 2 && forCharge.length >= 1 ? true : undefined));
    offs.forEach(off => off());

    expect(forMerchant.map(message => message.event)).toEqual([ERealtimeEvent.CHARGE_CREATED, ERealtimeEvent.CHARGE_PAID]);
    expect(forMerchant[0]).toMatchObject({ merchant: { id: merchant.id, name: 'Ao Vivo' }, data: { txid: charge.txid, charge: { amount: 700, status: 'pending' } } });
    expect(forMerchant[1]!.data.pix).toMatchObject({ amount: 700 });
    expect(forAll.filter(message => message.merchant.id === merchant.id)).toHaveLength(2);
    expect(forOther).toEqual([]);
    expect(forCharge.at(-1)).toMatchObject({ event: ERealtimeEvent.CHARGE_PAID, data: { txid: charge.txid } });
    expect(forCharge.every(message => (message as IRealtimeMessage).data.txid === charge.txid)).toBe(true);
  });

  it('only notifies after commit: a rolled back transaction sends nothing', async () => {
    const { merchant } = await makeMerchant();
    const received: IRealtimeMessage[] = [];
    const off = subscribeRealtime(merchant.id, message => received.push(message));

    await db.transaction(async (tx) => {
      await publishRealtimeEvent(tx, merchant, ERealtimeEvent.PIX_RECEIVED, { txid: null });
      tx.rollback();
    }).catch(() => undefined);
    await publishRealtimeEvent(db, merchant, ERealtimeEvent.PIX_RECEIVED, { txid: null });

    await eventually(() => (received.length ? true : undefined));
    await new Promise(resolve => setTimeout(resolve, 200));
    off();

    expect(received).toHaveLength(1);
  });

  it('shrinks payloads that exceed the NOTIFY limit to the txid', async () => {
    const { merchant } = await makeMerchant();
    const received: IRealtimeMessage[] = [];
    const off = subscribeRealtime(merchant.id, message => received.push(message));

    await publishRealtimeEvent(db, merchant, ERealtimeEvent.CHARGE_CREATED, { txid: 'big', charge: { description: 'x'.repeat(9000) } as never });

    const [message] = await eventually(() => (received.length ? received : undefined));
    off();

    expect(message!.data).toEqual({ txid: 'big' });
  });

  it('routes playground events only to the charge channel', async () => {
    const txid = randomUUID();
    const forCharge: unknown[] = [];
    const forAll: unknown[] = [];
    const offCharge = subscribeChargeRealtime(txid, message => forCharge.push(message));
    const offAll = subscribeRealtime(null, message => forAll.push(message));

    await publishPlaygroundEvent(db, { event: EPlaygroundEvent.WEBHOOK_RECEIVED, data: { txid, webhook_event: 'charge.paid' as never, duplicate: false } });

    await eventually(() => (forCharge.length ? true : undefined));
    offCharge();
    offAll();

    expect(forCharge).toEqual([expect.objectContaining({ event: 'playground.webhook_received', data: { txid, webhook_event: 'charge.paid', duplicate: false } })]);
    expect(forAll).toEqual([]);
  });
});
