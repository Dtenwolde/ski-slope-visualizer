-- Fails when the network of every hiking trail looks broken, as scripts/routes/check.sql
-- does for the numbered routes. Run from the project root, after trails-export.sql:
--   duckdb data/hiking.duckdb -f scripts/hiking/trails-check.sql
LOAD spatial;
SET geometry_always_xy = true;
INSTALL duckpgq FROM community; LOAD duckpgq;
SET VARIABLE target = (SELECT target FROM build) || '/trails';
CREATE OR REPLACE TEMP MACRO built(name) AS TABLE FROM read_parquet(getvariable('target') || '/' || name || '.parquet');
-- The lists of steps added up again, as the page does it (web/js/kits/routes/wider.js).
CREATE OR REPLACE TEMP MACRO summed(steps) AS [list_sum(steps[:i]) FOR i IN range(1, len(steps) + 1)];
CREATE OR REPLACE TEMP TABLE read_back AS
SELECT id, a, b, length_m, category, surface, routes, cuts, len(cuts) + 1 AS parts,
       [h / 10 FOR h IN summed(dh)] AS heights,
       ST_MakeLine([ST_Point(list_sum(dx[:i]) / 1e6, list_sum(dy[:i]) / 1e6) FOR i IN range(1, len(dx) + 1)]) AS geometry
FROM built('cell-*');

-- How much of the network hangs together: the junctions of its largest part.
SET active_grammar_extensions = ['duckpgq'];
CREATE OR REPLACE TEMP TABLE knot AS SELECT id FROM trail_junction;
CREATE OR REPLACE TEMP TABLE span AS SELECT a, b FROM built('links');
CREATE OR REPLACE PROPERTY GRAPH trail_net
  VERTEX TABLES (knot)
  EDGE TABLES (span SOURCE KEY (a) REFERENCES knot (id) DESTINATION KEY (b) REFERENCES knot (id));
CREATE OR REPLACE TEMP TABLE part AS
SELECT componentId AS part, count(*) AS junctions FROM weakly_connected_component('trail_net', 'knot', 'span') GROUP BY ALL;
DROP PROPERTY GRAPH trail_net;

SELECT what, found, at_least,
       CASE WHEN found >= at_least THEN 'ok'
            ELSE error(format('{}: found {}, expected at least {}', what, found, at_least)) END AS verdict
FROM (VALUES
  ('trails read',                         (SELECT count(*) FROM trail_way), 300000),
  ('kilometres of trail',                 (SELECT round(sum(length_m) / 1000)::INTEGER FROM trail_edge), 60000),
  -- a category that the page has no name and no colour for stops the build
  ('trails of a category that is known',  (SELECT count(*) FROM trail_way WHERE category IN (1, 2, 3)), (SELECT count(*) FROM trail_way)),
  ('edges',                               (SELECT count(*) FROM built('links')), 100000),
  -- a hike keeps to the categories its hiker accepts by what the list of edges says of each
  ('edges of a category that is known',   (SELECT count(*) FROM built('links') l JOIN trail_edge e USING (id) WHERE l.category = e.category AND l.category IN (1, 2, 3)), (SELECT count(*) FROM trail_edge)),
  -- counted with FILTER: DuckDB 2.0.1 loses rows to a WHERE on a function of a stored column of type GEOMETRY('EPSG:2056')
  ('edges that are one line',             (SELECT count(*) FILTER (ST_GeometryType(geom) = 'LINESTRING') FROM trail_edge), (SELECT count(*) FROM trail_edge)),
  ('edges read back as one line',         (SELECT count(*) FILTER (ST_GeometryType(geometry) = 'LINESTRING' AND NOT ST_IsEmpty(geometry)) FROM read_back), (SELECT count(*) FROM trail_edge)),
  ('edges that end at junctions',         (SELECT count(*) FROM built('links') l JOIN trail_junction a ON a.id = l.a JOIN trail_junction b ON b.id = l.b), (SELECT count(*) FROM trail_edge)),
  -- the page numbers the stops inside an edge 1,000,000 + edge * 1000 + piece (graph.sql)
  ('edges of fewer than 1000 pieces',     (SELECT count(*) FROM built('links') WHERE parts BETWEEN 1 AND 999), (SELECT count(*) FROM trail_edge)),
  ('junctions numbered under a million',  (SELECT count(*) FROM trail_junction WHERE id < 1000000), (SELECT count(*) FROM trail_junction)),
  ('edges in the cells'' files',          (SELECT count(*) FROM read_back), (SELECT count(*) FROM trail_edge)),
  ('edges in the cell the list says',     (SELECT count(*) FROM built('links') l JOIN built('cells') c USING (cell)), (SELECT count(*) FROM trail_edge)),
  ('cells',                               (SELECT count(*) FROM built('cells')), 100),
  ('edges inside their cell''s box',      (SELECT count(*) FROM read_back r JOIN built('links') l USING (id) JOIN built('cells') c USING (cell)
                                           WHERE ST_XMin(r.geometry) >= c.west AND ST_XMax(r.geometry) <= c.east AND ST_YMin(r.geometry) >= c.south AND ST_YMax(r.geometry) <= c.north),
                                          (SELECT count(*) FROM trail_edge)),
  -- what the page adds up again is what was written
  ('lines read back as they were built',  (SELECT count(*) FROM read_back r JOIN trail_edge e USING (id) WHERE ST_Equals(r.geometry, e.geometry)), (SELECT count(*) FROM trail_edge)),
  ('heights read back as they were built', (SELECT count(*) FROM read_back r JOIN trail_profile p ON p.edge_id = r.id
                                            WHERE len(r.heights) = len(p.heights) AND abs(r.heights[1] - p.heights[1]) < 0.06 AND abs(r.heights[-1] - p.heights[-1]) < 0.06),
                                           (SELECT count(*) FROM trail_edge)),
  ('heights along the edges',             (SELECT sum(len(heights))::BIGINT FROM read_back), 2000000),
  ('edges with their pieces'' marks in order', (SELECT count(*) FROM read_back r JOIN built('links') l USING (id)
                                                WHERE r.parts = l.parts AND r.cuts = list_sort(r.cuts) AND (len(r.cuts) = 0 OR (r.cuts[1] > 0 AND r.cuts[-1] < 1000000))),
                                               (SELECT count(*) FROM trail_edge)),
  -- the page cuts a piece out of its edge's line, between two marks along it: nearly all must come out as long as they are
  -- said to be. To a tenth: the page's line leaves out corners, and a piece of 100 m of hairpins comes out some metres short.
  ('pieces cut out to their length',      (SELECT count(*) FROM (SELECT r.geometry, r.length_m / r.parts AS length_m, unnest([0] || r.cuts) AS g0, unnest(r.cuts || [1000000]) AS g1 FROM read_back r)
                                           WHERE abs(ST_Length_Spheroid(ST_LineSubstring(geometry, g0 / 1e6, g1 / 1e6)) - length_m) <= greatest(5, 0.1 * length_m)),
                                          (SELECT (0.995 * sum(parts))::BIGINT FROM built('links'))),
  -- the two files were matched by where their lines lie: a new edition that lies elsewhere would match nothing
  ('kilometres of numbered routes with a category of trail', (SELECT round(sum(ST_Length(geom)) / 1000)::INTEGER FROM way WHERE category IS NOT NULL),
                                                              (SELECT (0.9 * sum(ST_Length(geom)) / 1000)::INTEGER FROM way WHERE NOT carried)),
  ('kilometres of trail with a numbered route', (SELECT round(sum(length_m) / 1000)::INTEGER FROM read_back WHERE len(routes) > 0),
                                                (SELECT (0.9 * sum(ST_Length(geom)) / 1000)::INTEGER FROM way WHERE NOT carried)),
  ('routes on trails that are routes',    (SELECT count(*) FROM (SELECT DISTINCT unnest(routes) AS id FROM read_back) JOIN route USING (id)), (SELECT count(*) FROM (SELECT DISTINCT unnest(routes) FROM read_back))),
  -- a hike can only be planned across a network that hangs together
  ('per cent of junctions in one part',   (SELECT (100 * max(junctions) / sum(junctions))::INTEGER FROM part), 95),
  ('files in the list for the page',      (SELECT count(*) FROM read_json(getvariable('target') || '/manifest.json') WHERE bytes > 0 AND len(hash) = 64), (SELECT count(*) + 2 FROM built('cells')))
) AS t(what, found, at_least);
