-- Visitors of the public website who agreed to cookies. They belong to DSignOS and not to a customer.

-- CreateTable
CREATE TABLE "website_visitors" (
    "id" UUID NOT NULL,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "website_visitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_visits" (
    "id" UUID NOT NULL,
    "visitor_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "source" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "browser" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "language" TEXT NOT NULL,

    CONSTRAINT "website_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_steps" (
    "id" BIGSERIAL NOT NULL,
    "visit_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "seconds" INTEGER,

    CONSTRAINT "website_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "website_visits_started_at_id_idx" ON "website_visits"("started_at", "id");

-- CreateIndex
CREATE INDEX "website_visits_visitor_id_started_at_idx" ON "website_visits"("visitor_id", "started_at");

-- CreateIndex
CREATE INDEX "website_steps_visit_id_id_idx" ON "website_steps"("visit_id", "id");

-- AddForeignKey
ALTER TABLE "website_visits" ADD CONSTRAINT "website_visits_visitor_id_fkey" FOREIGN KEY ("visitor_id") REFERENCES "website_visitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_steps" ADD CONSTRAINT "website_steps_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "website_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "website_steps" ADD CONSTRAINT "website_steps_kind_check"
  CHECK ("kind" IN ('page', 'section', 'click', 'demo'));

-- How many people agreed and refused is counted without knowing who they are.
ALTER TABLE "website_counts" DROP CONSTRAINT "website_counts_kind_check";
ALTER TABLE "website_counts" ADD CONSTRAINT "website_counts_kind_check" CHECK ("kind" IN (
  'source', 'campaign', 'device', 'browser', 'system', 'language', 'hour', 'page',
  'demo', 'demo_source', 'demo_campaign', 'click',
  'measured', 'bounce', 'duration', 'section', 'left', 'seconds', 'consent'));
