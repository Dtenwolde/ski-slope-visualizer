// "In view": what the map shows, as a condition in SQL.
import { map } from './map.js';
import { sql, plainSql, spatialLoaded } from './db.js';

const box = (west, south, east, north) =>
  `'POLYGON ((${west} ${south}, ${east} ${south}, ${east} ${north}, ${west} ${north}, ${west} ${south}))'::GEOMETRY`;

/**
 * The condition that a shape reaches into what the map shows, for the WHERE of a query
 * over `rows` ("runs WHERE downhill": a table and a condition): { condition, run }, where
 * `run` is the function to ask the query with.
 *
 * ST_Intersects says it exactly, and belongs to the spatial extension, which the first
 * picture does not wait for (db.js). Without it DuckDB can still tell whether the boxes
 * around two shapes overlap (&&). For a shape whose box lies wholly inside the view, or
 * wholly outside it, that is the exact answer too; only of one whose box lies across the
 * view's edge it may say yes where the shape itself stays outside. So if no row of
 * `rows` lies across the edge, as when the map shows the whole country, the answer is
 * had without the extension; if one does, the query waits for it.
 */
export async function inView(rows, column = 'geometry') {
  const bounds = map.getBounds();
  const [west, south, east, north] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
  const exact = { condition: `ST_Intersects(${column}, ST_MakeEnvelope(${west}, ${south}, ${east}, ${north}))`, run: sql };
  if (spatialLoaded()) return exact;
  const inside = `${column} && ${box(west, south, east, north)}`;
  // What lies beyond each of the view's four edges.
  const beyond = [box(-180, -90, west, 90), box(east, -90, 180, 90), box(-180, -90, 180, south), box(-180, north, 180, 90)];
  const [{ across }] = await plainSql(`
    SELECT count(*) AS across FROM ${rows} AND ${inside} AND (${beyond.map((side) => `${column} && ${side}`).join(' OR ')})`);
  return across ? exact : { condition: inside, run: plainSql };
}
