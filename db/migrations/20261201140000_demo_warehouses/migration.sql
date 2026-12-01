-- Client set-up (1 Dec 2026): each client can list where it ships from, kept as JSON in
-- organization.metadata. The demo client holds stock in the UK and the Netherlands warehouse, as its
-- rules assume. PVM can change this on the client's Set-up tab. Skipped if anything is already set.

UPDATE "organization" SET "metadata" = '{"warehouses":["UK","Netherlands"]}'
WHERE "id" = 'org_demo' AND ("metadata" IS NULL OR "metadata" = '');
