-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "mfa_verified" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mfa_enabled_at" TIMESTAMPTZ(3),
ADD COLUMN     "mfa_last_step" BIGINT,
ADD COLUMN     "mfa_secret" TEXT;

-- CreateTable
CREATE TABLE "mfa_recovery_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "screen_price_cents" INTEGER NOT NULL,
    "storage_gb" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_profiles" (
    "tenant_id" UUID NOT NULL,
    "legal_name" TEXT NOT NULL,
    "enterprise_number" TEXT NOT NULL,
    "vat_liable" BOOLEAN NOT NULL,
    "email" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "postal_code" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'BE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_profiles_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "screen_price_cents" INTEGER NOT NULL,
    "first_month" DATE NOT NULL,
    "last_month" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_contracts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "first_month" DATE NOT NULL,
    "last_month" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "number" TEXT,
    "subtotal_cents" INTEGER NOT NULL,
    "vat_cents" INTEGER NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "recipient" JSONB,
    "peppol_status" TEXT,
    "provider" TEXT,
    "provider_id" TEXT,
    "error" TEXT,
    "sending_at" TIMESTAMPTZ(3),
    "issued_at" TIMESTAMPTZ(3),
    "due_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "vat_rate" INTEGER NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("tenant_id","invoice_id","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "mfa_recovery_codes_user_id_code_hash_key" ON "mfa_recovery_codes"("user_id", "code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "plans_name_key" ON "plans"("name");

-- CreateIndex
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_tenant_id_first_month_key" ON "subscriptions"("tenant_id", "first_month");

-- CreateIndex
CREATE INDEX "rental_contracts_tenant_id_idx" ON "rental_contracts"("tenant_id");

-- CreateIndex
CREATE INDEX "invoices_month_idx" ON "invoices"("month");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_id_key" ON "invoices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_provider_provider_id_key" ON "invoices"("provider", "provider_id");

-- AddForeignKey
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_contracts" ADD CONSTRAINT "rental_contracts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One invoice per month. After one that is cancelled or that failed, a new one can be made.
CREATE UNIQUE INDEX "invoices_one_per_month" ON "invoices"("tenant_id", "month") WHERE "status" NOT IN ('cancelled', 'failed');

ALTER TABLE "plans" ADD CONSTRAINT "plans_values_check" CHECK ("screen_price_cents" >= 0 AND "storage_gb" > 0);
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_country_check" CHECK ("country" = 'BE');
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_enterprise_number_check" CHECK ("enterprise_number" ~ '^[01][0-9]{9}$');
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_values_check" CHECK ("screen_price_cents" >= 0
  AND extract(day FROM "first_month") = 1 AND extract(day FROM "last_month") = 1
  AND "last_month" >= "first_month");
-- Only one can go on without an end. That earlier ones have ended before it, the API makes sure.
CREATE UNIQUE INDEX "subscriptions_one_open" ON "subscriptions"("tenant_id") WHERE "last_month" IS NULL;
ALTER TABLE "rental_contracts" ADD CONSTRAINT "rental_contracts_values_check" CHECK ("quantity" > 0
  AND "unit_price_cents" >= 0
  AND extract(day FROM "first_month") = 1 AND extract(day FROM "last_month") = 1
  AND "last_month" >= "first_month");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_check" CHECK ("status" IN
  ('draft', 'sending', 'open', 'pending', 'paid', 'overdue', 'reversed', 'cancelled', 'failed'));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_peppol_status_check" CHECK ("peppol_status" IN ('pending', 'delivered', 'failed'));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_values_check" CHECK (extract(day FROM "month") = 1
  AND "subtotal_cents" >= 0 AND "vat_cents" >= 0 AND "total_cents" = "subtotal_cents" + "vat_cents");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_provider_check" CHECK ("status" IN ('draft', 'sending') OR "provider_id" IS NOT NULL);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_values_check" CHECK ("kind" IN ('screens', 'rental')
  AND "quantity" >= 0 AND "unit_price_cents" >= 0 AND "vat_rate" BETWEEN 0 AND 100);

-- What was sent to a customer stays as it was.
CREATE FUNCTION "refuse_sent_invoice_line_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM invoices WHERE status <> 'draft'
    AND ((TG_OP <> 'INSERT' AND tenant_id = OLD.tenant_id AND id = OLD.invoice_id)
      OR (TG_OP <> 'DELETE' AND tenant_id = NEW.tenant_id AND id = NEW.invoice_id))) THEN
    RAISE EXCEPTION 'only the lines of a draft invoice can change';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER "invoice_lines_only_in_draft" BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines"
  FOR EACH ROW EXECUTE FUNCTION "refuse_sent_invoice_line_change"();
