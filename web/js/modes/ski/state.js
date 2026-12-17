// What the ski mode shows, and how the address says it.
import { writeState } from '../../core/url.js';
import { clock } from '../../core/sun.js';
import { TIERS } from './routing.js';

/** The mode's name: in the address, and of its folder under data/. */
export const ID = 'ski';

export const DEFAULT_LAYERS = { lifts: true, snow: true, danger: false };

export const state = {
  view: 'areas', where: 'downhill', colouring: 'difficulty', area: null, run: null,
  stops: [], tier: 0, picking: false, graph: false,
  sun: null,                                   // { date, minutes }: the day and the Swiss time the sun colouring is for
  layers: { ...DEFAULT_LAYERS }, sort: { by: 'km', descending: true },
};

const place = (node) => `${node.lon.toFixed(5)},${node.lat.toFixed(5)}`;
export function sync() {
  const layers = Object.keys(state.layers).filter((k) => state.layers[k]).join(',');
  writeState({
    // which tab, unless it is the one the rest of the address leads to anyway
    tab: state.view === 'areas' && !state.run && !state.stops.length ? null : state.view,
    area: state.area?.id,
    where: state.where === 'downhill' ? null : state.where,
    colour: state.colouring === 'difficulty' ? null : state.colouring,
    sun: state.colouring === 'sun' ? `${state.sun.date}T${clock(state.sun.minutes)}` : null,
    run: state.run,
    stops: state.stops.map(place).join(';'),
    tier: state.stops.length ? TIERS[state.tier].key : null,
    layers: layers === 'lifts,snow' ? null : layers || 'none',
  });
}
