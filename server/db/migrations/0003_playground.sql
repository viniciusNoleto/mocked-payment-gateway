CREATE TABLE "playground_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"charge_id" uuid NOT NULL,
	"webhook_id" varchar(64) NOT NULL,
	"delivery_id" varchar(64),
	"event" varchar(40) NOT NULL,
	"attempt" integer NOT NULL,
	"duplicate" boolean NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "charges" ADD COLUMN "webhook_url" text;--> statement-breakpoint
ALTER TABLE "playground_webhooks" ADD CONSTRAINT "playground_webhooks_charge_id_charges_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."charges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "playground_webhooks_charge_received_idx" ON "playground_webhooks" USING btree ("charge_id","received_at");