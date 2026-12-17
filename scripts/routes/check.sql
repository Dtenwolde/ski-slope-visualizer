-- Fails when what the page would read looks broken, so that a bad file upstream stops the
-- build and the page that is up stays up. Run from the project root, after export.sql:
--   duckdb data/<mode>.duckdb -f scripts/routes/check.sql
-- The least that is expected holds for the cycling, the mountain bike and the hiking routes alike.
LOAD spatial;
SET geometry_always_xy = true;
SET VARIABLE target = (SELECT target FROM build);
CREATE OR REPLACE TEMP MACRO built(name) AS TABLE FROM read_parquet(getvariable('target') || '/' || name || '.parquet');

SELECT what, found, at_least,
       CASE WHEN found >= at_least THEN 'ok'
            ELSE error(format('{}: found {}, expected at least {}', what, found, at_least)) END AS verdict
FROM (VALUES
  ('routes',                          (SELECT count(*) FROM built('routes')), 100),
  ('routes with a name and a length', (SELECT count(*) FROM built('routes') WHERE name IS NOT NULL AND km > 0), (SELECT count(*) FROM built('routes'))),
  -- a class of route that the page has no name and no colour for (prepare.sql, class_number) stops the build
  ('routes of a class that is known', (SELECT count(*) FROM built('routes') WHERE class_number(class) IS NOT NULL), (SELECT count(*) FROM built('routes'))),
  -- a file that has walking times has one for every stage, from its start to its finish
  ('stages with a time, or none at all', (SELECT count(*) FROM built('stages') WHERE hours_out > 0),
                                         (SELECT CASE WHEN count(hours_out) + count(hours_back) = 0 THEN 0 ELSE count(*) END FROM built('stages'))),
  ('stages',                          (SELECT count(*) FROM built('stages')), 300),
  ('edges',                           (SELECT count(*) FROM built('edges')), 4000),
  ('kilometres of network',           (SELECT round(sum(length_m) / 1000)::INTEGER FROM built('edges')), 8000),
  ('edges that are one line',         (SELECT count(*) FROM built('edges') WHERE ST_GeometryType(geometry) = 'LINESTRING'), (SELECT count(*) FROM built('edges'))),
  ('edges that end at junctions',     (SELECT count(*) FROM built('edges') e JOIN built('junctions') a ON a.id = e.a JOIN built('junctions') b ON b.id = e.b), (SELECT count(*) FROM built('edges'))),
  ('junctions',                       (SELECT count(*) FROM built('junctions')), 4000),
  -- every part of a stage's shape was found among the stretches, and a stage rides whole edges
  ('parts of stages found among the stretches', (SELECT count(*) FROM stage_way), (SELECT sum(ST_NumGeometries(geom))::BIGINT FROM stage)),
  ('edges ridden whole',              (SELECT count(*) FROM stage_edge WHERE times = round(times)), (SELECT count(*) FROM stage_edge)),
  ('stages with their edges',         (SELECT count(DISTINCT stage_id) FROM built('stage_edges')), (SELECT count(*) FROM built('stages'))),
  -- the edges of a stage add up to the length the file gives it, to a kilometre or 3 %; the
  -- file's length is what is ridden, without what a train or a cable car carries
  ('stages as long as the file says', (SELECT count(*) FROM stage s JOIN stage_made m ON m.stage_id = s.id WHERE abs((m.length_m - m.carried_m) / 1000 - s.km) <= greatest(1, 0.03 * s.km)),
                                      (SELECT (0.97 * count(*))::INTEGER FROM stage)),
  -- and climb what the file says, to 100 m or 15 %: the heights are those of the stretches
  ('stages that climb what the file says', (SELECT count(*) FROM stage s JOIN stage_made m ON m.stage_id = s.id
                                            WHERE s.variant <> 'back' AND abs(m.up_m - s.ascent_m) <= greatest(100, 0.15 * s.ascent_m)),
                                           (SELECT (0.9 * count(*))::INTEGER FROM stage WHERE variant <> 'back')),
  ('heights along the edges',         (SELECT sum(len(heights))::BIGINT FROM built('profiles')), 300000),
  ('pieces',                          (SELECT count(*) FROM built('pieces')), 40000),
  -- the page cuts a piece out of its edge's line, between two marks along it: nearly all must come out as long as they are said to be
  ('pieces cut out to their length',  (SELECT count(*) FROM built('pieces') p JOIN built('edges') e ON e.id = p.edge_id
                                       WHERE abs(ST_Length_Spheroid(ST_LineSubstring(e.geometry, p.g0 / 1e6, p.g1 / 1e6)) - p.length_m) <= greatest(5, 0.05 * p.length_m)),
                                      (SELECT (0.995 * count(*))::INTEGER FROM built('pieces'))),
  ('places with a name',              (SELECT count(*) FROM built('places') WHERE lon BETWEEN 5.5 AND 11 AND lat BETWEEN 45.5 AND 48), 150),
  ('files in the list for the page',  (SELECT count(*) FROM read_json(getvariable('target') || '/manifest.json') WHERE bytes > 0 AND len(hash) = 64), 8)
) AS t(what, found, at_least);
