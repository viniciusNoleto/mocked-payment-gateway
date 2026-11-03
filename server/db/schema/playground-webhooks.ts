import { pgTable, uuid, varchar, integer, boolean, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { charges } from './charges';

/** Webhooks que as cobranças do playground receberam no próprio endpoint (o "sistema do cliente" da central). */
export const playgroundWebhooks = pgTable('playground_webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  charge_id: uuid('charge_id').notNull().references(() => charges.id, { onDelete: 'cascade' }),
  webhook_id: varchar('webhook_id', { length: 64 }).notNull(),
  delivery_id: varchar('delivery_id', { length: 64 }),
  event: varchar('event', { length: 40 }).notNull(),
  attempt: integer('attempt').notNull(),
  // Mesmo `X-Webhook-Id` de um já recebido: o sistema do cliente deve ignorar.
  duplicate: boolean('duplicate').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  received_at: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('playground_webhooks_charge_received_idx').on(table.charge_id, table.received_at),
]);
