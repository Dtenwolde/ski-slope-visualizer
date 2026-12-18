// The wider network of a mode: every signposted way of the country, where the routes'
// own network (tables.js) has only the ways a numbered route runs over. The hiking mode
// has one: every hiking trail. A trip is planned over it, and the map shows it from close up.
//
// It is too large to read whole (some 15 MB), so it comes in regions: cells of a grid
// (scripts/hiking/trails-export.sql). Its tables, shaped like those of the routes' own network:
//
//   trail_cell   the cells, each with the box its ways lie in
//   trail_link   every edge of the country without its line: the junctions it joins, its
//                number of pieces, its cell, its category. What a way across the country
//                is found over.
//   trail        the edges of the cells read so far, as `edge` is: line, surface, the
//                routes on it; and their category, their heights, where their pieces meet
//   trail_piece  those edges in pieces, as `piece` is, without a line of their own
//   trail_profile  a view: the heights along them, as `profile` is
import { sql, withFile } from '../../core/db.js';
import { dataFiles } from '../../core/files.js';
import { later } from '../../core/later.js';
import { config } from './config.js';
import { boxAround, cellsIn } from './cells.js';

/** How far from a point its stop may lie (routing.js), and a little more: the cells to read around a point. */
const AROUND_M = 600;

let files = null, arrived = {};
const open = () => (files ??= dataFiles(`${config.id}/${config.wider.folder}`, arrived));
/** Runs a statement on one of the network's files: `statement` is given what to put after FROM, and the file's name in quotes. */
const read = async (name, statement) =>
  withFile(`wider-${name}.parquet`, await open().file(name), (path) => sql(statement(`read_parquet('${path}')`, `'${path}'`)));

let cells = [];                 // the cells and their boxes, once they are known

/** The list of cells, and the tables that fill up as cells are read (wider.sql). */
const listed = later('the regions', async () => {
  await read('cells', (from) => `CREATE OR REPLACE TABLE trail_cell AS FROM ${from}`);
  cells = await sql('SELECT cell, west, south, east, north FROM trail_cell');
  await sql(await (await fetch(new URL('wider.sql', import.meta.url))).text());
});

/** Every edge of the country without its line: what a way is found over. */
const links = later('the whole network', async () => {
  await read('links', (from) => `CREATE OR REPLACE TABLE trail_link AS SELECT id, a, b, parts::INTEGER AS parts, cell::INTEGER AS cell, category FROM ${from}`);
});

/** Starts reading the list of cells, while the engine starts. How each of the network's files came is added to `list` (core/files.js). */
export function openWider(list) {
  arrived = list;
  open().ahead('cells');
}
/** Starts fetching the whole country's edges, for whoever is about to plan. */
export const fetchLinks = () => open().ahead('links');
export const needLinks = () => links.need();

// ---- Reading cells.
const read_ = new Set();        // the cells whose edges are in `trail`
const reading = new Map();      // cell -> the promise of it
let placing = false;            // the graph is there: the stops of a cell get their places as it is read

/** One cell's file into the tables (wider.sql has how). */
async function readCell(cell) {
  await read(`cell-${cell}`, (from, file) => `INSERT INTO trail BY NAME FROM cell_edges(${file})`);
  await sql(`INSERT INTO trail_piece FROM cell_pieces([${cell}])`);
  read_.add(cell);
  if (placing) await place([cell]);
}

/**
 * Has the edges of these cells read. Resolves with the cells that were not there before,
 * and rejects if one of them cannot be had (no connection, and not kept from an earlier visit).
 */
export async function ensureCells(wanted) {
  await listed.start();
  const fresh = wanted.filter((cell) => !read_.has(cell));
  for (const cell of fresh) if (!reading.has(cell)) open().ahead(`cell-${cell}`);       // all fetched at once
  await Promise.all(fresh.map((cell) => {
    if (!reading.has(cell)) reading.set(cell, readCell(cell).finally(() => reading.delete(cell)));
    return reading.get(cell);
  }));
  return fresh;
}

/** The cells that a box on the map touches: [[west, south], [east, north]]. Their list has to be there (ensureCells). */
export const cellsOf = (box) => cellsIn(cells, box);
/** Waits for the list of cells. */
export const needCells = () => listed.start();
/** Has what lies around a point read: far enough to find the stop nearest to it, or `metres` to every side. */
export async function ensureAround(lon, lat, metres = AROUND_M) {
  await listed.start();
  return ensureCells(cellsOf(boxAround(lon, lat, metres)));
}
/** Has the cells read that these edges are in. */
export async function ensureEdges(ids) {
  if (!ids.length) return [];
  const rows = await sql(`SELECT DISTINCT cell FROM trail_link WHERE id IN (${ids.map(Number).join()})`);
  return ensureCells(rows.map((row) => row.cell));
}
/**
 * Has the browser keep the files of the cells that a box touches (core/files.js), and the
 * whole country's edges with them, without reading the cells into the tables: for an area
 * that is kept for use without a connection (core/keep.js), where the trails are then
 * shown and a way is found over them. A cell that has been read is kept already. Rejects
 * if one of the files cannot be had.
 */
export async function keepCells(box) {
  await listed.start();
  const unread = cellsOf(box).filter((cell) => !read_.has(cell) && !reading.has(cell));
  await Promise.all(['links', ...unread.map((cell) => `cell-${cell}`)].map((name) => open().file(name)));
}
/** How many cells have been read, of how many. */
export const cellsRead = () => ({ read: read_.size, of: cells.length });
/** Whether a cell's edges have been read. */
export const cellRead = (cell) => read_.has(cell);

// ---- The stops of the graph (graph-wider.sql) have a number from the start, and a
// place once their cell is read: a junction lies where an edge ends, the stops inside
// an edge where its pieces meet.
async function place(list) {
  if (!list.length) return;
  await sql(`
    UPDATE stop SET lon = found.lon, lat = found.lat, ele_m = found.ele_m
    FROM cell_stops([${list.join()}]) found
    WHERE found.id = stop.id`);
}
/** Once the graph is built: gives the stops of the cells read so far their places, and those of every cell read from now on. */
export async function placeStops() {
  placing = true;
  await place([...read_]);
}
