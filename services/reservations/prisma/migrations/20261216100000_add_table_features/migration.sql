-- Owner-assigned seat tags (window, booth, ...) for guest table choice (#12501). Additive: one column with an empty-array default.
SET lock_timeout = '5s';
-- UNSAFE-OK: ADD COLUMN with a constant default is metadata-only on Postgres 11+, no table rewrite.
ALTER TABLE "tables" ADD COLUMN "features" TEXT[] DEFAULT ARRAY[]::TEXT[];
