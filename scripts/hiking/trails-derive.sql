-- Makes a network out of swisstopo's hiking trails (trails-prepare.sql): edges between
-- junctions, the numbered routes that run over each, how high they lie, and where the
-- page cuts them into pieces. The page reads this network region by region
-- (trails-export.sql). Run from the project root, after scripts/routes/derive.sql:
--   duckdb data/hiking.duckdb -f scripts/hiking/trails-derive.sql
LOAD spatial;
SET geometry_always_xy = true;
INSTALL duckpgq FROM community; LOAD duckpgq;

-- ---------------------------------------------------------------------------------------
-- Which numbered routes run over a stretch: those found, at each of three points along
-- it, on a stretch of SchweizMobil's that lies there (derive.sql has what runs over those).
CREATE OR REPLACE TABLE trail_way_routes AS
WITH probe AS (
  SELECT t.id, k, ST_Force2D(ST_LineInterpolatePoint(t.geom, k / 4.0)) AS point
  FROM trail_way t, (SELECT unnest([1, 2, 3]) AS k)),
flat AS (SELECT id, ST_Force2D(geom) AS flat FROM way WHERE NOT carried),
near AS (
  SELECT DISTINCT p.id, p.k, c.chain
  FROM probe p JOIN flat f ON ST_DWithin(f.flat, p.point, on_it()) JOIN way_chain c ON c.way_id = f.id),
there AS (
  SELECT DISTINCT n.id, n.k, unnest(u.routes) AS route
  FROM near n JOIN edge e ON e.chain = n.chain JOIN edge_use u ON u.edge_id = e.id)
SELECT id, list(route ORDER BY route) AS routes
FROM (SELECT id, route FROM there GROUP BY id, route HAVING count(*) = 3)
GROUP BY id;

-- ---------------------------------------------------------------------------------------
-- Edges, as in scripts/routes/derive.sql: stretches that follow on from each other with
-- nothing changing between them become one. An edge ends where a third stretch joins, and
-- where the category, the surface or the routes change.
CREATE OR REPLACE TABLE trail_sign AS
SELECT t.id AS way_id, t.category, t.surface, coalesce(r.routes, []) AS routes
FROM trail_way t LEFT JOIN trail_way_routes r USING (id);

CREATE OR REPLACE TABLE trail_end AS
SELECT id AS way_id, ST_X(ST_StartPoint(geom)) AS x, ST_Y(ST_StartPoint(geom)) AS y FROM trail_way
UNION ALL SELECT id, ST_X(ST_EndPoint(geom)), ST_Y(ST_EndPoint(geom)) FROM trail_way;

CREATE OR REPLACE TABLE trail_chain_link AS
WITH met AS (SELECT list(way_id ORDER BY way_id) AS ways FROM trail_end GROUP BY x, y HAVING count(*) = 2)
SELECT m.ways[1] AS a, m.ways[2] AS b
FROM met m JOIN trail_sign s1 ON s1.way_id = m.ways[1] JOIN trail_sign s2 ON s2.way_id = m.ways[2]
WHERE m.ways[1] <> m.ways[2] AND s1.category = s2.category AND s1.surface = s2.surface AND s1.routes = s2.routes;
CREATE OR REPLACE TABLE trail_chain_way AS SELECT id FROM trail_way;

SET active_grammar_extensions = ['duckpgq'];
CREATE OR REPLACE PROPERTY GRAPH trail_chains
  VERTEX TABLES (trail_chain_way)
  EDGE TABLES (trail_chain_link SOURCE KEY (a) REFERENCES trail_chain_way (id) DESTINATION KEY (b) REFERENCES trail_chain_way (id));
CREATE OR REPLACE TABLE trail_way_chain AS
SELECT id AS way_id, componentId AS chain FROM weakly_connected_component('trail_chains', 'trail_chain_way', 'trail_chain_link');
DROP PROPERTY GRAPH trail_chains;

-- The page reads the trails by cells of a grid on the Swiss map: squares of 20 km, named
-- by their south-west corner in units of 20 km, east times 100 plus north. An edge belongs
-- to the cell that its middle lies in.
CREATE OR REPLACE MACRO cell_of(x, y) AS (floor(x / 20000) * 100 + floor(y / 20000))::INTEGER;

-- An edge's line is its stretches joined up. Edges are numbered cell by cell, so that
-- those the page reads together have numbers that follow on.
CREATE OR REPLACE TABLE trail_edge AS
WITH merged AS (
  SELECT c.chain, min(w.id) AS first_way, ST_LineMerge(ST_Collect(list(w.geom ORDER BY w.id))) AS geom,
         any_value(s.category) AS category, any_value(s.surface) AS surface, any_value(s.routes) AS routes
  FROM trail_way_chain c JOIN trail_way w ON w.id = c.way_id JOIN trail_sign s ON s.way_id = w.id
  GROUP BY c.chain),
placed AS (
  SELECT *, ST_Length(geom) AS length_m, ST_LineInterpolatePoint(geom, 0.5) AS middle FROM merged)
SELECT row_number() OVER (ORDER BY cell_of(ST_X(middle), ST_Y(middle)), first_way)::INTEGER AS id,
       cell_of(ST_X(middle), ST_Y(middle)) AS cell, geom, length_m, category, surface, routes,
       (SELECT min(class_number(r.class)) FROM route r WHERE list_contains(routes, r.id)) AS class
FROM placed;

-- Junctions: where edges end; ends within a decimetre are one. Numbered cell by cell too.
CREATE OR REPLACE TABLE trail_junction AS
SELECT row_number() OVER (ORDER BY cell_of(avg(x), avg(y)), kx, ky)::INTEGER AS id, kx, ky, avg(x) AS x, avg(y) AS y, avg(z) AS z
FROM (SELECT round(ST_X(p), 1) AS kx, round(ST_Y(p), 1) AS ky, ST_X(p) AS x, ST_Y(p) AS y, ST_Z(p) AS z
      FROM (SELECT ST_StartPoint(geom) AS p FROM trail_edge UNION ALL SELECT ST_EndPoint(geom) FROM trail_edge))
GROUP BY kx, ky;
ALTER TABLE trail_edge ADD COLUMN a INTEGER;
ALTER TABLE trail_edge ADD COLUMN b INTEGER;
UPDATE trail_edge SET a = j.id FROM trail_junction j
WHERE j.kx = round(ST_X(ST_StartPoint(geom)), 1) AND j.ky = round(ST_Y(ST_StartPoint(geom)), 1);
UPDATE trail_edge SET b = j.id FROM trail_junction j
WHERE j.kx = round(ST_X(ST_EndPoint(geom)), 1) AND j.ky = round(ST_Y(ST_EndPoint(geom)), 1);

-- ---------------------------------------------------------------------------------------
-- Pieces. The page finds its way by counting pieces (web/js/kits/routes/graph.sql), so
-- the shorter they are, the nearer the fewest pieces come to the fewest metres. With
-- pieces of 100 m, a hike of 30 km comes out 0.3 % longer than the shortest there is, on
-- average; with the 200 m of the routes' own network, 1.6 %: this network has many short
-- edges, and every edge is at least one piece. A loop is two, to have a stop of its own.
ALTER TABLE trail_edge ADD COLUMN parts INTEGER;
UPDATE trail_edge SET parts = greatest(CASE WHEN a = b THEN 2 ELSE 1 END, round(length_m / 100)::INTEGER);

-- Heights along an edge, every 25 m or so: evenly spread from its start to its end.
CREATE OR REPLACE TABLE trail_profile AS
SELECT id AS edge_id, [round(ST_Z(ST_LineInterpolatePoint(geom, k / n)), 1) FOR k IN range(0, n + 1)] AS heights
FROM (SELECT id, geom, greatest(1, round(length_m / 25))::INTEGER AS n FROM trail_edge);

-- Lines for the page, as in scripts/routes/derive.sql: longitude and latitude, without
-- heights, without the points a line can do without at the scale of a map.
ALTER TABLE trail_edge ADD COLUMN geometry GEOMETRY;
UPDATE trail_edge SET geometry = ST_ReducePrecision(wgs84(ST_SimplifyPreserveTopology(ST_Force2D(geom), 2)), 0.000001);

-- Where along that line the pieces meet, in millionths of the line: one mark fewer than
-- there are pieces. A line that passes the same place twice can have a mark found at the
-- wrong passing; such a line is cut by shares of its length in degrees instead.
ALTER TABLE trail_edge ADD COLUMN cuts INTEGER[];
UPDATE trail_edge SET cuts = found.cuts
FROM (SELECT id, [round(1e6 * ST_LineLocatePoint(geometry, wgs84(ST_Force2D(ST_LineInterpolatePoint(geom, k / parts))))::DOUBLE)::INTEGER
                 FOR k IN range(1, parts)] AS cuts
      FROM trail_edge) found
WHERE found.id = trail_edge.id;
UPDATE trail_edge SET cuts = [round(1e6 * k / parts)::INTEGER FOR k IN range(1, parts)]
WHERE cuts <> list_sort(cuts) OR len(list_distinct(cuts)) <> len(cuts) OR list_contains(cuts, 0) OR list_contains(cuts, 1000000);

-- ---------------------------------------------------------------------------------------
-- The cells, each with the box its edges lie in: an edge may reach out of its cell's square.
CREATE OR REPLACE TABLE trail_cell AS
SELECT cell, count(*) AS edges, sum(length_m) / 1000 AS km,
       min(ST_XMin(geometry)) AS west, min(ST_YMin(geometry)) AS south, max(ST_XMax(geometry)) AS east, max(ST_YMax(geometry)) AS north
FROM trail_edge GROUP BY cell;
