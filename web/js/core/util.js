// Small helpers shared by the modules.
import { fromWkb } from './wkb.js';

export const $ = (id) => document.getElementById(id);

/** A point in the page's start, for the browser's performance tools and for scripts/timing.mjs. */
export const mark = (name) => performance.mark(`ski:${name}`);

export const fmt = (n, digits = 0) => n == null || Number.isNaN(Number(n)) ? '–'
  : Number(n).toLocaleString('en-GB', { maximumFractionDigits: digits, minimumFractionDigits: digits }).replace(/^-(0(\.0+)?)$/, '$1');   // -0.3 is 0, not -0
export const metres = (m) => m == null ? '–' : m >= 1000 ? `${fmt(m / 1000, 1)} km` : `${fmt(m)} m`;
export const degrees = (c) => c == null ? '–' : `${fmt(c)} °C`.replace('-', '−');
/** From the lowest to the highest of a day, in a column whose head names the unit: "−12 to −5". */
export const between = (lo, hi) => lo == null ? '–' : `${fmt(lo)} to ${fmt(hi)}`.replaceAll('-', '−');

/** An HTML element. Strings become text nodes, so data never turns into markup. */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';
export function svg(name, attrs = {}, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

/** A value as an SQL string literal. For ids and names taken from the data. */
export const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** A count with its noun: "1 lift", "3 lifts". */
export const counted = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** A rough time in words: "25 min", "1 h 05". */
export const spell = (s) => {
  const minutes = Math.max(1, Math.round(s / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
};

/** A wall-clock time as a forecast gives it (Swiss time, no zone), and a true instant in Swiss time. */
export const when = (time, options) => new Date(`${time}Z`).toLocaleString('en-GB', { timeZone: 'UTC', ...options });
export const swissTime = (instant, options) => new Date(instant).toLocaleString('en-GB', { timeZone: 'Europe/Zurich', ...options });

export function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

/** The GeoJSON geometry of a shape as a query gave it: well-known binary (ST_AsWKB, see wkb.js), or GeoJSON as text. */
export const shapeOf = (shape) => typeof shape === 'string' ? JSON.parse(shape) : fromWkb(shape);
// Rows with a `shape` as features for the map, the other columns as their properties.
export const feature = ({ shape, ...properties }) => ({ type: 'Feature', geometry: shapeOf(shape), properties });
export const collection = (rows) => ({ type: 'FeatureCollection', features: rows.filter((r) => r.shape).map(feature) });
/** Rows with a `lon` and a `lat` as points for the map, the other columns as their properties. */
export const points = (rows) => ({ type: 'FeatureCollection', features: rows.map(({ lon, lat, ...properties }) =>
  ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties })) });

/**
 * Where along a line a share of its length lies: (0..1) => [lon, lat]. Plain geometry,
 * which is close enough over a few kilometres.
 */
export function locator(coordinates) {
  const squeeze = Math.cos(coordinates[0][1] * Math.PI / 180);   // a degree of longitude is shorter than one of latitude
  const run = [0];
  for (let i = 1; i < coordinates.length; i++) {
    const [x0, y0] = coordinates[i - 1], [x1, y1] = coordinates[i];
    run.push(run[i - 1] + Math.hypot((x1 - x0) * squeeze, y1 - y0));
  }
  return (share) => {
    const target = Math.max(0, Math.min(1, share)) * run.at(-1);
    let i = 1;
    while (i < run.length - 1 && run[i] < target) i++;
    const t = (target - run[i - 1]) / ((run[i] - run[i - 1]) || 1);
    const [x0, y0] = coordinates[i - 1], [x1, y1] = coordinates[i];
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
  };
}

/** The box around GeoJSON features, as [[west, south], [east, north]]. */
export function bounds(features) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); }
    else c.forEach(walk);
  };
  const visit = (g) => { if (!g) return; if (g.type === 'GeometryCollection') g.geometries.forEach(visit); else walk(g.coordinates); };
  features.forEach((f) => visit(f.geometry));
  return Number.isFinite(w) ? [[w, s], [e, n]] : null;
}
