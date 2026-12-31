-- CreateTable
CREATE TABLE "website_counts" (
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "website_counts_pkey" PRIMARY KEY ("day","kind","value")
);

ALTER TABLE "website_counts"
  ADD CONSTRAINT "website_counts_kind_check" CHECK ("kind" IN ('source', 'device', 'page', 'demo')),
  ADD CONSTRAINT "website_counts_count_check" CHECK ("count" > 0);
