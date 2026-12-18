// The ski mode's tables, made out of its data files (scripts/ski/export.sql).
import { sql, plainSql, withFile } from '../../core/db.js';
import { dataFiles } from '../../core/files.js';
import { later } from '../../core/later.js';
import { ID } from './state.js';
import { createEmptyTables, markFrost, markDanger } from './weather.js';

const { ahead, file, arrived } = dataFiles(ID);
export { arrived };

// The first picture needs the downhill runs, the lifts and the ski areas, and those are
// read before it. Everything else is read behind it; what cannot go on without a table
// that is not there yet waits for it with `await late.stretches.need()`.
const FIRST_FILES = ['runs', 'lifts', 'ski_areas', 'snow_stations'];
const LATER_FILES = ['runs_other', 'run_segments', 'run_profile', 'nodes', 'hops'];
FIRST_FILES.forEach(ahead);                // on their way while the engine starts
/** Starts fetching the files that follow the first picture: all at once, each made into its table when it is needed. */
export const fetchRest = () => LATER_FILES.forEach(ahead);

/** Runs a statement on one of the data files: `statement` is given what to put after FROM. `run`: sql, or plainSql for the first tables. */
const read = async (name, statement, run = sql) =>
  withFile(`${name}.parquet`, await file(name), (path) => run(statement(`read_parquet('${path}')`)));

// What the forecast and the avalanche bulletin say about a run, once they have come in.
const WEATHER_COLUMNS = "'unknown' AS frost, NULL::INTEGER AS avalanche_level";
/** The tables of the first picture. None of it takes the spatial extension (plainSql). */
export async function loadTables() {
  await read('runs', (from) => `CREATE TABLE runs AS SELECT *, ${WEATHER_COLUMNS} FROM ${from}`, plainSql);
  await read('lifts', (from) => `CREATE TABLE lifts AS FROM ${from}`, plainSql);
  await read('ski_areas', (from) => `CREATE TABLE ski_areas AS FROM ${from}`, plainSql);
  await read('snow_stations', (from) => `CREATE TABLE snow_station AS FROM ${from}`, plainSql);
  await createEmptyTables();
}

// The files carry no shape for a stretch of a run or for a hop along one, only where it
// begins and ends in millionths of the run's or the lift's line (scripts/ski/derive.sql), and
// the shape is cut out of that line here. That takes two thirds off what is fetched.
const cut = (line, from, to) => `ST_LineSubstring(${line}, ${from} / 1e6, ${to} / 1e6)`;
export const late = {
  // cross-country trails, sledging runs and the rest, into the table the downhill runs are in
  otherRuns: later('the trails and other runs', async () => {
    await read('runs_other', (from) => `INSERT INTO runs BY NAME SELECT *, ${WEATHER_COLUMNS} FROM ${from}`);
    await markFrost();
    await markDanger();
  }),
  stretches: later('the runs stretch by stretch', async () => {
    await late.otherRuns.start();          // stretches of every kind of run
    await read('run_segments', (from) => `
      CREATE TABLE run_segments AS
      SELECT s.* EXCLUDE (f0, f1), ${cut('r.geometry', 's.f0', 's.f1')} AS geometry
      FROM ${from} s JOIN runs r ON r.id = s.run_id`);
  }),
  // one row per height along a run, out of one list per run
  profiles: later('the heights along the runs', () => read('run_profile', (from) => `
    CREATE TABLE run_profile AS
    SELECT run_id, seq, round((seq - 1) * step_m, 1) AS distance_m, heights[seq] AS elevation_m
    FROM (SELECT run_id, step_m, heights, unnest(range(1, len(heights) + 1)) AS seq FROM ${from})`)),
  // where lifts and runs meet, and the hops between those places; a few steps on foot go straight
  places: later('where the lifts and runs meet', async () => {
    await read('nodes', (from) => `CREATE TABLE node AS FROM ${from}`);
    await read('hops', (from) => `
      CREATE TABLE hop AS
      SELECT h.* EXCLUDE (g0, g1),
             coalesce(CASE WHEN h.backwards THEN ST_Reverse(${cut('f.geometry', 'h.g0', 'h.g1')})
                           ELSE ${cut('f.geometry', 'h.g0', 'h.g1')} END,
                      ST_MakeLine(ST_Point(a.lon, a.lat), ST_Point(b.lon, b.lat))) AS geometry
      FROM ${from} h
      JOIN node a ON a.id = h.src
      JOIN node b ON b.id = h.dst
      LEFT JOIN (SELECT id, true AS run, geometry FROM runs WHERE downhill
                 UNION ALL SELECT id, false, geometry FROM lifts) f
             ON f.id = h.feature_id AND f.run = (h.kind = 'run') AND h.g0 IS NOT NULL
      ORDER BY h.id`);
  }),
  everything: later('the rest of the data', async () => {
    for (const key of ['otherRuns', 'stretches', 'profiles', 'places']) await late[key].start();
  }),
};
