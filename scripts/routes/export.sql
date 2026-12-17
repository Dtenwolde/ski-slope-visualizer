-- Writes what a mode of signposted routes reads in the page: <target>/*.parquet and
-- <target>/manifest.json. Run from the project root, after prepare.sql and derive.sql:
--   duckdb data/<mode>.duckdb -f scripts/routes/export.sql
LOAD spatial;
SET VARIABLE target = (SELECT target FROM build);
CREATE OR REPLACE MACRO file(name) AS getvariable('target') || '/' || name || '.parquet';

-- The first picture is the network and the list of routes: two files. The rest follows it.
-- GEOPARQUET_VERSION 'NONE': see scripts/ski/export.sql. COMPRESSION_LEVEL 19: the files
-- are written once a day and read many times, and the lines pack two fifths smaller for it.
COPY (SELECT e.id, e.a, e.b, round(e.length_m, 1) AS length_m, e.surface, e.single_trail,
             e.category,                                -- of trail, where the mode knows it (scripts/hiking/trails-prepare.sql)
             u.class,                                   -- 1 national, 2 regional, 3 local, 4 barrier-free; none: on no route
             coalesce(u.routes, []) AS routes,
             CASE WHEN u.forward AND NOT u.backward THEN 'forward' WHEN u.backward AND NOT u.forward THEN 'backward' ELSE 'both' END AS ways,
             round(e.up_m)::INTEGER AS up_m, round(e.down_m)::INTEGER AS down_m, round(e.low_m)::INTEGER AS low_m, round(e.high_m)::INTEGER AS high_m,
             e.geometry
      FROM edge e LEFT JOIN edge_use u ON u.edge_id = e.id
      ORDER BY e.id)
  TO (file('edges')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19, GEOPARQUET_VERSION 'NONE');

COPY (SELECT r.id, r.name, r.class, r.from_place, r.to_place, r.fitness, r.technique, r.one_way, r.back_differs,
             m.stages, m.km, m.ascent_m, m.descent_m,
             round(m.paved_m / 1000, 1) AS paved_km, round(m.unpaved_m / 1000, 1) AS unpaved_km, round(m.carried_m / 1000, 1) AS carried_km,
             round(m.single_trail_m / 1000, 1) AS single_trail_km, round(m.low_m)::INTEGER AS low_m, round(m.high_m)::INTEGER AS high_m,
             round(m.west, 5) AS west, round(m.south, 5) AS south, round(m.east, 5) AS east, round(m.north, 5) AS north
      FROM route r JOIN route_made m ON m.route_id = r.id
      ORDER BY r.id)
  TO (file('routes')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);

COPY (SELECT s.id, s.route_id, s.nr, s.variant, s.from_place, s.to_place, s.km, s.ascent_m, s.descent_m, s.fitness, s.technique,
             round(s.hours_out, 2) AS hours_out, round(s.hours_back, 2) AS hours_back,   -- of walking, where the file says
             round(m.paved_m / 1000, 1) AS paved_km, round(m.unpaved_m / 1000, 1) AS unpaved_km, round(m.carried_m / 1000, 1) AS carried_km,
             round(m.single_trail_m / 1000, 1) AS single_trail_km, round(m.low_m)::INTEGER AS low_m, round(m.high_m)::INTEGER AS high_m,
             e.start, e.finish                          -- the stops it begins and ends at; none for a round trip
      FROM stage s JOIN stage_made m ON m.stage_id = s.id LEFT JOIN stage_end e ON e.stage_id = s.id
      ORDER BY s.id)
  TO (file('stages')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);
COPY (SELECT stage_id, edge_id, forward, times::INTEGER AS times FROM stage_edge ORDER BY stage_id, edge_id, forward)
  TO (file('stage_edges')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);

COPY (SELECT edge_id, seq, g0, g1, round(length_m, 1) AS length_m, z0::FLOAT AS z0, z1::FLOAT AS z1 FROM piece ORDER BY edge_id, seq)
  TO (file('pieces')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);
COPY (SELECT id, round(lon, 6) AS lon, round(lat, 6) AS lat, ele_m FROM stop ORDER BY id)
  TO (file('junctions')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);
-- The heights along each edge as one list per edge, evenly spread from its start to its end.
COPY (SELECT edge_id, heights::FLOAT[] AS heights FROM edge_profile ORDER BY edge_id)
  TO (file('profiles')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);
COPY (SELECT name, round(lon, 5) AS lon, round(lat, 5) AS lat, ele_m, stages::INTEGER AS stages FROM place ORDER BY name)
  TO (file('places')) (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);

-- What the files hold, by a hash of their bytes: see scripts/ski/export.sql.
COPY (SELECT parse_filename(filename) AS file, sha256(content) AS hash, size AS bytes
      FROM read_blob(getvariable('target') || '/*.parquet')
      ORDER BY file)
  TO (getvariable('target') || '/manifest.json') (FORMAT json, ARRAY true);
