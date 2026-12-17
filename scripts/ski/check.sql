-- Fails when what the page would read looks broken, so that a bad day upstream stops the
-- build and yesterday's page stays up. Run from the project root, after export.sql:
--   duckdb -f scripts/ski/check.sql
-- Snow depths have no minimum: outside the season there may be none.
LOAD spatial;
SET geometry_always_xy = true;

-- The page is sent no shapes for the stretches of a run and for the hops along runs and
-- lifts: it cuts them out of the lines, between two marks along them (derive.sql). Cut
-- the same way here, nearly all must come out as long as they are said to be.
CREATE TEMP TABLE line AS
SELECT id, true AS run, geometry FROM 'web/data/ski/runs.parquet'
UNION ALL SELECT id, true, geometry FROM 'web/data/ski/runs_other.parquet'
UNION ALL SELECT id, false, geometry FROM 'web/data/ski/lifts.parquet';
CREATE TEMP MACRO cut(geometry, a, b) AS ST_Length_Spheroid(ST_LineSubstring(geometry, a / 1e6, b / 1e6));

SELECT what, found, at_least,
       CASE WHEN found >= at_least THEN 'ok'
            ELSE error(format('{}: found {}, expected at least {}', what, found, at_least)) END AS verdict
FROM (VALUES
  ('downhill runs',                 (SELECT count(*) FROM 'web/data/ski/runs.parquet' WHERE downhill), 6000),
  ('other runs',                    (SELECT count(*) FROM 'web/data/ski/runs_other.parquet' WHERE NOT downhill), 3000),
  ('lifts',                         (SELECT count(*) FROM 'web/data/ski/lifts.parquet'), 2000),
  ('ski areas',                     (SELECT count(*) FROM 'web/data/ski/ski_areas.parquet'), 300),
  ('ski areas with 10 km of runs',  (SELECT count(*) FROM 'web/data/ski/ski_areas.parquet' WHERE downhill_km >= 10 AND name IS NOT NULL), 80),
  ('downhill runs across the border', (SELECT count(*) FROM 'web/data/ski/runs.parquet' WHERE downhill AND country <> 'CH'), 300),
  ('heights along the runs',        (SELECT sum(len(heights)) FROM 'web/data/ski/run_profile.parquet'), 200000),
  ('stretches of one gradient',     (SELECT count(*) FROM 'web/data/ski/run_segments.parquet'), 20000),
  ('stretches cut out to their length', (SELECT count(*) FROM 'web/data/ski/run_segments.parquet' s JOIN line l ON l.id = s.run_id AND l.run
                                         WHERE abs(cut(l.geometry, s.f0, s.f1) - (s.to_m - s.from_m)) <= greatest(5, 0.05 * (s.to_m - s.from_m))),
                                        (SELECT (0.995 * count(*))::INTEGER FROM 'web/data/ski/run_segments.parquet')),
  ('hops cut out to their length',  (SELECT count(*) FROM 'web/data/ski/hops.parquet' h JOIN line l ON l.id = h.feature_id AND l.run = (h.kind = 'run')
                                     WHERE abs(cut(l.geometry, h.g0, h.g1) - h.length_m) <= greatest(2, 0.01 * h.length_m)),
                                    (SELECT (0.995 * count(*))::INTEGER FROM 'web/data/ski/hops.parquet' WHERE kind <> 'walk')),
  ('places in the routing graph',   (SELECT count(*) FROM 'web/data/ski/nodes.parquet'), 8000),
  ('hops in the routing graph',     (SELECT count(*) FROM 'web/data/ski/hops.parquet'), 15000),
  ('lifts and runs with a time',    (SELECT count(*) FROM 'web/data/ski/hops.parquet' WHERE kind <> 'walk' AND seconds > 0), 12000),
  ('lifts and runs with their heights', (SELECT count(*) FROM 'web/data/ski/hops.parquet' WHERE kind <> 'walk' AND z0 IS NOT NULL AND z1 IS NOT NULL), 12000),
  ('runs that lead down, lifts that lead up', (SELECT count(*) FROM 'web/data/ski/hops.parquet' WHERE kind = 'run' AND z0 > z1 OR kind = 'lift' AND z1 > z0), 12000),
  ('stretches with a bearing',      (SELECT count(*) FROM 'web/data/ski/run_segments.parquet' WHERE aspect_deg IS NOT NULL), 20000),
  ('files in the list for the page', (SELECT count(*) FROM read_json('web/data/ski/manifest.json') WHERE bytes > 0 AND len(hash) = 64), 9),
  ('snow stations with a depth',    (SELECT count(*) FROM 'web/data/ski/snow_stations.parquet'), 0)
) AS t(what, found, at_least);
