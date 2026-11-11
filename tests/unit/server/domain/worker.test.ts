import { runWorkerTick } from '../../../../server/domain/worker';
import { startWebhookReceiver } from '../../../support/webhookReceiver';
import { deliveriesOf, makeCharge, makeMerchant, reloadCharge, setChargeTimes } from './fixtures';

describe('worker tick (domain)', () => {
  it('auto-pays, expires and delivers the webhooks of the same round', async () => {
    const receiver = await startWebhookReceiver();

    try {
      const { merchant } = await makeMerchant({ webhook_url: receiver.url() });
      const toPay = await makeCharge(merchant, { auto_pay_after_seconds: 60 });
      const toExpire = await makeCharge(merchant);
      const untouched = await makeCharge(merchant);
      await setChargeTimes(toPay.id, { auto_pay_at: new Date(Date.now() - 1000) });
      await setChargeTimes(toExpire.id, { expires_at: new Date(Date.now() - 1000) });

      const result = await runWorkerTick({ wait: true });

      expect(result).toEqual({ auto_paid: 1, expired: 1, webhooks_attempted: 2, errors: [] });
      expect((await reloadCharge(toPay.id)).status).toBe('paid');
      expect((await reloadCharge(toExpire.id)).status).toBe('expired');
      expect((await reloadCharge(untouched.id)).status).toBe('pending');
      expect(receiver.received.map(request => request.body.event).sort()).toEqual(['charge.expired', 'charge.paid']);
      expect((await deliveriesOf(merchant.id)).every(delivery => delivery.status === 'delivered')).toBe(true);
    } finally {
      await receiver.close();
    }
  });
});
