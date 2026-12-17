-- Writes what the ski mode of the web page reads: web/data/ski/*.parquet and web/data/ski/manifest.json.
-- Run from the project root, after prepare.sql and derive.sql:
--   duckdb data/ski.duckdb -f scripts/ski/export.sql
LOAD spatial;

-- GEOPARQUET_VERSION 'NONE' writes the geometry as Parquet's own GEOMETRY type and leaves
-- out the GeoParquet "geo" key. DuckDB-WASM with spatial loaded (the v1.5.4 and the v2.0.1
-- builds, December 2026) fails on every file that carries that key: "stoi: no conversion".
--
-- The page fetches the first four before it shows anything, and the rest behind the first
-- picture. So the downhill runs, which are what it shows first, are a file of their own;
-- and the stretches and the hops go without their shapes, which the page cuts out of the
-- runs' and the lifts' lines (see derive.sql): 0.9 MB instead of 7.2, and 0.6 instead of 3.1.
COPY (SELECT * EXCLUDE (geometry, ski_area_ids, top_first), geometry
      FROM runs WHERE downhill ORDER BY ski_area_id, id)
  TO 'web/data/ski/runs.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (SELECT * EXCLUDE (geometry, ski_area_ids), ST_Force2D(geometry) AS geometry
      FROM lifts ORDER BY ski_area_id, id)
  TO 'web/data/ski/lifts.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (SELECT a.* EXCLUDE (geometry), s.* EXCLUDE (ski_area_id)
      FROM ski_areas a LEFT JOIN ski_area_snow s ON s.ski_area_id = a.id
      ORDER BY a.downhill_km DESC, a.id)
  TO 'web/data/ski/ski_areas.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (FROM snow_station ORDER BY code)
  TO 'web/data/ski/snow_stations.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Behind the first picture: cross-country trails, sledging runs and the like, with the same columns.
COPY (SELECT * EXCLUDE (geometry, ski_area_ids, top_first), geometry
      FROM runs WHERE NOT downhill ORDER BY ski_area_id, id)
  TO 'web/data/ski/runs_other.parquet' (FORMAT parquet, COMPRESSION zstd, GEOPARQUET_VERSION 'NONE');
COPY (FROM node ORDER BY id)
  TO 'web/data/ski/nodes.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * EXCLUDE (geometry) FROM hop ORDER BY id)
  TO 'web/data/ski/hops.parquet' (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT * EXCLUDE (geometry) FROM run_segments ORDER BY ski_area_id, run_id, seq)
  TO 'web/data/ski/run_segments.parquet' (FORMAT parquet, COMPRESSION zstd);
-- The heights along each run as one list per run; the page spreads them into rows again.
COPY (SELECT id AS run_id, elevationProfile.resolution AS step_m, elevationProfile.heights AS heights
      FROM runs_world
      WHERE id IN (SELECT id FROM runs) AND elevationProfile IS NOT NULL
      ORDER BY id)
  TO 'web/data/ski/run_profile.parquet' (FORMAT parquet, COMPRESSION zstd);

-- What the files hold, by a hash of their bytes. GitHub Pages stamps every file with the
-- time of the deploy, so after each daily build a browser would fetch them all again; the
-- page asks for this list instead and keeps a file for as long as its hash stays the same.
COPY (SELECT parse_filename(filename) AS file, sha256(content) AS hash, size AS bytes
      FROM read_blob('web/data/ski/*.parquet')
      ORDER BY file)
  TO 'web/data/ski/manifest.json' (FORMAT json, ARRAY true);
