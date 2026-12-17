#!/bin/sh
# Downloads swisstopo's signposted hiking trails (swissTLM3D Wanderwege: every hiking,
# mountain and alpine trail, with heights) from the federal geodata service
# (data.geo.admin.ch; free to use, the source to be named). 200 MB zipped, 390 MB
# unpacked, into a folder of its own. Run from the project root:
#   sh scripts/hiking/fetch.sh
# The numbered hiking routes come with scripts/routes/fetch.sh. swisstopo brings the
# trails out once a year.
set -eu

dir=data/raw/swisstopo-wanderwege
url=https://data.geo.admin.ch/ch.swisstopo.swisstlm3d-wanderwege/swisstlm3d-wanderwege/swisstlm3d-wanderwege_2056_5728.gpkg.zip
file=SWISSTLM3D_WANDERWEGE.gpkg

mkdir -p "$dir"
rm -rf "$dir/new"
# A file that is there already stays until the new one has arrived whole and is unpacked.
# Only the one file that is expected is taken out of the archive, without its folders.
if curl -fSL --retry 3 --retry-delay 10 -o "$dir/trails.zip.part" "$url" \
   && unzip -q -o -j "$dir/trails.zip.part" "$file" -d "$dir/new" \
   && test -s "$dir/new/$file"; then
  mv "$dir/new/$file" "$dir/$file"
  rm -rf "$dir/new" "$dir/trails.zip.part"
else
  rm -rf "$dir/new" "$dir/trails.zip.part"
  exit 1
fi
