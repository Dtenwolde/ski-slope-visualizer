#!/bin/sh
# Downloads the raw data. Each file goes into a folder of its own. Run from the project root.
#   sh scripts/ski/fetch.sh              everything
#   sh scripts/ski/fetch.sh openskimap   the runs, lifts and ski areas only
#   sh scripts/ski/fetch.sh slf          the measured snow depths only
set -eu

what=${1:-all}
case $what in
  all|openskimap|slf) ;;
  *) echo "usage: sh scripts/ski/fetch.sh [openskimap|slf]" >&2; exit 2 ;;
esac
get() { curl -fSL --compressed --retry 3 --retry-delay 10 -o "$1" "$2"; }

# OpenSkiMap's dumps: about 1 GB unpacked, rebuilt daily from OpenStreetMap.
if [ "$what" != slf ]; then
  base=https://tiles.openskimap.org/geojson
  for pair in runs:runs.geojson areas:ski_areas.geojson lifts:lifts.geojson; do
    dir=data/raw/openskimap-${pair%%:*}
    file=${pair#*:}
    mkdir -p "$dir"
    get "$dir/$file" "$base/$file"
  done
fi

# Measured snow depths: WSL Institute for Snow and Avalanche Research SLF (CC BY 4.0).
# The service does not allow a browser on another site to read it, so the page shows the
# values of the day this script ran.
if [ "$what" != openskimap ]; then
  slf=https://measurement-api.slf.ch/public/api/imis
  mkdir -p data/raw/slf-stations data/raw/slf-daily-snow
  get data/raw/slf-stations/stations.json "$slf/stations"
  get data/raw/slf-daily-snow/daily-snow.json "$slf/daily-snow"
fi
