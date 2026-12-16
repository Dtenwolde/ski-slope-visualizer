// Routing over lifts and runs with DuckPGQ.
//
// What the published DuckPGQ build (7e300af593, for DuckDB 2.0.1) does and does not do
// shapes this file:
//   - no WHERE on a repeated edge, no weighted shortest path: see web/sql/graph.sql
//   - the start and the end are named inside the node patterns,
//       (a:stop WHERE a.id = 1)-[e:blue]->+(b:stop WHERE b.id = 2)
//     With the same conditions in the WHERE after the pattern, a query that asks for the
//     path searches from every vertex: 3.3 s here on 31,065 stops instead of 26 ms.
import { sql } from './db.js';
import { lit } from './util.js';

/** What a skier accepts, from least to most. `key` is the edge label in the property graph. */
export const TIERS = [
  { key: 'blue',    table: 'blue',  level: 1, label: 'blue runs only' },
  { key: 'red',     table: 'red',   level: 2, label: 'blue and red runs' },
  { key: 'black',   table: 'black', level: 3, label: 'runs up to black' },
  { key: 'any_run', table: 'any',   level: 4, label: 'any run, itineraries too' },
  { key: 'ride',    table: 'ride',  level: 5, label: 'any run, and riding a cabin down' },
];

export async function buildGraph() {
  const started = performance.now();
  await sql('INSTALL duckpgq FROM community; LOAD duckpgq;');
  await sql("SET active_grammar_extensions = ['duckpgq']");   // has to be a statement of its own
  await sql(await (await fetch('sql/graph.sql')).text());
  // Which connected network each stop belongs to, counting every lift and run.
  await sql(`
    CREATE OR REPLACE TABLE stop_component AS
    SELECT id, componentId AS component FROM weakly_connected_component('ski', 'stop', 'ride')`);
  const [size] = await sql('SELECT (SELECT count(*) FROM stop) AS stops, (SELECT count(*) FROM unit) AS edges');
  return { ...size, ms: performance.now() - started };
}

/** The place on the graph nearest to a point, if one lies within 400 m. */
export async function nearestNode(lon, lat) {
  const [node] = await sql(`
    SELECT id, label, lon, lat,
           ST_Distance_Spheroid(ST_Point(lon, lat), ST_Point(${Number(lon)}, ${Number(lat)})) AS away_m
    FROM node ORDER BY away_m LIMIT 1`);
  return node && node.away_m <= 400 ? node : null;
}

/**
 * Neighbouring pieces of one lift or run become one leg. So do neighbouring runs of one
 * name and colour (OpenStreetMap often maps a piste in several parts) and the pieces of
 * track of one train ride, which have no names at all. A few steps on foot are left out.
 */
function legs(hops) {
  const out = [];
  const train = (hop) => hop.lift_type === 'railway' && !hop.name;
  for (const hop of hops.filter((h) => h.kind !== 'walk' || h.length_m >= 20)) {
    const last = out.at(-1);
    const same = last && (last.feature_id === hop.feature_id && last.kind === hop.kind
      || (hop.kind === 'run' && last.kind === 'run' && hop.name && last.name === hop.name && last.colour === hop.colour)
      || (train(hop) && train(last)));
    if (same) {
      last.length_m += hop.length_m;
      last.seconds += hop.seconds;
      last.down_m += down(hop);
      last.up_m += up(hop);
      last.shapes.push(hop.shape);
      if (hop.kind === 'ride down') last.kind = 'ride down';   // a train ride with a stretch downhill
    } else {
      // the shapes: to point at the leg on the map
      out.push({ ...hop, down_m: down(hop), up_m: up(hop), shape: undefined, shapes: [hop.shape] });
    }
  }
  return out;
}
// Metres of height lost or gained over a hop, from the heights of its two ends.
const down = (hop) => Math.max(0, (hop.z0 ?? 0) - (hop.z1 ?? 0));
const up = (hop) => Math.max(0, (hop.z1 ?? 0) - (hop.z0 ?? 0));

/**
 * How high the way lies, hop by hop: for each hop a list of [metres along the hop, height],
 * in the direction of travel. A run's heights come out of its profile; a lift is a straight
 * line between its stations; a few steps on foot stay level.
 */
export async function heightsAlong(hops) {
  const runs = [...new Set(hops.filter((hop) => hop.kind === 'run' && hop.m0 != null).map((hop) => hop.feature_id))];
  const profile = new Map();
  const rows = runs.length
    ? await sql(`SELECT run_id, elevation_m FROM run_profile WHERE run_id IN (${runs.map(lit).join()}) ORDER BY run_id, seq`)
    : [];
  for (const row of rows) {
    if (!profile.has(row.run_id)) profile.set(row.run_id, []);
    profile.get(row.run_id).push(row.elevation_m);
  }
  let level = hops.find((hop) => hop.z0 != null)?.z0 ?? null;
  return hops.map((hop) => {
    const heights = profile.get(hop.feature_id);
    let points;
    if (hop.kind === 'run' && heights?.length > 1 && hop.m1 > hop.m0) {
      // the heights are spread evenly along the run's line; the hop covers those from a to b
      const last = heights.length - 1, a = hop.m0 / 1e6 * last, b = hop.m1 / 1e6 * last;
      const at = (p) => {
        const i = Math.min(Math.floor(p), last - 1);
        return heights[i] + (p - i) * (heights[i + 1] - heights[i]);
      };
      const places = [a];
      for (let i = Math.floor(a) + 1; i < b; i++) places.push(i);
      places.push(b);
      points = places.map((p) => [(p - a) / (b - a) * hop.length_m, at(p)]);
      if (hop.backwards) points = points.map(([m, z]) => [hop.length_m - m, z]).reverse();
    } else {
      const start = hop.z0 ?? level;
      points = [[0, start], [hop.length_m, hop.z1 ?? start]];
    }
    level = points.at(-1)[1];
    return points;
  });
}

/**
 * The shortest way from stop `a` to stop `b` at tier `from`, or failing that at the
 * easiest tier above it that has one.
 */
export async function findRoute(a, b, from) {
  const started = performance.now();
  const done = (result) => ({ ...result, asked: TIERS[from], ms: performance.now() - started });
  const [{ linked }] = await sql(`
    SELECT (SELECT component FROM stop_component WHERE id = ${a})
         = (SELECT component FROM stop_component WHERE id = ${b}) AS linked`);
  if (!linked) return done({ found: false, linked: false });
  for (const tier of TIERS.slice(from)) {
    // edges(p) lists rowids of the edge table. Each is one 200 m piece of a hop.
    const hops = await sql(`
      WITH found AS (
        SELECT es FROM GRAPH_TABLE (ski
          MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${a})-[e:${tier.key}]->+(b:stop WHERE b.id = ${b})
          COLUMNS (edges(p) AS es))),
      taken AS (SELECT unnest(es) AS edge, generate_subscripts(es, 1) AS step FROM found),
      per_hop AS (
        SELECT min(t.step) AS step, u.hop
        FROM taken t JOIN unit_${tier.table} u ON u.rowid = t.edge
        GROUP BY u.hop)
      SELECT p.step, h.kind, h.feature_id, h.name, h.ref, h.described, h.colour, h.lift_type,
             h.level, h.length_m, h.seconds, h.backwards, h.m0, h.m1, h.z0, h.z1, ST_AsGeoJSON(h.geometry) AS shape
      FROM per_hop p JOIN hop h ON h.id = p.hop
      ORDER BY p.step`);
    if (hops.length) return done({ found: true, linked: true, tier, hops, legs: legs(hops) });
  }
  return done({ found: false, linked: true });
}

/** Every lift and run that can be reached from stop `a` at a tier. */
export async function findReach(a, tierIndex) {
  const started = performance.now();
  const tier = TIERS[tierIndex];
  await sql(`
    CREATE OR REPLACE TEMP TABLE reached AS
    SELECT id FROM GRAPH_TABLE (ski
      MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${a})-[e:${tier.key}]->+(b:stop)
      COLUMNS (b.id AS id))`);
  await sql(`INSERT INTO reached VALUES (${a})`);
  const within = `level <= ${tier.level} AND src IN (FROM reached)`;
  const hops = await sql(`SELECT kind, ST_AsGeoJSON(geometry) AS shape FROM hop WHERE ${within}`);
  const [total] = await sql(`
    SELECT count(DISTINCT feature_id) FILTER (kind = 'lift') AS lifts,
           count(DISTINCT feature_id) FILTER (kind = 'run')  AS runs,
           coalesce(sum(length_m) FILTER (kind = 'run'), 0)  AS run_m
    FROM (SELECT DISTINCT ON (feature_id, least(src, dst), greatest(src, dst)) *
          FROM hop WHERE ${within})`);
  return { tier, hops, ...total, ms: performance.now() - started };
}
