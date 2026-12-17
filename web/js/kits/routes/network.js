// The network on the map: which of it is shown, how it is coloured, and the table of what
// is in view. A mode with a wider network (wider.js) has that on the map too, from close
// up, read region by region as the map comes to it.
import { $, h, fmt, debounce, collection } from '../../core/util.js';
import { sql } from '../../core/db.js';
import { map, setData } from '../../core/map.js';
import { status, fact, firstLine } from '../../core/status.js';
import { config } from './config.js';
import { state, sync } from './state.js';
import { late } from './tables.js';
import { classes } from './classes.js';
import { colourings, mapKeys } from './colourings.js';
import { applyColouring, WIDER_PIECES_ZOOM } from './layers.js';
import { needCells, ensureCells, cellsOf, cellRead, cellsRead } from './wider.js';
import { toDrop } from './cells.js';

let offered = null;
/** Which routes the list and the map can show: all, or those of one class. `number` is that class on an edge (classes.js). */
export const shows = () => (offered ??= [{ key: 'all', label: 'All' }, ...classes()]);
export const shown = () => shows().find((show) => show.key === state.show) ?? shows()[0];
/** The stretches that are shown: all of the network, or those a route of the class that is shown runs over. */
const within = (edge = '') => shown().number ? `list_contains(${edge}classes, ${shown().number})` : 'true';
/** The class a stretch is coloured by: with one class shown that one, else the highest of the routes on it. */
const classKey = (edge = '') => shown().number ?? `coalesce(${edge}class, 0)`;

// The routes on a stretch as the map carries them: their numbers with a space before and
// after each, so that " 4 " is found in " 4 46 " and not in " 46 " (layers.js, pointer.js).
const ROUTES_ON = "' ' || array_to_string(e.routes, ' ') || ' '";
/** What the map knows of a stretch, of the routes' own network or the wider one. */
const stretch = () => `e.id, ${classKey('e.')} AS class, coalesce(e.category, 0) AS category, e.kind, e.surface, e.length_m, e.ways,
  ${ROUTES_ON} AS routes, ST_AsGeoJSON(e.geometry) AS shape`;
/** What it knows of a piece of one: `shape` is where the piece's line comes from. */
const pieceOf = (shape) => `p.edge_id, ${colourings().gradient.sql} AS steep, round(p.gradient_pct, 1) AS gradient_pct, p.length_m,
  ${ROUTES_ON} AS routes, ST_AsGeoJSON(${shape}) AS shape`;

async function drawNet() {
  const started = performance.now();
  const rows = await sql(`SELECT ${stretch()} FROM edge e WHERE ${within('e.')}`);
  setData('net', collection(rows));
  return { count: rows.length, ms: performance.now() - started };
}

let gradesDrawnFor = null;
/** The network in pieces, each with the class of its gradient: read only when the network is coloured by gradient. */
async function drawGrades() {
  if (gradesDrawnFor === state.show) return;
  await late.pieces.need();
  status('Drawing the network piece by piece…');
  const rows = await sql(`SELECT ${pieceOf('p.geometry')} FROM piece p JOIN edge e ON e.id = p.edge_id WHERE ${within('e.')}`);
  setData('grades', collection(rows));
  gradesDrawnFor = state.show;
}

// ---- The wider network on the map: the cells that the map shows, and no others. What
// a cell looks like is kept for the cells looked at last, so that going back is quick.
const KEPT = { trails: 48, 'trail-grades': 12 };
const kept = { trails: new Map(), 'trail-grades': new Map() };      // source -> cell -> its features
const onMap = { trails: '', 'trail-grades': '' };                   // the cells whose features a source holds
let keptFor = null;                                                 // the routes shown when those were made
let drawing = 0;

/** The map is close enough to show the wider network, in a mode that has one. */
const wide = () => Boolean(config.wider) && map.getZoom() >= config.wider.zoom;
/** The cells in view. */
const cellsInView = () => {
  const b = map.getBounds();
  return cellsOf([[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]]);
};

/** Puts the features of some cells into a source, asking the database only for the cells it has not asked for before. */
async function fill(source, cells, query, mine) {
  const store = kept[source];
  for (const cell of cells) {
    const had = store.get(cell);
    store.delete(cell);
    store.set(cell, had ?? collection(await sql(query(cell))).features);         // the one used last is the last in the store
    if (mine !== drawing) return;
  }
  for (const cell of toDrop([...store.keys()], cells, KEPT[source])) store.delete(cell);
  const key = cells.join();
  if (key === onMap[source]) return;
  setData(source, { type: 'FeatureCollection', features: cells.flatMap((cell) => store.get(cell)) });
  onMap[source] = key;
}

/**
 * Reads the cells of the wider network that the map shows and draws them. A cell that
 * cannot be had (no connection, and not kept from an earlier visit) is left out: what
 * went wrong with it is returned, for the status line.
 */
async function drawWider() {
  if (!wide()) return null;
  const mine = ++drawing;
  const started = performance.now();
  await needCells();
  const wanted = cellsInView();
  let fresh = [], problem = null;
  try {
    if (wanted.some((cell) => !cellRead(cell))) status(`Reading the ${config.wider.one}s here…`);
    fresh = await ensureCells(wanted);
  } catch (error) {
    problem = error;
  }
  if (mine !== drawing) return null;
  if (keptFor !== state.show) {
    for (const source of Object.keys(kept)) { kept[source].clear(); onMap[source] = ''; }
    keptFor = state.show;
  }
  const cells = wanted.filter(cellRead);
  await fill('trails', cells, (cell) => `SELECT ${stretch()} FROM trail e WHERE e.cell = ${cell} AND ${within('e.')}`, mine);
  if (colourings()[state.colouring].byPiece && map.getZoom() >= WIDER_PIECES_ZOOM) {
    await fill('trail-grades', cells, (cell) => `
      SELECT ${pieceOf('ST_LineSubstring(e.geometry, p.g0 / 1e6, p.g1 / 1e6)')}
      FROM trail_piece p JOIN trail e ON e.id = p.edge_id WHERE e.cell = ${cell} AND ${within('e.')}`, mine);
  }
  if (mine !== drawing) return null;
  if (fresh.length) {
    const { read, of } = cellsRead();
    fact('wider', `the ${config.wider.one}s of ${fmt(read)} of ${fmt(of)} regions read; the last ${fmt(fresh.length)} read and drawn in ${fmt(performance.now() - started)} ms`);
  }
  return problem;
}
/** What the status line says once the network is drawn: nothing, or that some of the wider network could not be read. */
const drawn = (problem) => status(!problem ? ''
  : `Not every ${config.wider.one} here could be read${navigator.onLine ? `: ${firstLine(problem)}` : ' without a connection'}.`, Boolean(problem));

/** The table under "Network in view": DuckDB adds up what the map's box holds. It is the map's legend too. */
async function drawStats() {
  const b = map.getBounds();
  const box = `ST_MakeEnvelope(${b.getWest()}, ${b.getSouth()}, ${b.getEast()}, ${b.getNorth()})`;
  const colouring = colourings()[state.colouring];
  const key = state.colouring === 'class' ? classKey('e.') : colouring.sql;
  // Of the wider network, where the map shows it and has it; else of the routes' own.
  const all = wide() && cellsInView().every(cellRead);
  const started = performance.now();
  // By piece: a piece of the routes' own network has its line; of the wider network, a piece counts if its edge is in view.
  const rows = colouring.byPiece
    ? await sql(`
        SELECT ${key} AS key, sum(p.length_m) / 1000 AS km
        FROM ${all ? 'trail_piece' : 'piece'} p JOIN ${all ? 'trail' : 'edge'} e ON e.id = p.edge_id
        WHERE ${within('e.')} AND ST_Intersects(${all ? 'e' : 'p'}.geometry, ${box}) GROUP BY 1`)
    : await sql(`
        SELECT ${key} AS key, sum(e.length_m) / 1000 AS km
        FROM ${all ? 'trail' : 'edge'} e WHERE ${within('e.')} AND ST_Intersects(e.geometry, ${box}) GROUP BY 1`);
  const ms = performance.now() - started;

  const table = $('stats');
  table.tHead.rows[0].replaceChildren(h('th', {}, colouring.head), h('th', {}, 'km'), h('th', {}, 'Share'));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const total = rows.reduce((sum, r) => sum + r.km, 0);
  table.tBodies[0].replaceChildren(...colouring.classes.filter((klass) => byKey.has(klass.key)).map((klass) => h('tr', {},
    h('td', {}, h('span', { class: klass.dashed ? 'key dashed' : 'key', style: `border-top-color: ${klass.colour}` }), klass.label),
    h('td', {}, fmt(byKey.get(klass.key).km, 1)),
    h('td', {}, `${fmt(100 * byKey.get(klass.key).km / total)} %`))));
  table.tFoot.replaceChildren(h('tr', {},
    h('td', {}, rows.length ? 'All' : 'Nothing in view'), h('td', {}, rows.length ? fmt(total, 1) : ''), h('td', {})));
  if (config.wider) {
    $('stats-of').textContent = all ? `Every ${config.wider.one} in view.`
      : wide() ? `The numbered routes in view: not every ${config.wider.one} here has been read.`
      : `The numbered routes in view. Zoom in for every ${config.wider.one}.`;
  }
  return ms;
}

export async function refresh() {
  try {
    const { count, ms } = await drawNet();
    if (colourings()[state.colouring].byPiece) await drawGrades();
    const problem = await drawWider();
    const statsMs = await drawStats();
    fact('network', `${fmt(count)} stretches of the network drawn in ${fmt(ms)} ms, what is in view added up in ${fmt(statsMs)} ms`);
    drawn(problem);
  } catch (error) {
    status(firstLine(error), true);
  }
}

/** What the map's colours stand for, on the list of routes: there the table that is the legend is out of sight. By route, the list's own keys say it. */
function drawKeys() {
  const keys = $('map-keys');
  keys.hidden = state.colouring === 'class';
  if (!keys.hidden) mapKeys(keys, state.colouring);
}

export async function setColouring(key) {
  if (!colourings()[key]) return;
  state.colouring = key;
  for (const button of $('colourings').children) button.setAttribute('aria-checked', String(button.dataset.colouring === key));
  $('colouring-note').textContent = colourings()[key].note;
  drawKeys();
  try {
    if (colourings()[key].byPiece) await drawGrades();
    applyColouring(key);
    const problem = await drawWider();
    await drawStats();
    drawn(problem);
  } catch (error) {
    status(firstLine(error), true);
  }
  sync();
}

/** Shows the routes of one class only, or all of them: on the map here, in the list by whoever asked. */
export async function setShow(key) {
  if (!shows().some((show) => show.key === key)) return;
  state.show = key;
  sync();
  await refresh();
}

/** The controls of the network view, once its markup is in the page. */
export function wireNetwork() {
  $('colourings').replaceChildren(...Object.entries(colourings()).map(([key, colouring]) => h('button', {
    type: 'button', role: 'radio', 'data-colouring': key, 'aria-checked': String(key === state.colouring),
    onclick: () => setColouring(key) }, colouring.label)));
  $('colouring-note').textContent = colourings()[state.colouring].note;
  drawKeys();
  // As the map moves: the wider network where the map has come to, and the table of what is in view.
  map.on('moveend', debounce(async () => {
    try {
      const problem = await drawWider();
      await drawStats();
      if (config.wider) drawn(problem);
    } catch (error) {
      status(firstLine(error), true);
    }
  }, 200));
}
