#!/bin/sh
# Opens the DuckDB CLI on the routing graph of a mode of signposted routes, built as the
# page builds it (web/js/kits/routes/graph.sql) from the files the page reads, then
# passes on its arguments:
#   scripts/routes/route-check.sh cycling -c "FROM GRAPH_TABLE (net MATCH ...)"
#   scripts/routes/route-check.sh mtb -f some-queries.sql
#   scripts/routes/route-check.sh hiking
# The tables are made the way web/js/kits/routes/tables.js makes them, as far as the graph needs them.
set -eu
cd "$(dirname "$0")/../.."
mode="$1"; shift
data="web/data/$mode"
exec duckdb \
  -c "LOAD spatial; SET geometry_always_xy = true; INSTALL duckpgq FROM community; LOAD duckpgq;
      CREATE TABLE route AS FROM '$data/routes.parquet';
      CREATE TABLE edge AS SELECT *, CASE WHEN surface NOT IN ('paved', 'unpaved', 'unknown') THEN 'carried' WHEN single_trail THEN 'trail' ELSE surface END AS kind FROM '$data/edges.parquet';
      CREATE TABLE piece AS SELECT p.*, count(*) OVER (PARTITION BY p.edge_id) AS parts FROM '$data/pieces.parquet' p;
      CREATE TABLE junction AS FROM '$data/junctions.parquet';
      CREATE TABLE place AS FROM '$data/places.parquet';
      CREATE TABLE profile AS FROM '$data/profiles.parquet';" \
  -c "SET active_grammar_extensions = ['duckpgq'];" \
  -f web/js/kits/routes/graph.sql \
  "$@"
