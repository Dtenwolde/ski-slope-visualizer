# Swiss slopes and trails

Switzerland's ski runs, cycling routes, mountain bike routes and hiking trails on one 3D
map. It opens on the ski runs: every run, lift and ski area, with the areas that reach
across the border shown whole. A switch above the panel opens the same map for the
summer: SchweizMobil's signposted cycling, mountain bike and hiking routes, and every
signposted hiking trail of the country.

**[dtenwolde.github.io/ski-slope-visualizer](https://dtenwolde.github.io/ski-slope-visualizer/)**

[![Ski runs around Zermatt on a map of the mountains, coloured by difficulty](web/preview.jpg)](https://dtenwolde.github.io/ski-slope-visualizer/)

## What it does

- **Ski areas**: a sortable table with kilometres of runs, forecast snow and measured snow
  depth; for each area a five-day forecast, the freezing level and today's avalanche danger.
- **Runs**: coloured by difficulty, by gradient along the run, by the way they face, or by
  how the sun strikes them at an hour of your choosing. A click gives a run's length,
  drop and elevation profile. Itineraries carry what the avalanche bulletin says for
  where they lie.
- **Routes**: from lift to lift through as many stops as you like, on the runs you accept
  (blue only, up to red, up to black, itineraries too). A stop is dragged to another
  place on the map by its pin, and to another place in the order by its grip in the
  list. A route comes with its time, metres of descent, an elevation profile and a GPX
  file; it can start from where you are.
- **Cycling and mountain biking**: the national, regional and local routes in a sortable
  list. A route comes with its stages in both directions, its climb, the surfaces
  along the way, an elevation profile, the weather at its start and at its highest
  point, and a GPX file. The network can be coloured by class of route, by surface or by
  gradient, and a ride can be planned from any place to any other along the signposted
  routes.
- **Hiking**: the same for SchweizMobil's 440 numbered hiking routes, the barrier-free ones
  among them, with the walking time of every stage in each direction. Zoomed in, the map
  shows every signposted trail of the country (67,000 km, of which the numbered routes
  are a sixth), coloured as it is signposted: hiking trail, mountain trail or alpine
  trail. A hike is planned over them, and keeps to what its hiker accepts: hiking trails
  only, mountain trails too (the usual), or alpine trails too. Where there is no way
  within that, it takes the easiest there is and says so.
- **Round trips**: from a start, hikes that come back to it after about so many hours,
  one to eight, to leaf through. Each is a hike like any other: its corners can be
  dragged, and it has its heights, its GPX file and its link.
- **By public transport**: a route, a stage of it and a planned ride or hike name the
  stop nearest to where they start and the one nearest to where they end, with SBB's
  timetable to the first and from the second back to it, and the next connections back.
- **Saved**: a ski route, a planned ride, a hike or a round trip is kept on the device
  with "Save" and listed under the plan, in every mode, to open again later. There is no
  account: the list is in the browser and nowhere else.
- **Three basemaps**: behind "Layers", the map under the lines can be swisstopo's aerial
  photos or its national map instead (the winter edition, with ski routes, while skiing).
  The choice is part of a link and is remembered. Over any of them, the slopes steeper
  than 30° can be shown: where avalanches start.
- **On the mountain**: add the page to a phone's home screen and it opens without a
  connection, with the runs, the lifts, the last forecast and the map of the places you
  have looked at before; in the hiking mode with the trails of the valleys you have
  looked at, and hikes can be planned there. To be sure of a valley, keep it before you
  go: "Keep this area offline", under "Offline" on the map, fetches the map of what is in
  view down to its finest level, with the aerial photos or the national map if one of
  them is chosen, and in the hiking mode the trails. It says how many megabytes that
  takes before it starts: some 10 MB for a village, 35 MB for a valley on a phone, 50 to
  90 MB for one on a large screen. An area kept this way stays until you drop it,
  whatever you look at afterwards; the areas kept are listed there too.

## How it works

There is no server. A build turns open data into a handful of Parquet files, GitHub
Pages serves them, and the page queries them with [DuckDB-WASM](https://github.com/duckdb/duckdb-wasm):

| Step | Where | What |
|---|---|---|
| Fetch | `scripts/ski/fetch.sh` | OpenSkiMap's GeoJSON dumps (about 1 GB) and SLF's measured snow depths |
| Build | `scripts/ski/prepare.sql`, `derive.sql` | DuckDB with the spatial extension: Swiss runs and lifts, gradient stretch by stretch, the routing graph, the nearest snow station |
| Export | `scripts/ski/export.sql` | `web/data/ski/*.parquet` (about 9 MB) and a list of their hashes |
| Check | `scripts/ski/check.sql` | Fails the build when a file looks broken, so that yesterday's page stays up |
| Page | `web/` | Plain ES modules, no bundler: MapLibre GL JS for the map, DuckDB-WASM with spatial for the queries, [DuckPGQ](https://duckpgq.org) for the routes |

The cycling, mountain bike and hiking modes are built the same way, by one set of scripts
for all three:

| Step | Where | What |
|---|---|---|
| Fetch | `scripts/routes/fetch.sh` | The three SchweizMobil data sets of the Federal Roads Office, from data.geo.admin.ch (about 100 MB each) |
| Build | `scripts/cycling/source.sql`, `scripts/mtb/source.sql` or `scripts/hiking/source.sql`, then `scripts/routes/prepare.sql`, `derive.sql` | Which file and where to, then the same for all: stretches, routes and their stages, 200 m pieces with their gradient, the towns along the way |
| Export | `scripts/routes/export.sql` | `web/data/cycling/*.parquet` (2.5 MB), `web/data/mtb/*.parquet` (3.3 MB), `web/data/hiking/*.parquet` (4.7 MB) and their hashes |
| Check | `scripts/routes/check.sql` | As for ski |

The hiking mode has a second network beside its numbered routes: every signposted trail,
from swisstopo. Its steps run between those above (`npm run build:hiking` has the order):

| Step | Where | What |
|---|---|---|
| Fetch | `scripts/hiking/fetch.sh` | swisstopo's hiking trails (swissTLM3D), from data.geo.admin.ch (200 MB zipped) |
| Build | `scripts/hiking/trails-prepare.sql`, `trails-derive.sql` | The 409,000 stretches of trail joined into 142,000 between junctions, each with its category, its surface, its heights and the numbered routes that run over it; each numbered stretch gets the category of the trail it lies on |
| Export | `scripts/hiking/trails-export.sql` | `web/data/hiking/trails/`: one file for each of 146 squares of 20 km (`cell-*.parquet`, 93 kB on average, 14 MB in all), a list of them, and `links.parquet` (0.5 MB): every stretch without its line but with its category, which is what a hike is found over |
| Check | `scripts/hiking/trails-check.sql` | As for ski |

The page reads a square when the map comes to it, zoomed in, or when a hike runs through
it; a visitor who looks at one valley fetches a few hundred kilobytes of trails and not
14 MB. The trails are the one place where the page does not have all of its data from
the start: without a connection it has the squares it has read before, and those of an
area that was kept on purpose (`core/keep.js`).

The three modes share one more file, the stops of public transport, for getting to a
route and back from its end:

| Step | Where | What |
|---|---|---|
| Fetch | `scripts/transit/fetch.sh` | The Federal Office of Transport's list of every station and stop, from data.geo.admin.ch (3 MB zipped) |
| Build, export, check | `scripts/transit/build.sql` | `web/data/transit/stops.parquet` (0.4 MB) and its hash: the 27,000 stops where passengers get on and off, each with its number, its name, what stops there and where it lies |

The page reads it when a route's card or a plan first asks for it (`kits/routes/transit.js`),
finds the nearest stop with a query like any other, and links to SBB's timetable by the
stops' names. The next connections come from [transport.opendata.ch](https://transport.opendata.ch),
asked by the stops' numbers once that part of the panel is looked at, and kept for five minutes.

The page fetches the forecast (Open-Meteo), the avalanche bulletin (SLF) and the next
connections (transport.opendata.ch) itself, so those are always today's.
`.github/workflows/pages.yml` rebuilds and publishes on every push and once a day; the
SchweizMobil files, which change a few times a year, and swisstopo's trails, which come
out once a year, are downloaded once a month and kept in the workflow's cache in
between, the stops of public transport, which come out every week, once a week.

Every number and shape on the page comes out of a SQL query that DuckDB runs in the tab.
The page says no more of that than "Made with DuckDB" beside its credits: it is for
whoever is out on the mountain. In the browser's console,
`await skiApp.sql('FROM runs LIMIT 5')` asks the same tables, and `skiApp.facts()` lists
what the engine read, how long its queries took and how a way was found.

## How the page is put together

The page opens in one **mode**: what the map is for. There are four: skiing, cycling,
mountain biking and hiking, and the code is laid out so that another can be added beside
them without touching them. The address says which mode is open (`#mode=…`, nothing for
skiing), and the switch above the tabs opens another on the same part of the map.

| Where | What |
|---|---|
| `web/js/main.js` | Starts the page: picks the mode, starts DuckDB and the map, hands over to the mode |
| `web/js/modes.js` | The list of modes, and what a mode has to offer the page |
| `web/js/core/` | The same in every mode: DuckDB, the data files and their cache, the map, its basemaps and its terrain, the panel and its tabs, search box, pointer, charts, sun, GPX, the address, use without a connection |
| `web/js/modes/ski/` | The ski mode: its tables, layers, colourings, views (areas, runs, route), weather and routing |
| `web/js/kits/routes/` | What modes of one kind share. This kit is a whole mode of signposted routes: its tables, layers, colourings, views (routes, network, plan) and routing; and, for a mode that has one, a wider network of every signposted way, read region by region (`wider.js`) |
| `web/js/modes/cycling/`, `web/js/modes/mtb/`, `web/js/modes/hiking/` | Three modes made with that kit: one file each, which says what is particular to it (its words, its classes of route, gradient classes, how fast one gets on; for hiking also the categories of trail and its wider network) |
| `scripts/ski/`, `scripts/routes/`, `scripts/cycling/`, `scripts/mtb/`, `scripts/hiking/` | The builds, which write `web/data/<mode>/` |
| `scripts/transit/` | The build of the stops of public transport, `web/data/transit/`, which the modes made with the kit share |

Three rules keep this apart, and `npm test` checks them: nothing in `core/` imports from a
mode or a kit, or names one; a kit imports only from `core/` and its own folder, and names
no mode; a mode imports only from `core/`, the kits and its own folder.

There is no bundler, so `web/index.html` lists the modules the page starts with, for the
browser to ask for all of them at once: those of the page itself, and those of the mode
that the address names. After adding, moving or removing a module, `npm run preload`
rewrites those lists; `npm test` fails while they are out of date.

### How the page starts

A first visit fetches 20 to 26 MB before everything works, most of it DuckDB: the engine
(6.6 MB as it travels) and its spatial extension (7.1 MB). What the visitor waits for is
the first picture, so the start is laid out around that (`web/js/main.js`, `core/db.js`):

- **The first picture takes no spatial extension.** DuckDB itself reads the shapes out of
  the Parquet files, hands them over as well-known binary (`ST_AsWKB`, which the page
  reads in `core/wkb.js`), and tells whether a shape lies in the view by the boxes around
  them (`&&`, `core/view.js`). The mode's first tables are read as soon as the engine is
  up (`read()`), and drawn as soon as the basemap's style is there (`first()`). Queries
  for it are asked with `plainSql()`; `sql()`, which everything else uses, waits for the
  spatial extension. That one is loaded behind the first picture, and the rest of the
  data after it.
- **The parts of the engine come side by side.** Left alone, the engine fetches each
  extension when it first needs it, one after the other. The page asks the service
  worker for them ahead of time (`ahead()` in `core/offline.js`), and the service worker
  gives the engine the download that is already under way (`web/sw.js`).
- **A return visit asks for little.** The data files are kept by their hashes
  (`core/files.js`), the engine and the map library for good. GitHub Pages stamps every
  file of a deploy with the time of that deploy, so once the page itself has come from
  the network, the service worker hands out its copies of the scripts with that same
  stamp without asking.

`npm run timing` measures all of this: each mode as a first and as a second visit, with
the page's own marks (`performance.mark`, also in the browser's performance tools) and
what was fetched; `SLOW=20 npm run timing` on a line of 20 Mbit/s. On such a line a first
visit shows its first picture after 5 to 6 s (9 to 10 s before the start was laid out this
way) and answers clicks after 9 s; on a fast line after about 1 s (2.3 s before), a second
visit after 0.7 s.

To add a mode `x`:

1. A build in `scripts/x/` that writes `web/data/x/*.parquet` and a `manifest.json` with
   their hashes (copy the last statement of `scripts/ski/export.sql`), and a
   `build:x` script in `package.json` that `build` runs too.
2. A folder `web/js/modes/x/` whose `index.js` exports what `web/js/modes.js` lists:
   its markup for the panel, `mount`, `read`, `first`, `rest`, and so on. `modes/ski/` is the
   example of a mode written out; `modes/cycling/` of one made with a kit.
3. One line in `web/js/modes.js`, and `npm run preload`.

A further set of signposted routes in SchweizMobil's layout needs a `source.sql` that
names its file, and an `index.js` like `modes/hiking/index.js`, which has to say
everything `kits/routes/config.js` lists. The hiking mode was added that way.

## Run it yourself

It needs the [DuckDB CLI](https://duckdb.org/install/), version 2.0.1 (the one the page's DuckDB-WASM
carries, so that the page reads files written by its own version), and a recent Node.js
(24 is what it is tested with).

```sh
npm install        # Playwright, for the walk-throughs only
npm run data       # fetch the raw data and build web/data (about 1.5 GB of downloads)
npm run serve      # http://localhost:8080
```

`npm run build` builds again from data already fetched; `npm run build:ski`,
`build:cycling`, `build:mtb` and `build:hiking` build one mode, `build:transit` the stops
of public transport. The three modes of signposted routes alone need only
`sh scripts/routes/fetch.sh` (about 320 MB), for hiking `sh scripts/hiking/fetch.sh`
(200 MB), and for the stops `sh scripts/transit/fetch.sh` (3 MB); the cycling and
mountain bike builds take a few seconds each, the hiking build half a minute, the stops
a second. Two checks need neither data nor
a browser, and run on every push (`.github/workflows/checks.yml`):

```sh
npm run lint       # ESLint
npm test           # unit tests, and the structure of the code: imports, the three rules above, the lists in index.html
```

The walk-throughs (`tests/walk/`) open the page in headless Chrome and check what a
visitor would see:

```sh
npm run smoke      # ski, desktop: every tab, colouring and route, and the switch between modes
npm run routes     # cycling, mountain bike and hiking: the list, a route's card, the network, every trail close in, a planned ride or hike, public transport, a phone
npm run phone      # ski at phone and tablet sizes, with taps
npm run offline    # a visit with a connection, then one without, in three modes; two areas kept on purpose, which looking elsewhere does not push out
npm run startup    # how the page starts: the first picture before the spatial extension, each part of the engine fetched once, return visits and deploys
```

The ski walk-throughs ask Open-Meteo for the forecast as a new visitor would, for about a
hundred ski areas at a time. More than three or four rounds within an hour run into its
free hourly limit, and the forecast checks then fail until the hour is over; a few dozen
rounds in a day run into its daily one, and they fail until the next day. With
`FORECAST=made` in front (`FORECAST=made npm run smoke`) the walk-throughs do not ask the
service at all and answer in its place with a made-up forecast
(`tests/walk/forecast.mjs`): for working on the page. The timetable
service is not asked by `npm run routes`, which answers in its place; a ride that
`npm run offline` plans asks it once, as a visitor's would.

`scripts/ski/dux.sql` and `scripts/ski/share.sql` are for looking at the ski tables in the
DuckDB CLI or any other DuckDB client. `scripts/routes/route-check.sh cycling` (or `mtb`,
`hiking`) opens the CLI on the routing graph of that mode's numbered routes, built as the page
builds it, to try a DuckPGQ query outside the browser; `scripts/hiking/trails-graph.sh` does the
same for the graph of every hiking trail (676,000 stops, 1.4 million edges), which is the one
hikes are planned over.

## Data and licences

The code is under the [MIT licence](LICENSE). DuckDB is a trademark of the DuckDB
Foundation; its logo on the page is the one from its [design page](https://duckdb.org/design/),
unaltered. The data is not mine and keeps its own terms:

| Data | Source | Licence |
|---|---|---|
| Runs, lifts, ski areas | [OpenSkiMap](https://openskimap.org), from © OpenStreetMap contributors | [ODbL](https://opendatacommons.org/licenses/odbl/) |
| Cycling, mountain bike and hiking routes | [SchweizMobil](https://www.schweizmobil.ch/en) and the Federal Roads Office [ASTRA](https://www.astra.admin.ch/), the data sets "Veloland Schweiz", "Mountainbikeland Schweiz" and "Wanderland Schweiz" from [data.geo.admin.ch](https://data.geo.admin.ch) | Open government data: free to use, the source to be named |
| Every signposted hiking trail, its category, surface and heights | [swisstopo](https://www.swisstopo.admin.ch), the data set "swissTLM3D Wanderwege" from [data.geo.admin.ch](https://data.geo.admin.ch) | Open government data: [free to use, the source to be named](https://www.swisstopo.admin.ch/ogd-conditions) |
| Stops of public transport | [Federal Office of Transport](https://www.bav.admin.ch/) (öV-Haltestellen Bundesamt für Verkehr BAV), the data set "Public transport stops" from [data.geo.admin.ch](https://data.geo.admin.ch/browser/index.html#/collections/ch.bav.haltestellen-oev) | Open government data: [free to use, the source to be named](https://opendata.swiss/terms-of-use/#terms_by) |
| The next connections | [transport.opendata.ch](https://transport.opendata.ch) of Opendata.ch, from the national timetable at [opentransportdata.swiss](https://opentransportdata.swiss/) | Free, without a key; the source of the timetable to be named. The timetable links lead to [SBB](https://www.sbb.ch/en) |
| Forecast | [Open-Meteo](https://open-meteo.com/) | CC BY 4.0 |
| Avalanche bulletin, measured snow depths | [WSL Institute for Snow and Avalanche Research SLF](https://www.slf.ch) | CC BY 4.0 |
| Base map, aerial photos (SWISSIMAGE), national map, slopes over 30° | [swisstopo](https://www.swisstopo.admin.ch), all but the first as tiles from [its map service](https://www.geo.admin.ch/en/wmts-available-services-and-data) | Open government data: free to use [within fair use](https://www.geo.admin.ch/en/general-terms-of-use-fsdi), the source to be named |
| Terrain | [Mapterhorn](https://mapterhorn.com/attribution) | See its attribution page |

The page is no substitute for the piste map, the signs on the mountain or the
[SLF bulletin](https://www.slf.ch) itself: runs open and close, and the data can be wrong.
The same holds for the routes and the trails: [SchweizMobil](https://www.schweizmobil.ch/en)
says which are closed or diverted, and the page does not. A hike found here is the
shortest over the signposted trails of the categories its hiker accepts, whatever else
they are like: look at how it is signposted before setting out, an alpine trail asks for
more than a hiking trail.
