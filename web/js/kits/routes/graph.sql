-- The network as a graph, built from the tables `edge`, `piece` and `junction` (see
-- scripts/routes/derive.sql). The page runs this file in the browser;
-- scripts/routes/route-check.sh runs it in the DuckDB CLI.
-- Needs DuckPGQ loaded and, in an earlier statement of its own,
--   SET active_grammar_extensions = ['duckpgq'];
--
-- ANY SHORTEST counts edges. So that the shortest path is also the shortest in metres, the
-- graph's edges are the pieces of about 200 m that every stretch of the network is cut
-- into, with stops between them that exist only here: piece `seq` of edge `edge_id` ends
-- at stop 1,000,000 + edge_id * 1000 + seq. Distances are therefore good to about 200 m
-- per stretch. A stretch that is signposted one way only is an edge that way only.
CREATE OR REPLACE TABLE unit AS
WITH cut AS (
  SELECT p.edge_id, p.seq, e.ways,
         CASE WHEN p.seq = 1       THEN e.a ELSE 1000000 + p.edge_id * 1000 + p.seq - 1 END AS lo,
         CASE WHEN p.seq = p.parts THEN e.b ELSE 1000000 + p.edge_id * 1000 + p.seq     END AS hi
  FROM piece p JOIN edge e ON e.id = p.edge_id)
SELECT lo AS src, hi AS dst, edge_id, seq, true AS forward FROM cut WHERE ways <> 'backward'
UNION ALL
SELECT hi, lo, edge_id, seq, false FROM cut WHERE ways <> 'forward';

-- Where a way can begin and end: the junctions, and the ends of the pieces between them.
CREATE OR REPLACE TABLE stop AS
SELECT id, lon, lat, ele_m FROM junction
UNION ALL
SELECT 1000000 + edge_id * 1000 + seq, round(ST_X(point), 6), round(ST_Y(point), 6), round(z1)::INTEGER
FROM (SELECT p.edge_id, p.seq, p.z1, ST_LineInterpolatePoint(e.geometry, p.g1 / 1e6) AS point
      FROM piece p JOIN edge e ON e.id = p.edge_id
      WHERE p.seq < p.parts);

CREATE PROPERTY GRAPH net
  VERTEX TABLES (stop)
  EDGE TABLES (
    unit SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL piece
  );
