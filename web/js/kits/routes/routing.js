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
import { sql } from '../../core/db.js';
import { fmt } from '../../core/util.js';
import { firstLine } from '../../core/status.js';
import { config, seconds } from './config.js';
import { heightsOver, climb, legs, numbers } from './trail.js';
import { fetchLinks, needLinks, placeStops, ensureAround, ensureEdges } from './wider.js';

/** The tables a way is found over: the routes' own, or those of the wider network. */
const over = () => config.wider
  ? { edge: 'trail', piece: 'trail_piece', profile: 'trail_profile', graph: 'graph-wider.sql' }
  : { edge: 'edge', piece: 'piece', profile: 'profile', graph: 'graph.sql' };
/** How long the pieces are that a way is counted in, in metres. */
export const pieceLength = () => config.wider?.piece ?? 200;

/** Waits for a part of the wider network to be read. If it cannot be, says why in words a visitor can use. */
async function reading(regions) {
  try {
    return await regions;
  } catch (error) {
    throw new Error(navigator.onLine ? `The ${config.wider.one}s there could not be read: ${firstLine(error)}`
      : `The ${config.wider.one}s there have not been read on this device yet, and that takes a connection.`, { cause: error });
  }
}

/** How far from a point a stop may lie and still be meant by it. */
const NEAR_M = 500;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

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
 * Makes the graph. { stops, units, ms, linksMs, loadMs, tablesMs, componentsMs }: `linksMs`
 * is the wait for the wider network's edges, where there is one; `ms` is all that follows it.
 */
export async function buildGraph() {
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
  return { ...size, ms: done - started, linksMs: started - asked, loadMs: loaded - started, tablesMs: made - loaded, componentsMs: done - made };
}

/** What to call a point on the network: the town it is in, or how far from the nearest one it lies and which way. */
async function labelOf(lon, lat) {
  const [place] = await sql(`
    SELECT name, ST_Distance_Spheroid(ST_Point(lon, lat), ST_Point(${lon}, ${lat})) AS away_m,
           degrees(atan2((${lon} - lon) * cos(radians(lat)), ${lat} - lat)) AS bearing
    FROM place ORDER BY away_m LIMIT 1`);
  if (!place) return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  if (place.away_m < 1500) return place.name;
  return `${fmt(place.away_m / 1000)} km ${COMPASS[Math.round(((place.bearing + 360) % 360) / 45) % 8]} of ${place.name}`;
}

/** The stop on the network nearest to a point, if one lies near enough: { id, label, lon, lat }. */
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
  return { id: stop.id, lon: stop.lon, lat: stop.lat, label: await labelOf(stop.lon, stop.lat) };
}

/**
 * The shortest way from stop `a` to stop `b` along the stretches as they are signposted.
 * { found, linked, hops, legs, heights, ms, searchMs, readMs, shapesMs }: a hop is as much
 * of one stretch as the way takes, with its line in the direction of travel; `heights` has
 * for each hop its list of [metres along the hop, height]. `searchMs`: finding the path;
 * `readMs`: reading the regions it runs through, where the network comes in regions;
 * `shapesMs`: the lines and the heights of its stretches.
 */
export async function findWay(a, b) {
  const started = performance.now();
  const [{ linked }] = await sql(`
    SELECT (SELECT component FROM stop_component WHERE id = ${a})
         = (SELECT component FROM stop_component WHERE id = ${b}) AS linked`);
  if (!linked) return { found: false, linked: false, ms: performance.now() - started };
  // edges(p) lists rowids of the edge table, each one piece of a stretch. Pieces of one
  // stretch that follow each other on the path become one hop: pieces s0 to s1 of it.
  const path = await sql(`
    WITH found AS (
      SELECT es FROM GRAPH_TABLE (net
        MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${a})-[e:piece]->+(b:stop WHERE b.id = ${b})
        COLUMNS (edges(p) AS es))),
    taken AS (SELECT unnest(es) AS unit, generate_subscripts(es, 1) AS step FROM found),
    piecewise AS (
      SELECT t.step, u.edge_id, u.forward, u.seq,
             t.step - row_number() OVER (PARTITION BY u.edge_id, u.forward ORDER BY t.step) AS island
      FROM taken t JOIN unit u ON u.rowid = t.unit)
    SELECT min(step) AS step, edge_id, forward, min(seq) AS s0, max(seq) AS s1
    FROM piecewise GROUP BY edge_id, forward, island
    ORDER BY step`);
  const searched = performance.now();
  if (!path.length) return { found: false, linked: true, ms: searched - started };
  if (config.wider) await reading(ensureEdges(path.map((hop) => hop.edge_id)));
  const read = performance.now();

  // The pieces of a stretch are of one length, so a hop's length is its share of them.
  const { edge, piece, profile } = over();
  const rows = await sql(`
    WITH hop(step, edge_id, forward, s0, s1) AS (
      VALUES ${path.map((hop) => `(${hop.step}, ${hop.edge_id}, ${hop.forward}, ${hop.s0}, ${hop.s1})`).join()})
    SELECT h.edge_id, h.forward, h.s0, h.s1, p0.parts, (h.s1 - h.s0 + 1) * e.length_m / p0.parts AS length_m,
           e.kind, e.surface, e.category, array_to_string(e.routes, ' ') AS routes,
           ST_AsGeoJSON(CASE WHEN h.forward THEN ST_LineSubstring(e.geometry, p0.g0 / 1e6, p1.g1 / 1e6)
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
    return { edge_id: row.edge_id, forward: row.forward, kind: row.kind, surface: row.surface, carried, category: row.category,
      routes: row.routes ? row.routes.split(' ').map(Number) : [], length_m: row.length_m, up_m: up, down_m: down,
      seconds: seconds({ length_m: row.length_m, up_m: up, down_m: down, carried }), shape: row.shape };
  });
  const done = performance.now();
  return { found: true, linked: true, hops, legs: legs(hops), heights,
    ms: done - started, searchMs: searched - started, readMs: read - searched, shapesMs: done - read };
}
