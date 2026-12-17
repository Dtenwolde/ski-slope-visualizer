#!/bin/sh
# Downloads SchweizMobil's signposted routes from the federal geodata service
# (data.geo.admin.ch, Federal Roads Office FEDRO; free to use, the source to be named).
# Each file goes into a folder of its own. Run from the project root.
#   sh scripts/routes/fetch.sh             all three
#   sh scripts/routes/fetch.sh cycling     "Veloland": the cycling routes
#   sh scripts/routes/fetch.sh mtb         "Mountainbikeland": the mountain bike routes
#   sh scripts/routes/fetch.sh hiking      "Wanderland": the hiking routes
# The files change a few times a year.
set -eu

what=${1:-all}
case $what in
  all|cycling|mtb|hiking) ;;
  *) echo "usage: sh scripts/routes/fetch.sh [cycling|mtb|hiking]" >&2; exit 2 ;;
esac
# A file that is there already stays until the new one has arrived whole.
get() {
  dir=data/raw/astra-$1
  mkdir -p "$dir"
  if curl -fSL --retry 3 --retry-delay 10 -o "$dir/$1_2056.gpkg.part" "https://data.geo.admin.ch/ch.astra.$1/$1/$1_2056.gpkg"; then
    mv "$dir/$1_2056.gpkg.part" "$dir/$1_2056.gpkg"
  else
    rm -f "$dir/$1_2056.gpkg.part"
    return 1
  fi
}
if [ "$what" = all ] || [ "$what" = cycling ]; then get veloland; fi
if [ "$what" = all ] || [ "$what" = mtb ]; then get mountainbikeland; fi
if [ "$what" = all ] || [ "$what" = hiking ]; then get wanderland; fi
