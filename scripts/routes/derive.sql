-- Makes a network out of the stretches read by prepare.sql: edges between junctions, what
-- rides over each of them, how high they lie, and the short pieces the page colours by
-- gradient and finds its way over. Run from the project root:
--   duckdb data/<mode>.duckdb -f scripts/routes/derive.sql
LOAD spatial;
SET geometry_always_xy = true;
INSTALL duckpgq FROM community; LOAD duckpgq;

-- ---------------------------------------------------------------------------------------
-- Which stretches a stage is ridden over, and which way round. Every part of a stage's
-- shape is one of the stretches, as it lies or turned around.
CREATE OR REPLACE TABLE stage_way AS
WITH part AS (SELECT id AS stage_id, unnest(ST_Dump(geom)).geom AS geom FROM stage)
SELECT p.stage_id, w.id AS way_id, true AS forward
FROM part p JOIN way w ON ST_AsWKB(p.geom) = ST_AsWKB(w.geom)
UNION ALL
SELECT p.stage_id, w.id, false
FROM part p JOIN way w ON ST_AsWKB(p.geom) = ST_AsWKB(ST_Reverse(w.geom)) AND ST_AsWKB(w.geom) <> ST_AsWKB(ST_Reverse(w.geom));

-- ---------------------------------------------------------------------------------------
-- Edges. The file cuts the network into stretches of a hundred metres or so. Stretches
-- that follow on from each other with nothing changing between them become one edge: the
-- same surface, the same category of trail, the same stages riding them, as often. An edge
-- ends where a third stretch joins, where the surface or the category changes, and where a
-- stage begins, ends or turns off.
CREATE OR REPLACE TABLE way_sign AS
SELECT w.id AS way_id, w.surface, w.single_trail, w.category,
       coalesce(list({stage: u.stage_id, times: u.times} ORDER BY u.stage_id) FILTER (u.stage_id IS NOT NULL), []) AS stages
FROM way w LEFT JOIN (SELECT way_id, stage_id, count(*) AS times FROM stage_way GROUP BY ALL) u ON u.way_id = w.id
GROUP BY ALL;

CREATE OR REPLACE TABLE way_end AS
SELECT id AS way_id, ST_X(ST_StartPoint(geom)) AS x, ST_Y(ST_StartPoint(geom)) AS y FROM way
UNION ALL SELECT id, ST_X(ST_EndPoint(geom)), ST_Y(ST_EndPoint(geom)) FROM way;

-- Two stretches belong to one edge if they are the only two that meet at a place and are alike.
CREATE OR REPLACE TABLE chain_link AS
WITH met AS (SELECT list(way_id ORDER BY way_id) AS ways FROM way_end GROUP BY x, y HAVING count(*) = 2)
SELECT m.ways[1] AS a, m.ways[2] AS b
FROM met m JOIN way_sign s1 ON s1.way_id = m.ways[1] JOIN way_sign s2 ON s2.way_id = m.ways[2]
WHERE m.ways[1] <> m.ways[2] AND s1.surface = s2.surface AND s1.single_trail = s2.single_trail
  AND s1.category IS NOT DISTINCT FROM s2.category AND s1.stages = s2.stages;
CREATE OR REPLACE TABLE chain_way AS SELECT id FROM way;

-- The edges are what hangs together over those links (DuckPGQ).
SET active_grammar_extensions = ['duckpgq'];
CREATE OR REPLACE PROPERTY GRAPH chains
  VERTEX TABLES (chain_way)
  EDGE TABLES (chain_link SOURCE KEY (a) REFERENCES chain_way (id) DESTINATION KEY (b) REFERENCES chain_way (id));
CREATE OR REPLACE TABLE way_chain AS
SELECT id AS way_id, componentId AS chain FROM weakly_connected_component('chains', 'chain_way', 'chain_link');
DROP PROPERTY GRAPH chains;

-- An edge's line is its stretches joined up; it runs whichever way the joining left it.
CREATE OR REPLACE TABLE edge AS
WITH merged AS (
  SELECT c.chain, min(w.id) AS first_way, count(*) AS ways, ST_LineMerge(ST_Collect(list(w.geom ORDER BY w.id))) AS geom,
         any_value(s.surface) AS surface, any_value(s.single_trail) AS single_trail, any_value(s.category) AS category
  FROM way_chain c JOIN way w ON w.id = c.way_id JOIN way_sign s ON s.way_id = w.id
  GROUP BY c.chain)
SELECT row_number() OVER (ORDER BY first_way)::INTEGER AS id, chain, ways, geom, ST_Length(geom) AS length_m, surface, single_trail, category
FROM merged;

-- Junctions: where edges end. Ends that lie within a decimetre are one junction (the file
-- has a few dozen that miss each other by less than a millimetre).
CREATE OR REPLACE TABLE junction AS
SELECT row_number() OVER (ORDER BY kx, ky)::INTEGER AS id, kx, ky, avg(x) AS x, avg(y) AS y, avg(z) AS z
FROM (SELECT round(ST_X(p), 1) AS kx, round(ST_Y(p), 1) AS ky, ST_X(p) AS x, ST_Y(p) AS y, ST_Z(p) AS z
      FROM (SELECT ST_StartPoint(geom) AS p FROM edge UNION ALL SELECT ST_EndPoint(geom) FROM edge))
GROUP BY kx, ky;
ALTER TABLE edge ADD COLUMN a INTEGER;
ALTER TABLE edge ADD COLUMN b INTEGER;
UPDATE edge SET
  a = (SELECT id FROM junction j WHERE j.kx = round(ST_X(ST_StartPoint(geom)), 1) AND j.ky = round(ST_Y(ST_StartPoint(geom)), 1)),
  b = (SELECT id FROM junction j WHERE j.kx = round(ST_X(ST_EndPoint(geom)), 1) AND j.ky = round(ST_Y(ST_EndPoint(geom)), 1));

-- Which way round a stage rides an edge: the way it rides the edge's stretches, against
-- the way those lie in the edge. A stage that goes up a dead end and comes back rides the
-- edge both ways, and has two rows.
CREATE OR REPLACE TABLE edge_way AS
SELECT e.id AS edge_id, w.id AS way_id,
       ST_LineLocatePoint(ST_Force2D(e.geom), ST_Force2D(ST_LineInterpolatePoint(w.geom, 0.25)))
     < ST_LineLocatePoint(ST_Force2D(e.geom), ST_Force2D(ST_LineInterpolatePoint(w.geom, 0.75))) AS forward
FROM edge e JOIN way_chain c ON c.chain = e.chain JOIN way w ON w.id = c.way_id;
CREATE OR REPLACE TABLE stage_edge AS
SELECT s.stage_id, w.edge_id, s.forward = w.forward AS forward,
       count(*) / any_value(e.ways) AS times             -- a few stages ride an edge twice the same way round
FROM stage_way s JOIN edge_way w USING (way_id) JOIN edge e ON e.id = w.edge_id
GROUP BY s.stage_id, w.edge_id, s.forward = w.forward;

-- ---------------------------------------------------------------------------------------
-- Heights along an edge, every 25 m or so: evenly spread from its start to its end.
CREATE OR REPLACE TABLE edge_profile AS
SELECT id AS edge_id, [round(ST_Z(ST_LineInterpolatePoint(geom, k / n)), 1) FOR k IN range(0, n + 1)] AS heights
FROM (SELECT id, geom, greatest(1, round(length_m / 25))::INTEGER AS n FROM edge);

-- Metres climbed and dropped along it, in the direction of its line.
ALTER TABLE edge ADD COLUMN up_m DOUBLE;
ALTER TABLE edge ADD COLUMN down_m DOUBLE;
ALTER TABLE edge ADD COLUMN low_m DOUBLE;
ALTER TABLE edge ADD COLUMN high_m DOUBLE;
UPDATE edge SET up_m = p.up_m, down_m = p.down_m, low_m = p.low_m, high_m = p.high_m
FROM (SELECT edge_id, list_min(heights) AS low_m, list_max(heights) AS high_m,
             list_sum([greatest(heights[i + 1] - heights[i], 0) FOR i IN range(1, len(heights))]) AS up_m,
             list_sum([greatest(heights[i] - heights[i + 1], 0) FOR i IN range(1, len(heights))]) AS down_m
      FROM edge_profile) p
WHERE p.edge_id = edge.id;

-- ---------------------------------------------------------------------------------------
-- What rides over an edge. A stage that is the same out and back is ridden both ways; any
-- other only the way it is signposted. `ways`: which way an edge may be ridden.
CREATE OR REPLACE TABLE edge_use AS
SELECT se.edge_id,
       bool_or(se.forward OR (s.variant = 'both' AND NOT r.one_way)) AS forward,
       bool_or(NOT se.forward OR (s.variant = 'both' AND NOT r.one_way)) AS backward,
       min(class_number(r.class)) AS class,
       list(DISTINCT r.id ORDER BY r.id) AS routes
FROM stage_edge se JOIN stage s ON s.id = se.stage_id JOIN route r ON r.id = s.route_id
GROUP BY se.edge_id;

-- ---------------------------------------------------------------------------------------
-- Pieces: an edge cut evenly into lengths of about 200 m. The page colours them by their
-- gradient, and finds its way from one end of a piece to the next (web/js/kits/routes/).
CREATE OR REPLACE TABLE piece AS
WITH cut AS (
  SELECT e.id AS edge_id, e.a, e.b, e.geom, e.length_m, greatest(1, round(e.length_m / 200))::INTEGER AS parts, unnest(range(1, greatest(1, round(e.length_m / 200))::INTEGER + 1)) AS seq
  FROM edge e)
SELECT edge_id, seq::INTEGER AS seq, parts,
       (seq - 1) / parts AS f0, seq / parts AS f1,
       length_m / parts AS length_m,
       round(ST_Z(ST_LineInterpolatePoint(geom, (seq - 1) / parts)), 1) AS z0,
       round(ST_Z(ST_LineInterpolatePoint(geom, seq / parts)), 1) AS z1
FROM cut;

-- ---------------------------------------------------------------------------------------
-- Lines for the page: longitude and latitude, without heights, and with the points left
-- out that a line can do without at the scale of a map (2 m to either side).
CREATE OR REPLACE MACRO wgs84(g) AS ST_Transform(g, 'EPSG:2056', 'EPSG:4326');
ALTER TABLE edge ADD COLUMN geometry GEOMETRY;
UPDATE edge SET geometry = ST_ReducePrecision(wgs84(ST_SimplifyPreserveTopology(ST_Force2D(geom), 2)), 0.000001);

-- Where along that line a piece begins and ends, in millionths of the line. (A fraction
-- of a line in degrees is not the same fraction of it in metres.)
ALTER TABLE piece ADD COLUMN g0 INTEGER;
ALTER TABLE piece ADD COLUMN g1 INTEGER;
UPDATE piece SET
  g0 = CASE WHEN piece.seq = 1 THEN 0 ELSE round(1e6 * ST_LineLocatePoint(e.geometry, wgs84(ST_Force2D(ST_LineInterpolatePoint(e.geom, piece.f0))))) END,
  g1 = CASE WHEN piece.seq = piece.parts THEN 1000000 ELSE round(1e6 * ST_LineLocatePoint(e.geometry, wgs84(ST_Force2D(ST_LineInterpolatePoint(e.geom, piece.f1))))) END
FROM edge e WHERE e.id = piece.edge_id;

-- Junctions, for the page. (It works out for itself where the pieces inside an edge meet.)
CREATE OR REPLACE TABLE stop AS
SELECT id, ST_X(p) AS lon, ST_Y(p) AS lat, round(z)::INTEGER AS ele_m
FROM (SELECT id, wgs84(ST_Point(x, y)) AS p, z FROM junction);

-- ---------------------------------------------------------------------------------------
-- What a stage and a route are made of, added up over their edges.
CREATE OR REPLACE TABLE stage_made AS
SELECT se.stage_id,
       sum(se.times * e.length_m) AS length_m,
       coalesce(sum(se.times * e.length_m) FILTER (e.surface = 'paved'), 0) AS paved_m,
       coalesce(sum(se.times * e.length_m) FILTER (e.surface = 'unpaved'), 0) AS unpaved_m,
       coalesce(sum(se.times * e.length_m) FILTER (e.surface NOT IN ('paved', 'unpaved', 'unknown')), 0) AS carried_m,
       coalesce(sum(se.times * e.length_m) FILTER (e.single_trail), 0) AS single_trail_m,
       -- climbed and dropped where it is ridden; a train or a cable car does not count
       sum(CASE WHEN e.surface IN ('paved', 'unpaved', 'unknown') THEN se.times * CASE WHEN se.forward THEN e.up_m ELSE e.down_m END ELSE 0 END) AS up_m,
       sum(CASE WHEN e.surface IN ('paved', 'unpaved', 'unknown') THEN se.times * CASE WHEN se.forward THEN e.down_m ELSE e.up_m END ELSE 0 END) AS down_m,
       min(e.low_m) AS low_m, max(e.high_m) AS high_m,
       ST_Extent(ST_Collect(list(e.geometry))) AS box
FROM stage_edge se JOIN edge e ON e.id = se.edge_id
GROUP BY se.stage_id;

-- A route out: its stages that are 'out' or 'both'. The way back is not added up: where it
-- differs, it differs by a few streets. Its length and its climb are its stages' own
-- numbers added up: the number the file gives for a route with two arms is that of one arm.
CREATE OR REPLACE TABLE route_made AS
SELECT s.route_id, count(*) AS stages,
       sum(s.km) AS km, sum(s.ascent_m) AS ascent_m, sum(s.descent_m) AS descent_m,
       sum(m.length_m) AS length_m, sum(m.paved_m) AS paved_m, sum(m.unpaved_m) AS unpaved_m, sum(m.carried_m) AS carried_m,
       sum(m.single_trail_m) AS single_trail_m, sum(m.up_m) AS up_m, sum(m.down_m) AS down_m, min(m.low_m) AS low_m, max(m.high_m) AS high_m,
       min(ST_XMin(m.box)) AS west, min(ST_YMin(m.box)) AS south, max(ST_XMax(m.box)) AS east, max(ST_YMax(m.box)) AS north
FROM stage s JOIN stage_made m ON m.stage_id = s.id
WHERE s.variant <> 'back'
GROUP BY s.route_id;

-- ---------------------------------------------------------------------------------------
-- Places: where stages begin and end, by the names the stages give them. A stage begins
-- at the one junction it leaves more often than it reaches. A round trip has no such
-- junction and says nothing of where its place lies.
CREATE OR REPLACE TABLE stage_end AS
WITH met AS (
  SELECT se.stage_id, CASE WHEN se.forward THEN e.a ELSE e.b END AS junction, 1 AS leaves FROM stage_edge se JOIN edge e ON e.id = se.edge_id
  UNION ALL
  SELECT se.stage_id, CASE WHEN se.forward THEN e.b ELSE e.a END, -1 FROM stage_edge se JOIN edge e ON e.id = se.edge_id),
balance AS (SELECT stage_id, junction, sum(leaves) AS leaves FROM met GROUP BY ALL HAVING sum(leaves) <> 0)
SELECT stage_id,
       CASE WHEN count(*) FILTER (leaves = 1) = 1 AND count(*) = 2 THEN min(junction) FILTER (leaves = 1) END AS start,
       CASE WHEN count(*) FILTER (leaves = -1) = 1 AND count(*) = 2 THEN min(junction) FILTER (leaves = -1) END AS finish
FROM balance GROUP BY stage_id;

-- The way back runs from the stage's end to its beginning.
CREATE OR REPLACE TABLE place AS
WITH named AS (
  SELECT CASE WHEN s.variant = 'back' THEN s.to_place ELSE s.from_place END AS name, e.start AS junction
  FROM stage s JOIN stage_end e ON e.stage_id = s.id WHERE e.start IS NOT NULL
  UNION ALL
  SELECT CASE WHEN s.variant = 'back' THEN s.from_place ELSE s.to_place END, e.finish
  FROM stage s JOIN stage_end e ON e.stage_id = s.id WHERE e.finish IS NOT NULL),
-- one name, several junctions: the ends of stages that meet in a town lie a street apart
spot AS (
  SELECT n.name, round(j.x / 2000) AS cx, round(j.y / 2000) AS cy, avg(j.x) AS x, avg(j.y) AS y, avg(j.z) AS z, count(*) AS stages
  FROM named n JOIN junction j ON j.id = n.junction
  WHERE n.name IS NOT NULL AND trim(n.name) <> ''
  GROUP BY ALL)
SELECT name, ST_X(p) AS lon, ST_Y(p) AS lat, round(z)::INTEGER AS ele_m, stages
FROM (SELECT name, wgs84(ST_Point(x, y)) AS p, z, stages, row_number() OVER (PARTITION BY name ORDER BY stages DESC, x, y) AS best FROM spot)
WHERE best = 1;
