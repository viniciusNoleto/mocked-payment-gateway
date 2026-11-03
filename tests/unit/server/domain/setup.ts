import { sql } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';

/** Cada teste começa com o banco vazio. */
beforeEach(async () => {
  await db.execute(sql.raw('truncate table playground_webhooks, webhook_attempts, webhook_deliveries, pix_payments, charges, merchants restart identity cascade'));
});

afterAll(async () => {
  await db.$client.end();
});
