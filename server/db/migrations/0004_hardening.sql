ALTER TABLE "charges" ADD COLUMN "idempotency_fingerprint" varchar(64);--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "resent_from" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "pix_payments_charge_unique" ON "pix_payments" USING btree ("charge_id") WHERE "pix_payments"."charge_id" is not null;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_txid_idx" ON "webhook_deliveries" USING btree ("txid");