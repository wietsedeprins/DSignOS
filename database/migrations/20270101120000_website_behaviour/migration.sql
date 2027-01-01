-- More is counted for the public website. What is known stays as it is.
ALTER TABLE "website_counts" DROP CONSTRAINT "website_counts_kind_check";
ALTER TABLE "website_counts" ADD CONSTRAINT "website_counts_kind_check" CHECK ("kind" IN (
  'source', 'campaign', 'device', 'browser', 'system', 'language', 'hour', 'page',
  'demo', 'demo_source', 'demo_campaign', 'click',
  'measured', 'bounce', 'duration', 'section', 'left', 'seconds'));
