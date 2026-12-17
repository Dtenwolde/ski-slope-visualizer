-- The tables of a wider network (wider.js), and how a region's file becomes rows of them.
-- The page runs this file in the browser; scripts/hiking/trails-graph.sh runs it in the
-- DuckDB CLI. A region's file is written by scripts/hiking/trails-export.sql.
--
--   trail          the edges of the regions read so far, shaped like `edge` (tables.js)
--   trail_piece    those edges in pieces, shaped like `piece`, without a line of their own
--   trail_profile  the heights along them, shaped like `profile`
CREATE OR REPLACE TABLE trail (
  id INTEGER, a INTEGER, b INTEGER, length_m DOUBLE, surface VARCHAR, single_trail BOOLEAN,
  category INTEGER,                       -- as it is signposted, by the numbers of the mode's categories
  class INTEGER, routes INTEGER[],        -- the highest class among the numbered routes on it, and those routes
  ways VARCHAR, kind VARCHAR, classes INTEGER[], geometry GEOMETRY,
  heights FLOAT[],                        -- along it, evenly spread from its start to its end
  cuts INTEGER[], parts INTEGER,          -- where its pieces meet, in millionths of its line; how many pieces
  cell INTEGER);
CREATE OR REPLACE TABLE trail_piece (
  edge_id INTEGER, seq INTEGER, parts INTEGER, g0 INTEGER, g1 INTEGER, length_m DOUBLE, z0 DOUBLE, z1 DOUBLE, gradient_pct DOUBLE);
CREATE OR REPLACE VIEW trail_profile AS SELECT id AS edge_id, heights FROM trail;

-- The height at a share of the way along heights that are evenly spread.
CREATE OR REPLACE MACRO height_at(heights, share) AS (
  heights[least(floor(share * (len(heights) - 1)), len(heights) - 2)::INTEGER + 1]
  + (share * (len(heights) - 1) - least(floor(share * (len(heights) - 1)), len(heights) - 2))
    * (heights[least(floor(share * (len(heights) - 1)), len(heights) - 2)::INTEGER + 2]
       - heights[least(floor(share * (len(heights) - 1)), len(heights) - 2)::INTEGER + 1]));

-- The edges in a region's file, or in several ("cell-*.parquet"), as rows of `trail`.
-- The file has a line and its heights as lists of steps, each from the one before:
-- added up again here. Which cell it is, is in the file's name.
CREATE OR REPLACE MACRO cell_edges(file) AS TABLE
SELECT c.id, c.a, c.b, c.length_m, c.surface, false AS single_trail, c.category::INTEGER AS category,
       c.classes[1] AS class, c.routes, 'both' AS ways,
       CASE WHEN c.surface NOT IN ('paved', 'unpaved', 'unknown') THEN 'carried' ELSE c.surface END AS kind,
       c.classes,
       ST_MakeLine([ST_Point(list_sum(c.dx[:i]) / 1e6, list_sum(c.dy[:i]) / 1e6) FOR i IN range(1, len(c.dx) + 1)]) AS geometry,
       [list_sum(c.dh[:i]) / 10 FOR i IN range(1, len(c.dh) + 1)]::FLOAT[] AS heights,
       c.cuts, len(c.cuts) + 1 AS parts,
       regexp_extract(c.filename, 'cell-(\d+)', 1)::INTEGER AS cell
FROM read_parquet(file, filename = true) c;

-- The pieces of the edges of some cells, as rows of `trail_piece`.
CREATE OR REPLACE MACRO cell_pieces(cells) AS TABLE
SELECT edge_id, seq, parts, g0, g1, length_m, z0, z1, 100 * (z1 - z0) / length_m AS gradient_pct
FROM (SELECT e.id AS edge_id, e.seq::INTEGER AS seq, e.parts,
             CASE WHEN e.seq = 1 THEN 0 ELSE e.cuts[e.seq - 1] END AS g0,
             CASE WHEN e.seq = e.parts THEN 1000000 ELSE e.cuts[e.seq] END AS g1,
             e.length_m / e.parts AS length_m,
             height_at(e.heights, (e.seq - 1) / e.parts) AS z0, height_at(e.heights, e.seq / e.parts) AS z1
      FROM (SELECT *, unnest(range(1, parts + 1)) AS seq FROM trail WHERE list_contains(cells, cell)) e);

-- Where the stops of some cells lie (graph-wider.sql numbers them): a junction where an
-- edge ends, the stops inside an edge where its pieces meet.
CREATE OR REPLACE MACRO cell_stops(cells) AS TABLE
SELECT id, any_value(lon) AS lon, any_value(lat) AS lat, any_value(ele_m) AS ele_m
FROM (
  SELECT a AS id, ST_X(ST_StartPoint(geometry)) AS lon, ST_Y(ST_StartPoint(geometry)) AS lat, round(heights[1])::INTEGER AS ele_m
  FROM trail WHERE list_contains(cells, cell)
  UNION ALL
  SELECT b, ST_X(ST_EndPoint(geometry)), ST_Y(ST_EndPoint(geometry)), round(heights[-1])::INTEGER
  FROM trail WHERE list_contains(cells, cell)
  UNION ALL
  SELECT 1000000 + edge_id * 1000 + seq, ST_X(point), ST_Y(point), round(z1)::INTEGER
  FROM (SELECT p.edge_id, p.seq, p.z1, ST_LineInterpolatePoint(e.geometry, p.g1 / 1e6) AS point
        FROM trail_piece p JOIN trail e ON e.id = p.edge_id
        WHERE list_contains(cells, e.cell) AND p.seq < p.parts))
GROUP BY id;
