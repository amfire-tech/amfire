ALTER TABLE "app"."invoices" ADD COLUMN "items" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD COLUMN "items" jsonb DEFAULT '[]'::jsonb NOT NULL;