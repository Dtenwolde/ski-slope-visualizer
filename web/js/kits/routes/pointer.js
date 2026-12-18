// What on the map answers to the pointer in a mode of signposted routes (core/pointer.js).
import { fmt, metres } from '../../core/util.js';
import { map } from '../../core/map.js';
import { config } from './config.js';
import { state } from './state.js';
import { routeTitle } from './tables.js';
import { classOf, colourings } from './colourings.js';
import { showRoute } from './routes-view.js';
import { addStop } from './plan.js';

/** The routes on a stretch, by number: the highest class first. */
const routesOn = (properties) => (properties.routes ?? '').split(' ').filter(Boolean).map(Number).sort((a, b) => a - b);

// A stretch of the routes' own network, and one of the wider network (layers.js): the
// layer the pointer finds it on, and the layer its pieces are on.
const STRETCHES = { 'net-hit': 'grades', 'trails-hit': 'trail-grades' };

/** How a stretch is signposted, in a mode that knows: "Mountain trail". */
const signposted = (p) => config.categories && p.category ? classOf('trail', p.category).label : null;

function describeStretch(p, point, pieces) {
  const routes = routesOn(p);
  const category = signposted(p);
  const title = routes.length > 2 ? `${routeTitle(routes[0])}, and ${routes.length - 1} more`
    : routes.length ? routes.map(routeTitle).join(', and ')
    : category ?? (config.wider ? colourings().class.classes.at(-1).label : 'Link between routes');
  const about = [p.kind === 'carried' ? `by ${p.surface}` : classOf('surface', p.kind).label.toLowerCase()];
  if (routes.length && category) about.unshift(category.toLowerCase());
  if (colourings()[state.colouring].byPiece) {
    const around = [[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]];
    const piece = map.queryRenderedFeatures(around, { layers: [pieces] }).find((f) => f.properties.edge_id === p.id)?.properties;
    if (piece && p.kind !== 'carried') about.unshift(`${fmt(Math.abs(piece.gradient_pct), 1)} % over ${metres(piece.length_m)} here`);
  }
  about.push(`${metres(p.length_m)} to the next junction`);
  if (p.ways !== 'both') about.push('signposted one way only');
  return [title, about.join(', ')];
}

function describe(hit, point) {
  const p = hit.properties;
  if (STRETCHES[hit.layer.id]) return describeStretch(p, point, STRETCHES[hit.layer.id]);
  if (hit.layer.id === 'places') {
    return [p.name, `${fmt(p.ele_m)} m. ${p.stages} ${p.stages === 1 ? 'stage begins or ends' : 'stages begin or end'} here.`];
  }
  return ['', ''];
}

/** The routes a click would open: those on the stretch under the pointer. A way of the wider network may be on none. */
const routesUnder = (hit) => STRETCHES[hit.layer.id] ? routesOn(hit.properties) : [];

export const pointer = {
  // the routes' own network first: where both lie under the pointer, that is the one meant
  layers: ['places', 'net-hit', 'trails-hit'],
  passive: ['places'],
  describe,
  opens: (hit) => routesUnder(hit).length > 0,
  // A click on a stretch opens the route on it. Where several share it, each further click
  // opens the next. The map stays where it is: whoever clicks on it is looking at that place.
  open(hit) {
    const routes = routesUnder(hit);
    if (!routes.length) return false;
    showRoute(routes[(routes.indexOf(state.route?.id) + 1) % routes.length], { fit: false });
    return true;
  },
  picking: () => state.picking,
  pick: (lon, lat) => addStop(lon, lat),
};
