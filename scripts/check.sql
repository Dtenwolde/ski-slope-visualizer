-- Fails when what the page would read looks broken, so that a bad day upstream stops the
-- build and yesterday's page stays up. Run from the project root, after export.sql:
--   duckdb -f scripts/check.sql
-- Snow depths have no minimum: outside the season there may be none.
SELECT what, found, at_least,
       CASE WHEN found >= at_least THEN 'ok'
            ELSE error(format('{}: found {}, expected at least {}', what, found, at_least)) END AS verdict
FROM (VALUES
  ('downhill runs',                 (SELECT count(*) FROM 'web/data/runs.parquet' WHERE downhill), 6000),
  ('lifts',                         (SELECT count(*) FROM 'web/data/lifts.parquet'), 2000),
  ('ski areas',                     (SELECT count(*) FROM 'web/data/ski_areas.parquet'), 300),
  ('ski areas with 10 km of runs',  (SELECT count(*) FROM 'web/data/ski_areas.parquet' WHERE downhill_km >= 10 AND name IS NOT NULL), 80),
  ('downhill runs across the border', (SELECT count(*) FROM 'web/data/runs.parquet' WHERE downhill AND country <> 'CH'), 300),
  ('heights along the runs',        (SELECT count(*) FROM 'web/data/run_profile.parquet'), 200000),
  ('stretches of one gradient',     (SELECT count(*) FROM 'web/data/run_segments.parquet'), 20000),
  ('places in the routing graph',   (SELECT count(*) FROM 'web/data/nodes.parquet'), 8000),
  ('hops in the routing graph',     (SELECT count(*) FROM 'web/data/hops.parquet'), 15000),
  ('lifts and runs with a time',    (SELECT count(*) FROM 'web/data/hops.parquet' WHERE kind <> 'walk' AND seconds > 0), 12000),
  ('stretches with a bearing',      (SELECT count(*) FROM 'web/data/run_segments.parquet' WHERE aspect_deg IS NOT NULL), 20000),
  ('snow stations with a depth',    (SELECT count(*) FROM 'web/data/snow_stations.parquet'), 0)
) AS t(what, found, at_least);
