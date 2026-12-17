// What the SQL console offers as examples in the ski mode.
import { sql } from '../../core/db.js';
import { late } from './tables.js';

export const EXAMPLES = [
  { label: 'The 20 steepest black runs', text: `SELECT name, ski_area, steepest_100m_pct, round(length_m) AS length_m, geometry
FROM runs
WHERE downhill AND colour = 'black' AND name IS NOT NULL
ORDER BY steepest_100m_pct DESC
LIMIT 20` },
  { label: 'Runs within 5 km of the Jungfraujoch', text: `-- Distances in metres: both sides in the Swiss grid (LV95)
SELECT name, colour, round(length_m) AS length_m, geometry
FROM runs
WHERE downhill
  AND ST_DWithin(ST_Transform(geometry, 'EPSG:4326', 'EPSG:2056'),
                 ST_Transform(ST_Point(7.9853, 46.5475), 'EPSG:4326', 'EPSG:2056'), 5000)` },
  { label: 'North-facing runs above 2,500 m, by forecast snow', text: `-- area_weather is today's Open-Meteo forecast, one row per ski area
SELECT r.name, r.ski_area, r.faces, round(r.bottom_m) AS bottom_m, r.frost,
       w.freezing_level_m, w.snow_next_cm, r.geometry
FROM runs r JOIN area_weather w ON w.ski_area_id = r.ski_area_id
WHERE r.downhill AND r.facing = 'north' AND r.bottom_m >= 2500
ORDER BY w.snow_next_cm DESC, r.length_m DESC
LIMIT 300` },
  { label: 'Graph: where blue runs take you from a lift', text: async () => {
    await late.places.need();
    const [node] = await sql(`SELECT id, label FROM node WHERE label LIKE '%(bottom station)'
                              ORDER BY (label = 'Zermatt–Sunnegga funicular (bottom station)') DESC, id LIMIT 1`);
    return `-- DuckPGQ: every place that lifts and blue runs lead to from
-- ${node.label} (node ${node.id})
-- with the distance to each: a path is counted in pieces of about 200 m
SELECT n.label, reached.pieces * 0.2 AS km_away, ST_Point(n.lon, n.lat) AS geometry
FROM GRAPH_TABLE (ski
       MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${node.id})-[e:blue]->+(b:stop)
       COLUMNS (b.id AS id, path_length(p) AS pieces)) reached
JOIN node n ON n.id = reached.id
ORDER BY km_away`;
  } },
  { label: 'Graph: the largest connected networks', text: `-- DuckPGQ: lifts and runs that hang together, drawn as hulls
SELECT c.componentId AS network, count(*) AS places,
       ST_ConvexHull(ST_Collect(list(ST_Point(n.lon, n.lat)))) AS geometry
FROM weakly_connected_component('ski', 'stop', 'ride') c
JOIN node n ON n.id = c.id
GROUP BY c.componentId
HAVING count(*) >= 150
ORDER BY places DESC` },
  { label: "Today's avalanche danger by region", text: `SELECT region, level, danger, valid_until, geometry
FROM avalanche
ORDER BY level DESC, region` },
  { label: 'Ski areas: forecast snow against measured depth', text: `SELECT a.name, a.canton, w.snow_next_cm, w.snow_past_cm, w.freezing_level_m,
       a.snow_depth_cm, a.snow_station
FROM ski_areas a JOIN area_weather w ON w.ski_area_id = a.id
ORDER BY w.snow_next_cm DESC
LIMIT 25` },
];
