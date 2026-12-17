# Swiss ski runs

Every ski run, lift and ski area in Switzerland on a 3D map, with the areas that reach
across the border shown whole.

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
  (blue only, up to red, up to black, itineraries too). A route comes with its time,
  metres of descent, an elevation profile and a GPX file; it can start from where you are.
- **On the mountain**: add the page to a phone's home screen and it opens without a
  connection, with the runs, the lifts, the last forecast and the map of the places you
  have looked at before.
- **SQL console**: every number and shape on the page comes out of a SQL query that runs
  in the browser, and the console runs your own on the same tables.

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

The page fetches the forecast (Open-Meteo) and the avalanche bulletin (SLF) itself, so
those are always today's. `.github/workflows/pages.yml` rebuilds and publishes on every
push and once a day.

## How the page is put together

The page opens in one **mode**: what the map is for. Skiing is the only one so far; the
code is laid out so that others (cycling, hiking) can be added beside it without touching
it. The address says which mode is open (`#mode=…`), and with more than one in the list
a switch appears above the tabs.

| Where | What |
|---|---|
| `web/js/main.js` | Starts the page: picks the mode, starts DuckDB and the map, hands over to the mode |
| `web/js/modes.js` | The list of modes, and what a mode has to offer the page |
| `web/js/core/` | The same in every mode: DuckDB, the data files and their cache, the map and its terrain, the panel and its tabs, search box, pointer, SQL console, charts, sun, GPX, the address, use without a connection |
| `web/js/modes/ski/` | The ski mode: its tables, layers, colourings, views (areas, runs, route), weather and routing |
| `scripts/ski/` | The ski mode's build, which writes `web/data/ski/` |

Two rules keep this apart, and `npm test` checks them: nothing in `core/` imports from a
mode or names one, and a mode imports only from `core/` and its own folder.

There is no bundler, so `web/index.html` lists the modules the page starts with, for the
browser to ask for all of them at once. After adding, moving or removing a module,
`npm run preload` rewrites that list; `npm test` fails while it is out of date.

To add a mode `x`:

1. A build in `scripts/x/` that writes `web/data/x/*.parquet` and a `manifest.json` with
   their hashes (copy the last statement of `scripts/ski/export.sql`), and a
   `build:x` script in `package.json` that `build` runs too.
2. A folder `web/js/modes/x/` whose `index.js` exports what `web/js/modes.js` lists:
   its markup for the panel, `mount`, `first`, `rest`, and so on. `modes/ski/` is the example.
3. One line in `web/js/modes.js`.

## Run it yourself

It needs the [DuckDB CLI](https://duckdb.org/install/), version 2.0.1 (the one the page's DuckDB-WASM
carries, so that the page reads files written by its own version), and a recent Node.js
(24 is what it is tested with).

```sh
npm install        # Playwright, for the walk-throughs only
npm run data       # fetch the raw data and build web/data (about 1 GB of downloads)
npm run serve      # http://localhost:8080
```

`npm run build` builds again from data already fetched. Two checks need neither data nor
a browser, and run on every push (`.github/workflows/checks.yml`):

```sh
npm run lint       # ESLint
npm test           # unit tests, and the structure of the code: imports, the two rules above, the list in index.html
```

The walk-throughs (`tests/walk/`) open the page in headless Chrome and check what a
visitor would see:

```sh
npm run smoke      # desktop: every tab, colouring, route and console example
npm run phone      # phone and tablet sizes, with taps
npm run offline    # a visit with a connection, then one without
```

Each walk-through asks Open-Meteo for the forecast as a new visitor would, for about a
hundred ski areas at a time. More than three or four rounds within an hour run into its
free hourly limit, and the forecast checks then fail until the hour is over.

`scripts/ski/dux.sql` and `scripts/ski/share.sql` are for looking at the same tables in the DuckDB
CLI or any other DuckDB client.

## Data and licences

The code is under the [MIT licence](LICENSE). The data is not mine and keeps its own terms:

| Data | Source | Licence |
|---|---|---|
| Runs, lifts, ski areas | [OpenSkiMap](https://openskimap.org), from © OpenStreetMap contributors | [ODbL](https://opendatacommons.org/licenses/odbl/) |
| Forecast | [Open-Meteo](https://open-meteo.com/) | CC BY 4.0 |
| Avalanche bulletin, measured snow depths | [WSL Institute for Snow and Avalanche Research SLF](https://www.slf.ch) | CC BY 4.0 |
| Base map | [swisstopo](https://www.swisstopo.admin.ch) | Open government data |
| Terrain | [Mapterhorn](https://mapterhorn.com/attribution) | See its attribution page |

The page is no substitute for the piste map, the signs on the mountain or the
[SLF bulletin](https://www.slf.ch) itself: runs open and close, and the data can be wrong.
