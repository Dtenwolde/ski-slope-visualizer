-- The routing graph, built from the tables `node` and `hop` (see scripts/ski/derive.sql).
-- The page runs this file in the browser; scripts/ski/route-check.sh runs it in the DuckDB CLI.
-- Needs DuckPGQ loaded and, in an earlier statement of its own,
--   SET active_grammar_extensions = ['duckpgq'];
--
-- ANY SHORTEST counts edges. So that the shortest path is also the shortest in metres, a
-- hop becomes one edge per 200 m of its length, with stops in between that exist only here
-- (their ids start at 1,000,000,000). Distances are therefore good to about 200 m per hop.
CREATE OR REPLACE TABLE unit AS
SELECT CASE WHEN j = 1     THEN src ELSE 1000000000 + id * 1000 + j - 1 END AS src,
       CASE WHEN j = parts THEN dst ELSE 1000000000 + id * 1000 + j     END AS dst,
       id AS hop, level
FROM (SELECT *, greatest(1, round(length_m / 200))::INTEGER AS parts FROM hop),
     unnest(range(1, parts + 1)) AS t(j);

CREATE OR REPLACE TABLE stop AS
SELECT src AS id FROM unit UNION SELECT dst FROM unit UNION SELECT id FROM node;

-- The published DuckPGQ build has no WHERE inside a repeated edge and no weighted
-- shortest path, so what a skier accepts is chosen by the edge label: one table per tier.
CREATE OR REPLACE TABLE unit_blue  AS SELECT src, dst, hop FROM unit WHERE level <= 1;
CREATE OR REPLACE TABLE unit_red   AS SELECT src, dst, hop FROM unit WHERE level <= 2;
CREATE OR REPLACE TABLE unit_black AS SELECT src, dst, hop FROM unit WHERE level <= 3;
CREATE OR REPLACE TABLE unit_any   AS SELECT src, dst, hop FROM unit WHERE level <= 4;
CREATE OR REPLACE TABLE unit_ride  AS SELECT src, dst, hop FROM unit;

CREATE PROPERTY GRAPH ski
  VERTEX TABLES (stop)
  EDGE TABLES (
    unit_blue  SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL blue,
    unit_red   SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL red,
    unit_black SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL black,
    unit_any   SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL any_run,
    unit_ride  SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL ride
  );
