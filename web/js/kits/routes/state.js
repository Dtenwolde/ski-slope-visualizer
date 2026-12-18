// What a mode of signposted routes shows, and how the address says it.
import { writeState } from '../../core/url.js';
import { config, tierSteps, usualTier } from './config.js';

export const DEFAULT_LAYERS = { places: true };

export const state = {
  view: 'routes', show: 'all',
  colouring: 'class',                          // how the network is coloured; the mode's own to begin with (mode.js)
  route: null,                                 // the route whose card is open: its row
  stage: null,                                 // the stage of it that is picked out, by its number
  back: false,                                 // the card shows the way back
  stops: [], picking: false, graph: false,
  tier: 0,                                     // what a trip may take: a place among the mode's tiers, the usual one to begin with (mode.js)
  layers: { ...DEFAULT_LAYERS }, sort: { by: 'id', descending: false },
};

const place = (stop) => `${stop.lon.toFixed(5)},${stop.lat.toFixed(5)}`;
export function sync() {
  const layers = Object.keys(state.layers).filter((k) => state.layers[k]).join(',');
  writeState({
    // which tab, unless it is the one the rest of the address leads to anyway
    tab: state.view === 'routes' && !state.stops.length ? null : state.view,
    route: state.route?.id,
    stage: state.route ? state.stage : null,
    way: state.route && state.back ? 'back' : null,
    colour: state.colouring === config.colouring ? null : state.colouring,
    show: state.show === 'all' ? null : state.show,
    stops: state.stops.map(place).join(';'),
    tier: state.tier === usualTier() ? null : tierSteps()[state.tier]?.key,
    layers: layers === 'places' ? null : layers || 'none',
  });
}
