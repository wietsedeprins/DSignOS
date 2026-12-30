-- AlterTable
ALTER TABLE "billing_profiles" ADD COLUMN     "reminders_paused" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "automatic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "payment_failed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "invoice_reminders" (
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "stage" INTEGER NOT NULL,
    "tried_at" TIMESTAMPTZ(3) NOT NULL,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "invoice_reminders_pkey" PRIMARY KEY ("tenant_id","invoice_id","stage")
);

-- CreateTable
CREATE TABLE "payment_mandates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "mandate_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "method" TEXT,
    "account_hint" TEXT,
    "accepted_by_id" UUID,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "terms_version" INTEGER NOT NULL,
    "checked_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "payment_mandates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "auto_send" BOOLEAN NOT NULL DEFAULT false,
    "auto_send_day" INTEGER NOT NULL DEFAULT 3,
    "reminders" BOOLEAN NOT NULL DEFAULT false,
    "reminder_days" INTEGER[] DEFAULT ARRAY[3, 10, 20]::INTEGER[],
    "mention_costs" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "billing_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_mandates_tenant_id_idx" ON "payment_mandates"("tenant_id");

-- CreateIndex
CREATE INDEX "payment_mandates_accepted_by_id_idx" ON "payment_mandates"("accepted_by_id");

-- AddForeignKey
ALTER TABLE "invoice_reminders" ADD CONSTRAINT "invoice_reminders_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_mandates" ADD CONSTRAINT "payment_mandates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_mandates" ADD CONSTRAINT "payment_mandates_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "invoice_reminders" ADD CONSTRAINT "invoice_reminders_stage_check" CHECK ("stage" BETWEEN 1 AND 3);
ALTER TABLE "payment_mandates" ADD CONSTRAINT "payment_mandates_status_check" CHECK ("status" IN ('pending', 'active', 'ended')
  AND ("status" <> 'active' OR "mandate_id" IS NOT NULL) AND (("status" = 'ended') = ("ended_at" IS NOT NULL)));
-- At most the end of an account number. The whole number stays with the payment provider.
ALTER TABLE "payment_mandates" ADD CONSTRAINT "payment_mandates_account_hint_check" CHECK (length("account_hint") <= 4);
CREATE UNIQUE INDEX "payment_mandates_one_running" ON "payment_mandates"("tenant_id", "provider") WHERE "status" <> 'ended';

ALTER TABLE "billing_settings" ALTER COLUMN "reminder_days" SET NOT NULL;
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_values_check" CHECK ("id" = 1
  AND "auto_send_day" BETWEEN 1 AND 20 AND cardinality("reminder_days") = 3
  AND "reminder_days"[1] >= 1 AND "reminder_days"[1] < "reminder_days"[2] AND "reminder_days"[2] < "reminder_days"[3]);
-- Everything off, so that updating a server sends nothing by itself.
INSERT INTO "billing_settings" DEFAULT VALUES;
