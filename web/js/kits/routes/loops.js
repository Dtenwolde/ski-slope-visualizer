// Round trips: from a stop, ways that come back to it after about so many hours.
//
// A round trip here is a triangle: from the start to a first corner, on to a second, and
// back. That makes it an ordinary trip through four stops, which the plan view can show,
// change and save like any other (plan.js). DuckPGQ has shortest paths and nothing that
// asks for a way of a given length, so the corners are chosen from distances:
//
//   1  everything within half the time of the start, with how many pieces away it is
//   2  first corners: in each direction from the start, the stop a third of the time out
//   3  everything within reach of those corners, all of them in one search
//   4  second corners: for a first corner and a direction, the stop that makes the three
//      legs add up to the time asked for. Time before a way is known: the pieces at the
//      speed on the flat, and the height between the two places (loops-rank.js). A way
//      goes up and down more than that, by how much depends on the country, so triangles
//      are also made for less than the time asked for (AIMS).
//   5  the ways of the best of those triangles, to see what each takes piece by piece and
//      how much of it is the same ground twice
//
// The best few that differ from each other are what a visitor leafs through.
import { sql } from '../../core/db.js';
import { config, tierSteps } from './config.js';
import { graphOf, reading, pieceLength, stopNumbered } from './routing.js';
import { ensureAround } from './wider.js';
import { rates, reach, choose } from './loops-rank.js';

const SECTORS = 12;         // the directions from the start that corners are looked for in
const AIMS = [1, 0.86, 0.72];   // the shares of the time asked for that triangles are made for
const EACH = 4;             // the triangles of each aim whose ways are looked at

/**
 * Round trips from `start` ({ id, lon, lat }) of about `hours`, over the graph of tier `from`.
 * { loops, tried, ms, reachMs, cornersMs, waysMs, reached }: each of `loops` has its two
 * corners as stops (`via`), and `seconds`, `length_m` and `repeat`, the share of it gone
 * over twice, as the search reckons them: the plan view finds its ways again and says
 * exactly. `tried`: how many triangles had their ways looked at.
 */
export async function findLoops(start, hours, from = 0) {
  const started = performance.now();
  const { graph, table } = await graphOf(tierSteps()[from]);
  const piece = pieceLength();
  const { fromStart, fromCorner } = reach(hours, config.speed, piece);
  // a stop has its place and its height once its region is read: every region the trip can reach
  if (config.wider) await reading(ensureAround(start.lon, start.lat, fromStart * piece));
  const [origin] = await sql(`SELECT lon, lat, ele_m FROM stop WHERE id = ${Number(start.id)}`);
  const nothing = (timings = {}) => ({ loops: [], tried: 0, reached: 0, ms: performance.now() - started, ...timings });
  if (origin?.ele_m == null) return nothing();

  const { perPiece, perMetre } = rates(config.speed, piece);
  const cost = (pieces, a, b) => `(${pieces} * ${perPiece} + abs(${a} - ${b}) * ${perMetre})`;            // hours
  const sector = `floor(((degrees(atan2((t.lon - ${origin.lon}) * cos(radians(${origin.lat})), t.lat - ${origin.lat})) + 360) % 360) / ${360 / SECTORS})::INTEGER`;

  // 1 and 2
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_reach AS
    SELECT r.id, r.d, t.ele_m, ${cost('r.d', 't.ele_m', origin.ele_m)} AS hours, ${sector} AS sector
    FROM GRAPH_TABLE (${graph}
      MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${Number(start.id)})-[e:piece]->{1,${fromStart}}(b:stop)
      COLUMNS (b.id AS id, path_length(p) AS d)) r
    JOIN stop t ON t.id = r.id
    WHERE t.ele_m IS NOT NULL`);
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_first AS
    SELECT arg_min(id, abs(hours - ${0.29 * hours})) AS id
    FROM loop_reach WHERE hours BETWEEN ${0.18 * hours} AND ${0.4 * hours} GROUP BY sector`);
  const [{ reached, firsts }] = await sql('SELECT (SELECT count(*) FROM loop_reach) AS reached, (SELECT count(*) FROM loop_first) AS firsts');
  const reachedAt = performance.now();
  if (!firsts) return nothing({ reached, reachMs: reachedAt - started });

  // 3 and 4. A second corner lies another way from the start than the first, at least two
  // directions on: the way out and the way back are then not the same valley. For each
  // aim two triangles for a first corner at most, so that they are not all alike.
  const middle = cost('x.d', 'v.ele_m', 'f.ele_m');
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_second AS
    SELECT * FROM GRAPH_TABLE (${graph}
      MATCH p = ANY SHORTEST (a:stop WHERE a.id IN (SELECT id FROM loop_first))-[e:piece]->{1,${fromCorner}}(b:stop)
      COLUMNS (a.id AS first, b.id AS id, path_length(p) AS d))`);
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_try AS
    WITH triangle AS (
      SELECT x.first, x.id AS second, v.sector, f.hours + ${middle} + v.hours AS hours
      FROM loop_second x JOIN loop_reach f ON f.id = x.first JOIN loop_reach v ON v.id = x.id
      WHERE ${middle} >= ${0.12 * hours} AND v.hours >= ${0.12 * hours}
        AND least((v.sector - f.sector + ${SECTORS}) % ${SECTORS}, (f.sector - v.sector + ${SECTORS}) % ${SECTORS}) >= 2),
    nearest AS (
      SELECT aim, first, arg_min(second, abs(hours - aim * ${hours})) AS corner, min(abs(hours - aim * ${hours})) AS off
      FROM triangle, (SELECT unnest([${AIMS.join()}]) AS aim) GROUP BY aim, first, sector),
    spread AS (SELECT * FROM nearest QUALIFY row_number() OVER (PARTITION BY aim, first ORDER BY off, corner) <= 2),
    best AS (SELECT * FROM spread QUALIFY row_number() OVER (PARTITION BY aim ORDER BY off, first, corner) <= ${EACH})
    SELECT row_number() OVER (ORDER BY first, corner) AS n, first, corner AS second FROM (SELECT DISTINCT first, corner FROM best)`);
  const [{ tried }] = await sql('SELECT count(*) AS tried FROM loop_try');
  const cornersAt = performance.now();
  if (!tried) return nothing({ reached, reachMs: reachedAt - started, cornersMs: cornersAt - reachedAt });

  // 5. From the start to every corner, and from every first corner to every second: the
  // pattern takes a list of starts and a list of ends, and not a list of pairs. The way
  // back is the way out to the second corner the other way round: every trail goes both ways.
  const { edge, piece: pieces } = config.wider ? { edge: 'trail', piece: 'trail_piece' } : { edge: 'edge', piece: 'piece' };
  const { flat_kmh, climb_m_per_h, descent_m_per_h } = config.speed;
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_out AS
    SELECT * FROM GRAPH_TABLE (${graph}
      MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${Number(start.id)})-[e:piece]->{1,${fromStart}}(b:stop WHERE b.id IN (SELECT first FROM loop_try UNION SELECT second FROM loop_try))
      COLUMNS (b.id AS id, edges(p) AS es))`);
  await sql(`
    CREATE OR REPLACE TEMP TABLE loop_across AS
    SELECT * FROM GRAPH_TABLE (${graph}
      MATCH p = ANY SHORTEST (a:stop WHERE a.id IN (SELECT first FROM loop_try))-[e:piece]->{1,${fromCorner}}(b:stop WHERE b.id IN (SELECT second FROM loop_try))
      COLUMNS (a.id AS first, b.id AS second, edges(p) AS es))`);
  const rows = await sql(`
    WITH leg AS (
      SELECT t.n, false AS back, o.es FROM loop_try t JOIN loop_out o ON o.id = t.first
      UNION ALL SELECT t.n, false, x.es FROM loop_try t JOIN loop_across x ON x.first = t.first AND x.second = t.second
      UNION ALL SELECT t.n, true, o.es FROM loop_try t JOIN loop_out o ON o.id = t.second),
    taken AS (SELECT n, back, unnest(es) AS unit FROM leg),
    walked AS (
      SELECT t.n, u.edge_id * 1000 + u.seq AS piece, e.length_m / p.parts AS m,
             (CASE WHEN t.back THEN -1 ELSE 1 END) * (b.ele_m - a.ele_m) AS rise
      FROM taken t JOIN ${table} u ON u.rowid = t.unit
      JOIN ${edge} e ON e.id = u.edge_id JOIN ${pieces} p ON p.edge_id = u.edge_id AND p.seq = u.seq
      JOIN stop a ON a.id = u.src JOIN stop b ON b.id = u.dst),
    once AS (
      SELECT n, piece, any_value(m) AS m, count(*) AS times,
             3600 * sum(m / 1000 / ${flat_kmh} + greatest(rise, 0) / ${climb_m_per_h}${descent_m_per_h ? ` + greatest(-rise, 0) / ${descent_m_per_h}` : ''}) AS seconds
      FROM walked GROUP BY n, piece)
    SELECT t.n, t.first, t.second, sum(o.seconds) AS seconds, sum(o.m * o.times) AS length_m,
           1 - sum(o.m) / sum(o.m * o.times) AS repeat, array_to_string(list(o.piece ORDER BY o.piece), ' ') AS pieces
    FROM loop_try t JOIN once o ON o.n = t.n
    WHERE t.n IN (SELECT n FROM leg GROUP BY n HAVING count(*) = 3)          -- a triangle with a leg that was not found is none
    GROUP BY t.n, t.first, t.second
    ORDER BY t.n`);
  const waysAt = performance.now();

  const found = rows.map((row) => ({ ...row, pieces: row.pieces.split(' ').map(Number) }));
  const loops = [];
  for (const loop of choose(found, hours * 3600)) {
    const via = [await stopNumbered(loop.first), await stopNumbered(loop.second)];
    if (via.every(Boolean)) loops.push({ via, seconds: loop.seconds, length_m: loop.length_m, repeat: loop.repeat });
  }
  return { loops, tried, reached, ms: performance.now() - started,
    reachMs: reachedAt - started, cornersMs: cornersAt - reachedAt, waysMs: waysAt - cornersAt };
}
