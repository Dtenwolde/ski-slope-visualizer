// What the SQL console offers as examples in a mode of signposted routes.
import { sql } from '../../core/db.js';
import { config } from './config.js';
import { pieceLength } from './routing.js';
import { ensureAround } from './wider.js';

/** How far the graph example looks from its town, in km. */
const REACH_KM = 30;

/** A town on the network to start a graph query from: the one the mode names, if it is there. */
async function townStop() {
  if (config.wider) {
    // The stops of a wider network have their places, and its stretches their lines, where
    // a region has been read: here, as far around the town as the example looks.
    const [town] = await sql('SELECT lon, lat FROM place ORDER BY (name = ?) DESC, stages DESC, name LIMIT 1', [config.town]);
    if (town) await ensureAround(town.lon, town.lat, REACH_KM * 1000);
  }
  const [stop] = await sql(`
    SELECT s.id, p.name
    FROM place p, stop s
    WHERE s.lon BETWEEN p.lon - 0.02 AND p.lon + 0.02 AND s.lat BETWEEN p.lat - 0.02 AND p.lat + 0.02
    ORDER BY (p.name = ?) DESC, p.stages DESC, p.name,
             ST_Distance_Spheroid(ST_Point(s.lon, s.lat), ST_Point(p.lon, p.lat))
    LIMIT 1`, [config.town]);
  return stop;
}

/** The graph example's query: everything within reach of a town, over the network that trips are planned over. */
async function withinReach() {
  const stop = await townStop();
  const pieces = Math.round(REACH_KM * 1000 / pieceLength());
  return `-- DuckPGQ: every stretch that a ${config.trip} of ${REACH_KM} km from
-- ${stop.name} (stop ${stop.id}) reaches, ${config.wider ? `over ${config.wider.over}` : 'along the routes as they are signposted'}.
-- A path is counted in pieces of about ${pieceLength()} m, so ${REACH_KM} km is a path of at most ${pieces}:
-- the bound {1,${pieces}} keeps the search from going on to the far end of the country.${config.wider ? `
-- trail has the stretches of the regions read so far: those around ${stop.name}
-- were read for this query, others are read as the map comes to them.` : ''}
SELECT e.id, min(reached.pieces) * ${pieceLength() / 1000} AS km_away, e.surface, e.geometry
FROM GRAPH_TABLE (net
       MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${stop.id})-[r:piece]->{1,${pieces}}(b:stop)
       COLUMNS (b.id AS id, path_length(p) AS pieces)) reached
JOIN unit u ON u.dst = reached.id
JOIN ${config.wider ? 'trail' : 'edge'} e ON e.id = u.edge_id
GROUP BY ALL
ORDER BY km_away`;
}

// The parts of a wider network that hang together: its stops have a place only where a
// region has been read, so a part is drawn as the boxes of the regions it has stretches in.
const WIDER_PARTS = `-- DuckPGQ: the trails that are linked to each other. A part is drawn as the
-- regions it has trails in: all but a few short trails hang together.
WITH part AS (
  SELECT id, componentId AS part FROM weakly_connected_component('net', 'stop', 'piece')),
in_region AS (
  SELECT p.part, l.cell, count(*) AS trails
  FROM trail_link l JOIN part p ON p.id = l.a
  GROUP BY ALL)
SELECT i.part, sum(i.trails) AS trails, count(*) AS regions,
       ST_Union_Agg(ST_MakeEnvelope(c.west, c.south, c.east, c.north)) AS geometry
FROM in_region i JOIN trail_cell c ON c.cell = i.cell
GROUP BY i.part
ORDER BY trails DESC`;

const WIDER_STEEPEST = { label: 'The steepest 100 m of trail read so far', text: `-- trail, trail_piece: every signposted trail of the regions read so far, and each
-- in lengths of about 100 m. Zoom in on another part of the map to read more.
SELECT round(abs(p.gradient_pct), 1) AS gradient_pct, round(p.length_m) AS length_m,
       round(least(p.z0, p.z1)) AS from_m, t.category, t.surface,
       ST_LineSubstring(t.geometry, p.g0 / 1e6, p.g1 / 1e6) AS geometry
FROM trail_piece p JOIN trail t ON t.id = p.edge_id
WHERE t.kind <> 'carried' AND p.length_m >= 75
ORDER BY abs(p.gradient_pct) DESC
LIMIT 100` };

export const examples = () => [
  { label: 'The ten longest routes', text: `-- route_shape: a route as one shape, the stretches of its way out
SELECT r.id, r.name, r.class, r.km, r.ascent_m, s.geometry
FROM route r JOIN route_shape s USING (id)
ORDER BY r.km DESC
LIMIT 10` },
  { label: `The steepest 200 m of ${config.wider ? 'the numbered routes' : 'the network'}`, text: `-- piece: every stretch in lengths of about 200 m, each with its gradient
SELECT round(abs(p.gradient_pct), 1) AS gradient_pct, round(p.length_m) AS length_m,
       round(least(p.z0, p.z1)) AS from_m, e.surface, p.geometry
FROM piece p JOIN edge e ON e.id = p.edge_id
WHERE e.kind <> 'carried' AND p.length_m >= 150
ORDER BY abs(p.gradient_pct) DESC
LIMIT 100` },
  { label: 'Routes by their share of unpaved road', text: `SELECT id, name, class, km,
       round(100 * unpaved_km / (paved_km + unpaved_km)) AS unpaved_pct,
       round(single_trail_km, 1) AS single_trail_km
FROM route
WHERE paved_km + unpaved_km > 0
ORDER BY unpaved_pct DESC, km DESC
LIMIT 25` },
  { label: 'Stretches that the most routes share', text: `SELECT len(e.routes) AS routes, round(e.length_m) AS length_m,
       (SELECT string_agg(r.name, ', ' ORDER BY r.id) FROM route r WHERE list_contains(e.routes, r.id)) AS names,
       e.geometry
FROM edge e
ORDER BY len(e.routes) DESC, e.length_m DESC
LIMIT 40` },
  { label: 'The highest stage of every national route', text: `SELECT r.name, s.nr, s.from_place, s.to_place, s.km, s.ascent_m, s.high_m,
       (SELECT ST_Collect(list(e.geometry))
        FROM stage_edge se JOIN edge e ON e.id = se.edge_id
        WHERE se.stage_id = s.id) AS geometry
FROM stage s JOIN route r ON r.id = s.route_id
WHERE r.class = 'national' AND s.variant <> 'back'
QUALIFY row_number() OVER (PARTITION BY r.id ORDER BY s.high_m DESC) = 1
ORDER BY s.high_m DESC` },
  ...(config.wider ? [WIDER_STEEPEST] : []),
  { label: `Graph: everything within ${REACH_KM} km of a town`, text: withinReach },
  { label: 'Graph: the parts of the network that hang together', text: config.wider ? WIDER_PARTS : `-- DuckPGQ: stretches that are linked to each other, drawn as hulls
SELECT c.componentId AS part, count(*) AS stops,
       ST_ConvexHull(ST_Collect(list(ST_Point(s.lon, s.lat)))) AS geometry
FROM weakly_connected_component('net', 'stop', 'piece') c
JOIN stop s ON s.id = c.id
GROUP BY c.componentId
ORDER BY stops DESC` },
];
