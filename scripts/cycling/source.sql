-- The cycling mode: SchweizMobil's "Veloland" (scripts/routes/fetch.sh). What it is built
-- from and where to; the scripts in scripts/routes/ read this.
--   duckdb data/cycling.duckdb -f scripts/cycling/source.sql
CREATE OR REPLACE TABLE build AS
SELECT 'data/raw/astra-veloland/veloland_2056.gpkg' AS source, 'web/data/cycling' AS target;
