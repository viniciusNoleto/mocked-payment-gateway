import { eq } from 'drizzle-orm';
import { db } from '../../../../server/utils/db';
import { charges, merchants, webhookDeliveries } from '../../../../server/db/schema';
import { createMerchant, type CreateMerchantInput } from '../../../../server/domain/merchants';
import { createCharge, type CreateChargeInput } from '../../../../server/domain/charges';
import type { MerchantRow } from '../../../../server/domain/serializers';
import type { ISimulationSettings } from '#shared/resources/simulation/models/SimulationSettings';

export async function makeMerchant(input: Partial<CreateMerchantInput> = {}, simulation: Partial<ISimulationSettings> = {}) {
  const created = await createMerchant({ name: 'Loja Teste', ...input });

  if (Object.keys(simulation).length) {
    const [updated] = await db
      .update(merchants)
      .set({ simulation_settings: { ...created.merchant.simulation_settings, ...simulation } })
      .where(eq(merchants.id, created.merchant.id))
      .returning();
    return { ...created, merchant: updated! };
  }

  return created;
}

export async function makeCharge(merchant: MerchantRow, input: Partial<CreateChargeInput> = {}, idempotencyKey: string | null = null) {
  const { charge } = await createCharge(merchant, { amount: 5000, expires_in: 1800, ...input }, idempotencyKey);
  return charge;
}

export async function deliveriesOf(merchantId: string) {
  return db.select().from(webhookDeliveries).where(eq(webhookDeliveries.merchant_id, merchantId)).orderBy(webhookDeliveries.created_at, webhookDeliveries.next_attempt_at);
}

export async function reloadCharge(id: string) {
  const [row] = await db.select().from(charges).where(eq(charges.id, id));
  return row!;
}

/** Faz uma data do banco ficar no passado, sem esperar o relógio. */
export async function setChargeTimes(id: string, values: Partial<Pick<typeof charges.$inferInsert, 'expires_at' | 'auto_pay_at' | 'created_at'>>) {
  await db.update(charges).set(values).where(eq(charges.id, id));
}

export async function makeDeliveriesDue(merchantId: string) {
  await db.update(webhookDeliveries).set({ next_attempt_at: new Date(Date.now() - 1000) }).where(eq(webhookDeliveries.merchant_id, merchantId));
}
