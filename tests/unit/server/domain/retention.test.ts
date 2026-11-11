import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { playgroundWebhooks, webhookAttempts, webhookDeliveries } from '../../../../server/db/schema';
import { purgeOldRecords, purgeOldRecordsIfDue } from '../../../../server/domain/retention';
import { enqueueWebhook } from '../../../../server/domain/webhooks';
import { createPlaygroundCharge } from '../../../../server/domain/playground';
import { EWebhookEvent } from '#shared/resources/webhook/enums/WebhookEvent';
import { runtimeConfig } from '../../../support/nitro';
import { makeMerchant } from './fixtures';

const OPTIONS = { txid: 'tx1', fullData: { txid: 'tx1' }, minimalData: { txid: 'tx1' } };
const DAY = 24 * 60 * 60 * 1000;

async function ageDelivery(id: string, status: string, days: number) {
  await db.update(webhookDeliveries).set({ status, created_at: new Date(Date.now() - days * DAY) }).where(eq(webhookDeliveries.id, id));
}

describe('retention', () => {
  it('purges resolved deliveries (and their attempts) older than the retention, keeping pending ones', async () => {
    runtimeConfig.retentionDays = 7;
    const { merchant } = await makeMerchant({ webhook_url: 'http://merchant/hook' });
    const [oldDelivered, oldPending, recentFailed] = [
      ...(await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS)),
      ...(await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS)),
      ...(await enqueueWebhook(db, merchant, EWebhookEvent.CHARGE_PAID, OPTIONS)),
    ];
    await ageDelivery(oldDelivered!.id, 'delivered', 8);
    await ageDelivery(oldPending!.id, 'pending', 8);
    await ageDelivery(recentFailed!.id, 'failed', 6);
    await db.insert(webhookAttempts).values({ delivery_id: oldDelivered!.id, attempt: 1, url: 'http://merchant/hook', status_code: 204, duration_ms: 3 });

    const charge = await createPlaygroundCharge(merchant);
    await db.insert(playgroundWebhooks).values({ charge_id: charge.id, webhook_id: 'w1', event: 'charge.paid', attempt: 1, duplicate: false, payload: {}, received_at: new Date(Date.now() - 8 * DAY) });

    expect(await purgeOldRecords()).toEqual({ webhook_deliveries: 1, playground_webhooks: 1 });

    const remaining = await db.select({ id: webhookDeliveries.id }).from(webhookDeliveries);
    expect(remaining.map(row => row.id).sort()).toEqual([oldPending!.id, recentFailed!.id].sort());
    expect(await db.select().from(webhookAttempts)).toEqual([]);
  });

  it('runs at most once an hour from the worker', async () => {
    const now = Date.now() + 10 * DAY;

    expect(await purgeOldRecordsIfDue(now)).not.toBeNull();
    expect(await purgeOldRecordsIfDue(now + 60_000)).toBeNull();
    expect(await purgeOldRecordsIfDue(now + 61 * 60_000)).not.toBeNull();
  });
});
