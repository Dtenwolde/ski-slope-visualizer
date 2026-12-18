#!/bin/sh
# Downloads the stops of public transport: the Federal Office of Transport's list of every
# station and stop in the country, out of its register of them (DiDok), from the federal
# geodata service (data.geo.admin.ch; free to use, the source to be named: "öV-Haltestellen
# Bundesamt für Verkehr BAV"). 3 MB zipped; the one file of it that is used is 4 MB, in a
# folder of its own. Run from the project root:
#   sh scripts/transit/fetch.sh
# The office brings the list out every week; a stop is added or renamed now and then.
set -eu

dir=data/raw/bav-haltestellen
url=https://data.geo.admin.ch/ch.bav.haltestellen-oev/haltestellen-oev/haltestellen-oev_2056_de.csv.zip
file=Betriebspunkt.csv

mkdir -p "$dir"
rm -rf "$dir/new"
# A file that is there already stays until the new one has arrived whole and is unpacked.
# Only the one file that is expected is taken out of the archive, without its folders.
if curl -fSL --retry 3 --retry-delay 10 -o "$dir/stops.zip.part" "$url" \
   && unzip -q -o -j "$dir/stops.zip.part" "$file" -d "$dir/new" \
   && test -s "$dir/new/$file"; then
  mv "$dir/new/$file" "$dir/$file"
  rm -rf "$dir/new" "$dir/stops.zip.part"
else
  rm -rf "$dir/new" "$dir/stops.zip.part"
  exit 1
fi
