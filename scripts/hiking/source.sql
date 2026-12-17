-- The hiking mode: SchweizMobil's "Wanderland" (scripts/routes/fetch.sh) for the numbered
-- routes, and swisstopo's hiking trails (scripts/hiking/fetch.sh) for every signposted
-- trail. What it is built from and where to; the scripts in scripts/routes/ and the
-- trails-*.sql here read this.
--   duckdb data/hiking.duckdb -f scripts/hiking/source.sql
CREATE OR REPLACE TABLE build AS
SELECT 'data/raw/astra-wanderland/wanderland_2056.gpkg' AS source, 'web/data/hiking' AS target,
       'data/raw/swisstopo-wanderwege/SWISSTLM3D_WANDERWEGE.gpkg' AS trails;
