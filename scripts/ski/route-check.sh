#!/bin/sh
# Opens the DuckDB CLI on the routing graph, built exactly as the page builds it
# (web/js/modes/ski/graph.sql), then passes on its arguments:
#   scripts/ski/route-check.sh -c "FROM GRAPH_TABLE (ski MATCH ...)"
#   scripts/ski/route-check.sh -f some-queries.sql
set -eu
cd "$(dirname "$0")/../.."
exec duckdb \
  -c "ATTACH 'data/ski.duckdb' AS built (READ_ONLY); CREATE TABLE node AS FROM built.node; CREATE TABLE hop AS FROM built.hop; DETACH built; LOAD spatial; INSTALL duckpgq FROM community; LOAD duckpgq;" \
  -c "SET active_grammar_extensions = ['duckpgq'];" \
  -f web/js/modes/ski/graph.sql \
  "$@"
