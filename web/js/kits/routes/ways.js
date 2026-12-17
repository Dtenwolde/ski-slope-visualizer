// The stages of a route as ways across the map: their stretches in the order they are
// ridden, each with its line and the heights along it (core/way.js draws and writes those).
import { sql } from '../../core/db.js';
import { locator } from '../../core/util.js';
import { late } from './tables.js';
import { trail, heightsOver, numbers } from './trail.js';

/** A round trip has no end to begin at: it is shown from the town it is named after, if that is near it, else from its lowest point. */
async function startOfLoop(stage, junctions) {
  const ids = [...junctions].join();
  const [named] = await sql(`
    SELECT j.id FROM junction j, place p
    WHERE j.id IN (${ids}) AND p.name = ?
      AND ST_Distance_Spheroid(ST_Point(j.lon, j.lat), ST_Point(p.lon, p.lat)) < 3000
    ORDER BY ST_Distance_Spheroid(ST_Point(j.lon, j.lat), ST_Point(p.lon, p.lat)) LIMIT 1`, [stage.from]);
  if (named) return named.id;
  const [lowest] = await sql(`SELECT id FROM junction WHERE id IN (${ids}) ORDER BY ele_m, id LIMIT 1`);
  return lowest?.id ?? null;
}

/**
 * stages   [{ id, start, from, reversed }] in the order they are ridden. `start` is the
 *          junction the stage is ridden from, null for a round trip; `reversed`: a stage
 *          that is signposted both ways, ridden back.
 * Returns one part per stage for core/way.js, { found, stage, hops, heights, pieces }:
 * `pieces` is how many runs of stretches the stage came apart into, 1 if it hangs together.
 */
export async function stageWays(stages) {
  await late.stages.need();
  await late.places.need();
  await late.profiles.need();
  const back = stages.filter((stage) => stage.reversed).map((stage) => stage.id);
  const rows = await sql(`
    SELECT se.stage_id, se.edge_id, se.times, se.onward, e.a, e.b, e.length_m, e.kind, e.surface,
           ST_AsGeoJSON(CASE WHEN se.onward THEN e.geometry ELSE ST_Reverse(e.geometry) END) AS shape,
           array_to_string(p.heights, ' ') AS heights
    FROM (SELECT *, forward <> list_contains([${back.join()}]::INTEGER[], stage_id) AS onward
          FROM stage_edge WHERE stage_id IN (${stages.map((stage) => stage.id).join()})) se
    JOIN edge e ON e.id = se.edge_id
    LEFT JOIN profile p ON p.edge_id = e.id
    ORDER BY se.stage_id, se.edge_id`);
  // No more heights than a chart can show: every so-many-th of them, and the two ends of each stretch.
  const stride = Math.max(1, Math.ceil(rows.reduce((sum, row) => sum + row.length_m * row.times, 0) / 25 / 1500));

  const parts = [];
  for (const stage of stages) {
    const arcs = [];
    for (const row of rows.filter((r) => r.stage_id === stage.id)) {
      const hop = { stage, kind: row.kind, surface: row.surface, length_m: row.length_m, shape: row.shape,
        heights: heightsOver(numbers(row.heights), 0, 1, row.length_m, !row.onward, stride) };
      const arc = { from: row.onward ? row.a : row.b, to: row.onward ? row.b : row.a, hop };
      for (let i = 0; i < row.times; i++) arcs.push(arc);
    }
    if (!arcs.length) { parts.push({ found: false, stage }); continue; }
    const start = stage.start ?? await startOfLoop(stage, new Set(arcs.map((arc) => arc.from)));
    const runs = trail(arcs, start);
    const hops = runs.flat().map((arc) => arc.hop);
    parts.push({ found: true, stage, hops, heights: hops.map((hop) => hop.heights), pieces: runs.length });
  }
  return parts;
}

/** Where a way begins and where it ends, as [lon, lat]: the first corner of its first stretch and the last of its last. */
export function endsOf(part) {
  const first = JSON.parse(part.hops[0].shape).coordinates, last = JSON.parse(part.hops.at(-1).shape).coordinates;
  return [first[0], last.at(-1)];
}

/** The highest point along some parts: { height, at: [lon, lat] }, or null without heights. */
export function highestOf(parts) {
  let best = null;
  for (const part of parts) {
    part.hops.forEach((hop, n) => {
      for (const [m, z] of part.heights[n]) {
        if (z != null && (!best || z > best.height)) best = { height: z, hop, share: m / (hop.length_m || 1) };
      }
    });
  }
  return best && { height: best.height, at: locator(JSON.parse(best.hop.shape).coordinates)(best.share) };
}
