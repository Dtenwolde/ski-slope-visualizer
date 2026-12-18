// Finding a way over the network with DuckPGQ.
//
// As in the ski mode, what the published DuckPGQ build (for DuckDB 2.0.1) does and does
// not do shapes this file: there is no weighted shortest path, so the graph's edges are
// pieces of one length (graph.sql), and the start and the end are named inside the node
// patterns, (a:stop WHERE a.id = 1)-[e:piece]->+(b:stop WHERE b.id = 2), or the search
// starts from every stop.
//
// A mode with a wider network (wider.js) finds its way over that: the graph is made of
// every edge of the country (graph-wider.sql), and the lines of a way are read where the
// way turns out to run.
//
// Where a visitor chooses what a trip may take (config.tiers), a WHERE inside the
// repeated edge would say it; the build has none, so each narrower choice is a graph of
// its own over a copy of the pieces it may take, made when it is first asked for.
import { sql } from '../../core/db.js';
import { fmt } from '../../core/util.js';
import { fact, firstLine } from '../../core/status.js';
import { config, seconds, tierSteps } from './config.js';
import { heightsOver, climb, legs, numbers } from './trail.js';
import { compass } from './names.js';
import { fetchLinks, needLinks, placeStops, ensureAround, ensureEdges } from './wider.js';

/** The tables a way is found over: the routes' own, or those of the wider network. */
const over = () => config.wider
  ? { edge: 'trail', piece: 'trail_piece', profile: 'trail_profile', graph: 'graph-wider.sql' }
  : { edge: 'edge', piece: 'piece', profile: 'profile', graph: 'graph.sql' };
/** How long the pieces are that a way is counted in, in metres. */
export const pieceLength = () => config.wider?.piece ?? 200;

/** Waits for a part of the wider network to be read. If it cannot be, says why in words a visitor can use. */
export async function reading(regions) {
  try {
    return await regions;
  } catch (error) {
    throw new Error(navigator.onLine ? `The ${config.wider.one}s there could not be read: ${firstLine(error)}`
      : `The ${config.wider.one}s there have not been read on this device yet, and that takes a connection.`, { cause: error });
  }
}

/** How far from a point a stop may lie and still be meant by it. */
const NEAR_M = 500;

/** Something fetched or loaded once, and again after a failure. */
const once = (load) => {
  let made = null;
  return () => (made ??= load().catch((error) => { made = null; throw error; }));
};
const loadPgq = once(async () => {
  await sql('INSTALL duckpgq FROM community; LOAD duckpgq;');
  await sql("SET active_grammar_extensions = ['duckpgq']");   // has to be a statement of its own
});
const graphText = once(async () => (await fetch(new URL(over().graph, import.meta.url))).text());

// ---- What a trip may take. The last step takes every way: that is the graph itself.
const narrowed = new Map();         // a step's key -> what makes its graph, once
/** The graph that a step's ways are found over, and the table its edges are rows of: { graph, table, units, ms }. */
export function graphOf(step) {
  if (!step || step === tierSteps().at(-1)) return Promise.resolve({ graph: 'net', table: 'unit', ms: 0 });
  if (!narrowed.has(step.key)) {
    narrowed.set(step.key, once(async () => {
      const started = performance.now();
      const table = `unit_${step.key}`, graph = `net_${step.key}`;
      await sql(`CREATE OR REPLACE TABLE ${table} AS SELECT src, dst, edge_id, seq, forward FROM unit WHERE category <= ${Number(step.upTo)}`);
      await sql(`
        CREATE OR REPLACE PROPERTY GRAPH ${graph}
          VERTEX TABLES (stop)
          EDGE TABLES (${table} SOURCE KEY (src) REFERENCES stop (id) DESTINATION KEY (dst) REFERENCES stop (id) LABEL piece)`);
      const [{ units }] = await sql(`SELECT count(*) AS units FROM ${table}`);
      const ms = performance.now() - started;
      fact(`graph-${step.key}`, `${step.label} as a graph of their own, net_${step.key}: a copy of ${fmt(units)} edges, made in ${fmt(ms)} ms `
        + '(this DuckPGQ build takes no WHERE inside a repeated edge)');
      return { graph, table, units, ms };
    }));
  }
  return narrowed.get(step.key)();
}

/**
 * Has everything fetched that the graph is made of, without making it: DuckPGQ, the
 * statements, and the edges of a wider network. The browser keeps them, so a graph that
 * is made only when someone plans (mode.js) can be made without a connection too.
 */
export async function readyGraph() {
  if (config.wider) fetchLinks();
  await Promise.all([loadPgq(), graphText()]);
}

/**
 * Makes the graph, and that of tier `from` where a visitor chooses what a trip may take.
 * { stops, units, ms, linksMs, loadMs, tablesMs, componentsMs }: `linksMs` is the wait
 * for the wider network's edges, where there is one; `ms` is all that follows it.
 */
export async function buildGraph(from = 0) {
  const asked = performance.now();
  if (config.wider) await needLinks();
  const started = performance.now();
  await loadPgq();
  const loaded = performance.now();
  await sql(await graphText());
  if (config.wider) await placeStops();
  const made = performance.now();
  // Which connected part of the network each stop belongs to, whichever way its stretches are signposted.
  await sql(`
    CREATE OR REPLACE TABLE stop_component AS
    SELECT id, componentId AS component FROM weakly_connected_component('net', 'stop', 'piece')`);
  const [size] = await sql('SELECT (SELECT count(*) FROM stop) AS stops, (SELECT count(*) FROM unit) AS units');
  const done = performance.now();
  await graphOf(tierSteps()[from]);
  return { ...size, ms: done - started, linksMs: started - asked, loadMs: loaded - started, tablesMs: made - loaded, componentsMs: done - made };
}

/**
 * What to call a point on the network: { label, place, named }. `place` is the nearest
 * town, `named` whether the point lies in it, within 1.5 km of its middle. The label is
 * the town's name then, and otherwise how far from it the point lies and which way.
 * (How a stop called after the start's own town reads in a trip: names.js.)
 */
async function labelOf(lon, lat) {
  const [place] = await sql(`
    SELECT name, ST_Distance_Spheroid(ST_Point(lon, lat), ST_Point(${lon}, ${lat})) AS away_m,
           degrees(atan2((${lon} - lon) * cos(radians(lat)), ${lat} - lat)) AS bearing
    FROM place ORDER BY away_m LIMIT 1`);
  if (!place) return { label: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, place: null, named: false };
  const named = place.away_m < 1500;
  return { label: named ? place.name : `${fmt(place.away_m / 1000)} km ${compass(place.bearing)} of ${place.name}`, place: place.name, named };
}

/** The stop on the network nearest to a point, if one lies near enough: { id, label, lon, lat, place, named }. */
export async function nearestStop(lon, lat) {
  const x = Number(lon), y = Number(lat);
  if (config.wider) await reading(ensureAround(x, y));          // a stop has its place once its region is read
  // only what lies in a box around the point is measured: 0.012° of longitude and 0.008° of latitude are some 900 m here
  const [stop] = await sql(`
    SELECT id, lon, lat, ST_Distance_Spheroid(ST_Point(lon, lat), ST_Point(${x}, ${y})) AS away_m
    FROM stop
    WHERE lon BETWEEN ${x - 0.012} AND ${x + 0.012} AND lat BETWEEN ${y - 0.008} AND ${y + 0.008}
    ORDER BY away_m LIMIT 1`);
  if (!stop || stop.away_m > NEAR_M) return null;
  return { id: stop.id, lon: stop.lon, lat: stop.lat, ...await labelOf(stop.lon, stop.lat) };
}

/**
 * A stop of the network by its number, once it has its place: such a stop as nearestStop
 * gives, called the same. The corners of a round trip are found this way (loops.js).
 */
export async function stopNumbered(id) {
  const [stop] = await sql(`SELECT id, lon, lat FROM stop WHERE id = ${Number(id)} AND lon IS NOT NULL`);
  return stop ? { id: stop.id, lon: stop.lon, lat: stop.lat, ...await labelOf(stop.lon, stop.lat) } : null;
}

/**
 * The shortest way from stop `a` to stop `b` along the stretches as they are signposted:
 * at tier `from` where a visitor chooses what a trip may take, or failing that at the
 * easiest tier above it that has one.
 * { found, linked, asked, tier, hops, legs, heights, ms, searchMs, readMs, shapesMs }:
 * `asked` is the tier that was asked for and `tier` the one the way was found at (both
 * undefined without tiers); a hop is as much of one stretch as the way takes, pieces `s0`
 * to `s1` of it, with its line in the direction of travel; `heights` has for each hop its list of [metres along
 * the hop, height]. `searchMs`: finding the path; `readMs`: reading the regions it runs
 * through, where the network comes in regions; `shapesMs`: the lines and the heights of
 * its stretches.
 */
export function findWay(a, b, from = 0) {
  // A way that was found is kept: the same part comes up again when stops change places,
  // and when round trips that share a corner are leafed through. What a way kept says of
  // its times is nought.
  const key = `${a} ${b} ${from}`;
  const kept = ways.get(key);
  if (kept) return kept.then((way) => ({ ...way, ms: 0, searchMs: 0, readMs: 0, shapesMs: 0 }));
  const found = search(a, b, from);
  ways.set(key, found);
  if (ways.size > KEPT) ways.delete(ways.keys().next().value);
  found.catch(() => ways.delete(key));
  return found;
}
const ways = new Map(), KEPT = 60;

async function search(a, b, from) {
  const started = performance.now();
  const steps = tierSteps().length ? tierSteps().slice(from) : [undefined];
  const asked = steps[0];
  const [{ linked }] = await sql(`
    SELECT (SELECT component FROM stop_component WHERE id = ${a})
         = (SELECT component FROM stop_component WHERE id = ${b}) AS linked`);
  if (!linked) return { found: false, linked: false, asked, ms: performance.now() - started };
  // edges(p) lists rowids of the edge table, each one piece of a stretch. Pieces of one
  // stretch that follow each other on the path become one hop: pieces s0 to s1 of it.
  let path = [], tier = asked;
  for (tier of steps) {
    const { graph, table } = await graphOf(tier);
    path = await sql(`
      WITH found AS (
        SELECT es FROM GRAPH_TABLE (${graph}
          MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${a})-[e:piece]->+(b:stop WHERE b.id = ${b})
          COLUMNS (edges(p) AS es))),
      taken AS (SELECT unnest(es) AS unit, generate_subscripts(es, 1) AS step FROM found),
      piecewise AS (
        SELECT t.step, u.edge_id, u.forward, u.seq,
               t.step - row_number() OVER (PARTITION BY u.edge_id, u.forward ORDER BY t.step) AS island
        FROM taken t JOIN ${table} u ON u.rowid = t.unit)
      SELECT min(step) AS step, edge_id, forward, min(seq) AS s0, max(seq) AS s1
      FROM piecewise GROUP BY edge_id, forward, island
      ORDER BY step`);
    if (path.length) break;
  }
  const searched = performance.now();
  if (!path.length) return { found: false, linked: true, asked, ms: searched - started };
  if (config.wider) await reading(ensureEdges(path.map((hop) => hop.edge_id)));
  const read = performance.now();

  // The pieces of a stretch are of one length, so a hop's length is its share of them.
  const { edge, piece, profile } = over();
  const rows = await sql(`
    WITH hop(step, edge_id, forward, s0, s1) AS (
      VALUES ${path.map((hop) => `(${hop.step}, ${hop.edge_id}, ${hop.forward}, ${hop.s0}, ${hop.s1})`).join()})
    SELECT h.edge_id, h.forward, h.s0, h.s1, p0.parts, (h.s1 - h.s0 + 1) * e.length_m / p0.parts AS length_m,
           e.kind, e.surface, e.category, array_to_string(e.routes, ' ') AS routes,
           ST_AsWKB(CASE WHEN h.forward THEN ST_LineSubstring(e.geometry, p0.g0 / 1e6, p1.g1 / 1e6)
                        ELSE ST_Reverse(ST_LineSubstring(e.geometry, p0.g0 / 1e6, p1.g1 / 1e6)) END) AS shape,
           array_to_string(pr.heights, ' ') AS heights
    FROM hop h JOIN ${edge} e ON e.id = h.edge_id
    JOIN ${piece} p0 ON p0.edge_id = h.edge_id AND p0.seq = h.s0
    JOIN ${piece} p1 ON p1.edge_id = h.edge_id AND p1.seq = h.s1
    LEFT JOIN ${profile} pr ON pr.edge_id = h.edge_id
    ORDER BY h.step`);

  const heights = [];
  const hops = rows.map((row) => {
    const along = heightsOver(numbers(row.heights), (row.s0 - 1) / row.parts, row.s1 / row.parts, row.length_m, !row.forward);
    heights.push(along);
    const { up, down } = climb(along.filter(([, z]) => z != null));
    const carried = row.kind === 'carried';
    return { edge_id: row.edge_id, forward: row.forward, s0: row.s0, s1: row.s1, kind: row.kind, surface: row.surface, carried, category: row.category,
      routes: row.routes ? row.routes.split(' ').map(Number) : [], length_m: row.length_m, up_m: up, down_m: down,
      seconds: seconds({ length_m: row.length_m, up_m: up, down_m: down, carried }), shape: row.shape };
  });
  const done = performance.now();
  return { found: true, linked: true, asked, tier, hops, legs: legs(hops), heights,
    ms: done - started, searchMs: searched - started, readMs: read - searched, shapesMs: done - read };
}
