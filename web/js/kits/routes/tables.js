// The tables of a mode of signposted routes, made out of its data files (scripts/routes/export.sql).
//
//   edge        the network between junctions: one line each, with its surface, the routes on it, which way it is signposted
//   route       the signposted routes;  stage  their stages;  stage_edge  the edges a stage runs over
//   piece       an edge in lengths of about 200 m, each with its gradient
//   profile     the heights along an edge;  junction  where edges meet;  place  the towns stages begin and end at
import { sql, plainSql, withFile } from '../../core/db.js';
import { dataFiles } from '../../core/files.js';
import { later } from '../../core/later.js';
import { config } from './config.js';
import { classNumber } from './classes.js';

// The first picture is the network and the list of routes. Everything else is read behind
// it; what cannot go on without a table that is not there yet waits for it (late.….need()).
const FIRST_FILES = ['routes', 'edges'];
const LATER_FILES = ['stages', 'stage_edges', 'pieces', 'profiles', 'junctions', 'places'];

let files;
/** Starts fetching the mode's first files, while the engine starts. Returns how each file came (core/files.js). */
export function openData() {
  files = dataFiles(config.id);
  FIRST_FILES.forEach(files.ahead);
  return files.arrived;
}
/** Starts fetching the files that follow the first picture: all at once, each made into its table when it is needed. */
export const fetchRest = () => LATER_FILES.forEach(files.ahead);

/** Runs a statement on one of the data files: `statement` is given what to put after FROM. `run`: sql, or plainSql for the first tables. */
const read = async (name, statement, run = sql) =>
  withFile(`${name}.parquet`, await files.file(name), (path) => run(statement(`read_parquet('${path}')`)));

const names = new Map();
/** What a route is called: "1 Rhone-Route". */
export const routeTitle = (id) => names.has(id) ? `${id} ${names.get(id)}` : `Route ${id}`;

/** The tables of the first picture. None of it takes the spatial extension (plainSql). */
export async function loadTables() {
  await read('routes', (from) => `CREATE TABLE route AS FROM ${from}`, plainSql);
  for (const route of await plainSql('SELECT id, name FROM route')) names.set(route.id, route.name);
  // kind: what the map and the bars tell apart. 'carried': by train, boat or lift. 'trail':
  // a single trail, in a mode that tells those apart.
  // classes: of which classes the routes on a stretch are, by their numbers (classes.js).
  // The classes are had by a join on the routes of each edge, one row per route: asked
  // per edge with list_contains() the table takes three times as long to make.
  const number = classNumber('r.class');
  await read('edges', (from) => `
    CREATE TABLE edge AS
    WITH e AS (FROM ${from}),
         c AS (SELECT u.id, list(DISTINCT ${number} ORDER BY ${number}) AS classes
               FROM (SELECT id, unnest(routes) AS route_id FROM e) u JOIN route r ON r.id = u.route_id
               GROUP BY u.id)
    SELECT e.*,
           CASE WHEN e.surface NOT IN ('paved', 'unpaved', 'unknown') THEN 'carried'
                ${config.singleTrails ? "WHEN e.single_trail THEN 'trail'" : ''} ELSE e.surface END AS kind,
           coalesce(c.classes, []) AS classes
    FROM e LEFT JOIN c USING (id)
    ORDER BY e.id`, plainSql);
}

export const late = {
  stages: later('the stages', async () => {
    await read('stages', (from) => `CREATE TABLE stage AS FROM ${from}`);
    await read('stage_edges', (from) => `CREATE TABLE stage_edge AS FROM ${from}`);
    // A route as one shape, for the SQL console: the edges of its way out.
    await sql(`
      CREATE VIEW route_shape AS
      SELECT s.route_id AS id, ST_Collect(list(DISTINCT e.geometry)) AS geometry
      FROM stage s JOIN stage_edge se ON se.stage_id = s.id JOIN edge e ON e.id = se.edge_id
      WHERE s.variant <> 'back' GROUP BY s.route_id`);
  }),
  // The file carries no shape for a piece, only where it begins and ends in millionths of
  // its edge's line (scripts/routes/derive.sql); the shape is cut out of that line here.
  pieces: later('the gradients', () => read('pieces', (from) => `
    CREATE TABLE piece AS
    SELECT p.edge_id, p.seq, count(*) OVER (PARTITION BY p.edge_id) AS parts, p.g0, p.g1, p.length_m, p.z0, p.z1,
           100 * (p.z1 - p.z0) / p.length_m AS gradient_pct,
           ST_LineSubstring(e.geometry, p.g0 / 1e6, p.g1 / 1e6) AS geometry
    FROM ${from} p JOIN edge e ON e.id = p.edge_id`)),
  profiles: later('the heights', () => read('profiles', (from) => `CREATE TABLE profile AS FROM ${from}`)),
  places: later('the places', async () => {
    await read('junctions', (from) => `CREATE TABLE junction AS FROM ${from}`);
    await read('places', (from) => `CREATE TABLE place AS FROM ${from}`);
  }),
  everything: later('the rest of the data', async () => {
    for (const key of ['stages', 'places', 'profiles', 'pieces']) await late[key].start();
  }),
};
