-- The mountain bike mode: SchweizMobil's "Mountainbikeland" (scripts/routes/fetch.sh). What
-- it is built from and where to; the scripts in scripts/routes/ read this.
--   duckdb data/mtb.duckdb -f scripts/mtb/source.sql
CREATE OR REPLACE TABLE build AS
SELECT 'data/raw/astra-mountainbikeland/mountainbikeland_2056.gpkg' AS source, 'web/data/mtb' AS target;
