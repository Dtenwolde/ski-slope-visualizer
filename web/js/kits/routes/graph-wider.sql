-- The wider network of a mode as a graph (wider.js), built from the table `trail_link`:
-- every edge of it with the junctions it joins, the number of pieces it is cut into and
-- its category (scripts/hiking/trails-export.sql). As in graph.sql, the graph's edges are the pieces,
-- with stops between them: piece `seq` of edge `edge_id` ends at stop
-- 1,000,000 + edge_id * 1000 + seq. Every trail can be walked both ways.
--
-- A stop has a number from the start and a place only once the cell it lies in has been
-- read: the lines are not in `trail_link`.
--
-- A way that keeps to the easier categories is found over a graph of its own, a copy of
-- the pieces it may take: routing.js makes one when a visitor first asks for it.
-- Needs DuckPGQ loaded and, in an earlier statement of its own,
--   SET active_grammar_extensions = ['duckpgq'];
CREATE OR REPLACE TABLE unit AS
WITH cut AS (
  SELECT id AS edge_id, unnest(range(1, parts + 1))::INTEGER AS seq, parts, a, b, category FROM trail_link),
ends AS (
  SELECT edge_id, seq, category,
         CASE WHEN seq = 1     THEN a ELSE 1000000 + edge_id * 1000 + seq - 1 END AS lo,
         CASE WHEN seq = parts THEN b ELSE 1000000 + edge_id * 1000 + seq     END AS hi
  FROM cut)
SELECT lo AS src, hi AS dst, edge_id, seq, true AS forward, category FROM ends
UNION ALL
SELECT hi, lo, edge_id, seq, false, category FROM ends;

CREATE OR REPLACE TABLE stop AS
SELECT id, NULL::DOUBLE AS lon, NULL::DOUBLE AS lat, NULL::INTEGER AS ele_m
FROM (SELECT a AS id FROM trail_link UNION SELECT b FROM trail_link
      UNION ALL
      SELECT 1000000 + edge_id * 1000 + seq FROM (SELECT id AS edge_id, unnest(range(1, parts)) AS seq FROM trail_link));

CREATE PROPERTY GRAPH net
  VERTEX TABLES (stop)
  EDGE TABLES (
    unit SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL piece
  );
