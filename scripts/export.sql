-- Writes what the web page reads: web/data/*.parquet.
-- Run from the project root, after prepare.sql and derive.sql:
--   duckdb data/ski.duckdb -f scripts/export.sql
LOAD spatial;

-- GEOPARQUET_VERSION 'NONE' writes the geometry as Parquet's own GEOMETRY type and leaves
-- out the GeoParquet "geo" key. DuckDB-WASM with spatial loaded (the v1.5.4 and the v2.0.1
-- builds, December 2026) fails on every file that carries that key: "stoi: no conversion".
-- The files are sorted by ski area, so one area's rows sit together for range requests.
COPY (SELECT * EXCLUDE (geometry, ski_area_ids), ST_Force2D(geometry) AS geometry
      FROM runs ORDER BY ski_area_id, id)
  TO 'web/data/runs.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (SELECT * EXCLUDE (geometry, ski_area_ids), ST_Force2D(geometry) AS geometry
      FROM lifts ORDER BY ski_area_id, id)
  TO 'web/data/lifts.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (SELECT a.* EXCLUDE (geometry), s.* EXCLUDE (ski_area_id)
      FROM ski_areas a LEFT JOIN ski_area_snow s ON s.ski_area_id = a.id
      ORDER BY a.downhill_km DESC)
  TO 'web/data/ski_areas.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM run_profile ORDER BY run_id, seq)
  TO 'web/data/run_profile.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM run_segments ORDER BY ski_area_id, run_id, seq)
  TO 'web/data/run_segments.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (FROM node ORDER BY id)
  TO 'web/data/nodes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM hop ORDER BY id)
  TO 'web/data/hops.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (FROM snow_station ORDER BY code)
  TO 'web/data/snow_stations.parquet' (FORMAT parquet, COMPRESSION zstd);
