#!/bin/sh
# Opens the DuckDB CLI on the graph of every hiking trail, built as the page builds it
# (web/js/kits/routes/wider.sql, graph-wider.sql) from the files the page reads, then
# passes on its arguments:
#   scripts/hiking/trails-graph.sh -c "FROM GRAPH_TABLE (net MATCH ...)"
#   scripts/hiking/trails-graph.sh -f some-queries.sql
#   scripts/hiking/trails-graph.sh
# The page reads the trails region by region; here every region is read, so every stop
# has its place. For the numbered routes' own graph: scripts/routes/route-check.sh hiking.
set -eu
cd "$(dirname "$0")/../.."
data=web/data/hiking
exec duckdb \
  -c "LOAD spatial; SET geometry_always_xy = true; INSTALL duckpgq FROM community; LOAD duckpgq;
      CREATE TABLE route AS FROM '$data/routes.parquet';
      CREATE TABLE place AS FROM '$data/places.parquet';
      CREATE TABLE trail_cell AS FROM '$data/trails/cells.parquet';
      CREATE TABLE trail_link AS SELECT id, a, b, parts::INTEGER AS parts, cell::INTEGER AS cell, category FROM '$data/trails/links.parquet';" \
  -f web/js/kits/routes/wider.sql \
  -c "INSERT INTO trail BY NAME FROM cell_edges('$data/trails/cell-*.parquet');
      INSERT INTO trail_piece FROM cell_pieces((SELECT list(cell) FROM trail_cell));" \
  -c "SET active_grammar_extensions = ['duckpgq'];" \
  -f web/js/kits/routes/graph-wider.sql \
  -c "UPDATE stop SET lon = found.lon, lat = found.lat, ele_m = found.ele_m
      FROM cell_stops((SELECT list(cell) FROM trail_cell)) found WHERE found.id = stop.id;
      CREATE TABLE stop_component AS SELECT id, componentId AS component FROM weakly_connected_component('net', 'stop', 'piece');" \
  "$@"
