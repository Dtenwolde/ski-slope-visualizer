-- Writes the network of every hiking trail as the page reads it: <target>/trails/*.parquet
-- and <target>/trails/manifest.json. The whole of it is some 15 MB, so it is cut up:
--
--   links.parquet        every edge without its line: the junctions it joins, how many
--                        pieces it is cut into, the cell it is in, the category of trail
--                        it is. Enough to find a way across the country, and one that
--                        keeps to the trails a hiker accepts.
--   cells.parquet        the cells, each with the box its edges lie in
--   cell-<cell>.parquet  the edges of one cell with their lines and heights, read when
--                        the map shows that cell or a hike runs through it
--
-- Run from the project root, after trails-derive.sql, into an empty folder (a cell that
-- is no longer there would stay in the list otherwise):
--   rm -rf web/data/hiking/trails && mkdir -p web/data/hiking/trails
--   duckdb data/hiking.duckdb -f scripts/hiking/trails-export.sql
LOAD spatial;
SET VARIABLE target = (SELECT target FROM build) || '/trails';

-- The files are written once a day and read many times: packed as tightly as still
-- writes in seconds.
COPY (SELECT id, a, b, parts::SMALLINT AS parts, cell::SMALLINT AS cell, category::TINYINT AS category FROM trail_edge ORDER BY id)
  TO (getvariable('target') || '/links.parquet') (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, PARQUET_VERSION v2);

COPY (SELECT cell::SMALLINT AS cell, edges::INTEGER AS edges, round(km, 1) AS km,
             floor(west * 1e5) / 1e5 AS west, floor(south * 1e5) / 1e5 AS south, ceil(east * 1e5) / 1e5 AS east, ceil(north * 1e5) / 1e5 AS north
      FROM trail_cell ORDER BY cell)
  TO (getvariable('target') || '/cells.parquet') (FORMAT parquet, COMPRESSION zstd);

-- What a cell's file holds of an edge. Its line and the heights along it are lists of
-- whole numbers, each the step from the one before it (the first from nought): a third
-- smaller than the line as a shape, once packed. The page adds them up again
-- (web/js/kits/routes/wider.sql).
--   dx, dy   the corners of its line, in millionths of a degree of longitude and latitude
--   dh       the heights along it in decimetres, evenly spread from its start to its end
--   cuts     where its pieces meet (trails-derive.sql)
CREATE OR REPLACE MACRO steps(numbers) AS [numbers[i] - CASE WHEN i = 1 THEN 0 ELSE numbers[i - 1] END FOR i IN range(1, len(numbers) + 1)];
CREATE OR REPLACE TABLE trail_export AS
SELECT e.cell, e.id, e.a, e.b, round(e.length_m, 1) AS length_m,
       e.category::TINYINT AS category,                 -- 1 hiking trail, 2 mountain trail, 3 alpine trail
       e.surface, e.routes,                             -- the numbered routes that run over it
       coalesce((SELECT list(DISTINCT class_number(r.class) ORDER BY class_number(r.class))
                 FROM route r WHERE list_contains(e.routes, r.id)), []) AS classes,   -- and of which classes they are
       e.cuts,
       steps([round(h * 10)::INTEGER FOR h IN p.heights]) AS dh,
       steps([round(ST_X(ST_PointN(e.geometry, i::INTEGER)) * 1e6)::INTEGER FOR i IN range(1, ST_NPoints(e.geometry) + 1)]) AS dx,
       steps([round(ST_Y(ST_PointN(e.geometry, i::INTEGER)) * 1e6)::INTEGER FOR i IN range(1, ST_NPoints(e.geometry) + 1)]) AS dy
FROM trail_edge e JOIN trail_profile p ON p.edge_id = e.id;

-- One COPY for each cell: written out as a script, and run.
COPY (SELECT format('COPY (SELECT * EXCLUDE (cell) FROM trail_export WHERE cell = {} ORDER BY id) TO ''{}/cell-{}.parquet'' (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);',
                    cell, getvariable('target'), cell)
      FROM trail_cell ORDER BY cell)
  TO 'data/hiking-trail-cells.sql' (FORMAT csv, HEADER false, QUOTE '', ESCAPE '', DELIMITER E'\t');
.read data/hiking-trail-cells.sql
DROP TABLE trail_export;

-- What the files hold, by a hash of their bytes: see scripts/ski/export.sql.
COPY (SELECT parse_filename(filename) AS file, sha256(content) AS hash, size AS bytes
      FROM read_blob(getvariable('target') || '/*.parquet')
      ORDER BY file)
  TO (getvariable('target') || '/manifest.json') (FORMAT json, ARRAY true);
