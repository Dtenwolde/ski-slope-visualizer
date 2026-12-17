// The sources and layers of a mode of signposted routes, and how the network is coloured.
import { map, addSource, addLayer, setVisible, colourBy, width, ROUND, ACCENT, TOUCH } from '../../core/map.js';
import { config } from './config.js';
import { state } from './state.js';
import { colourings } from './colourings.js';

const carried = ['==', ['get', 'kind'], 'carried'];
/** From which zoom the wider network shows piece by piece, where the map is coloured by piece: there are five times as many pieces as edges. */
export const WIDER_PIECES_ZOOM = 12.5;

/** After the shared layers are there (core/map.js): the network under them, the places among them. */
export function addLayers() {
  for (const id of ['grades', 'stages', 'chosen', 'way', 'places']) addSource(id);
  addSource('net', { attribution: config.source });
  const first = colourings()[state.colouring];           // the mode's own colouring, at this point
  const byClass = colourBy(first.byPiece ? colourings().class : first);

  // The stages of the route whose card is open, while none of them is picked out: a band
  // under each, darker under every other one (`tone` 0 and 1), so that they tell apart.
  addLayer({ id: 'stages', type: 'line', source: 'stages', layout: ROUND,
             paint: { 'line-color': ACCENT, 'line-width': width(7, 22), 'line-opacity': ['match', ['get', 'tone'], 0, 0.5, 0.14] } });
  // The stage that is picked out of the route whose card is open, and the ride that was
  // planned: wide and translucent, under the network.
  addLayer({ id: 'chosen', type: 'line', source: 'chosen', layout: ROUND,
             paint: { 'line-color': ACCENT, 'line-width': width(7, 22), 'line-opacity': 0.4 } });
  addLayer({ id: 'way', type: 'line', source: 'way', layout: ROUND,
             paint: { 'line-color': ACCENT, 'line-width': width(7, 22), 'line-opacity': 0.62 } });
  // The wider network, where the mode has one (wider.js): every way of it, thinner, under
  // the routes' own. It shows from close up only, and is read as the map comes to it.
  if (config.wider) {
    const { zoom } = config.wider;
    addSource('trails', { attribution: config.wider.source });
    addSource('trail-grades');
    addLayer({ id: 'trails-casing', type: 'line', source: 'trails', minzoom: zoom, layout: ROUND,
               paint: { 'line-color': '#ffffff', 'line-width': width(1.7, 6), 'line-opacity': 0.85 } });
    addLayer({ id: 'trails', type: 'line', source: 'trails', minzoom: zoom, layout: ROUND,
               paint: { 'line-color': byClass, 'line-width': width(0.9, 3.4) } });
    addLayer({ id: 'trail-grades', type: 'line', source: 'trail-grades', minzoom: WIDER_PIECES_ZOOM, layout: { ...ROUND, visibility: 'none' },
               paint: { 'line-color': colourBy(colourings().gradient), 'line-width': width(0.9, 3.4) } });
    addLayer({ id: 'trails-hit', type: 'line', source: 'trails', minzoom: zoom,
               paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': TOUCH ? 26 : 12 } }, 'top');
  }
  // A white casing lifts the network off the basemap's own roads.
  addLayer({ id: 'net-casing', type: 'line', source: 'net', layout: ROUND,
             paint: { 'line-color': '#ffffff', 'line-width': width(2.4, 8.5), 'line-opacity': 0.9 } });
  addLayer({ id: 'net', type: 'line', source: 'net', filter: ['!', carried], layout: ROUND,
             paint: { 'line-color': byClass, 'line-width': width(1.5, 5) } });
  // Where a train, a boat or a lift carries the bike.
  addLayer({ id: 'net-carried', type: 'line', source: 'net', filter: carried,
             paint: { 'line-color': byClass, 'line-width': width(1.5, 5), 'line-dasharray': [2.5, 1.5] } });
  addLayer({ id: 'grades', type: 'line', source: 'grades', layout: { ...ROUND, visibility: 'none' },
             paint: { 'line-color': colourBy(colourings().gradient), 'line-width': width(1.5, 5) } });
  // The towns stages begin and end at.
  addLayer({ id: 'places', type: 'circle', source: 'places', minzoom: 8,
             paint: { 'circle-color': '#ffffff', 'circle-radius': 4, 'circle-stroke-color': '#191919', 'circle-stroke-width': 1.5 } }, 'above');
  // Wide and invisible: the pointer only has to come near a line. A finger is wider than a mouse.
  addLayer({ id: 'net-hit', type: 'line', source: 'net',
             paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': TOUCH ? 30 : 16 } }, 'top');
}

/** Lets one route stand out: every stretch that is not on it fades. Without a route, the whole network is itself again. */
export function spotlight(id) {
  const on = ['in', ` ${id} `, ['get', 'routes']];
  const fade = (full, faded) => id == null ? full : ['case', on, full, faded];
  for (const layer of ['net', 'net-carried', 'grades']) map.setPaintProperty(layer, 'line-opacity', fade(1, 0.22));
  map.setPaintProperty('net-casing', 'line-opacity', fade(0.9, 0.3));
  if (config.wider) {
    for (const layer of ['trails', 'trail-grades']) map.setPaintProperty(layer, 'line-opacity', fade(1, 0.22));
    map.setPaintProperty('trails-casing', 'line-opacity', fade(0.85, 0.3));
  }
}

/** Switches the network to another colouring: by edge, or by piece of an edge. */
export function applyColouring(key) {
  const colouring = colourings()[key];
  const whole = !colouring.byPiece;
  setVisible('grades', !whole);
  setVisible(['net', 'net-carried'], whole);
  if (whole) {
    map.setPaintProperty('net', 'line-color', colourBy(colouring));
    map.setPaintProperty('net-carried', 'line-color', colourBy(colouring));
  }
  if (config.wider) {
    // By piece, a way of the wider network is grey until the map is close enough for its pieces.
    map.setPaintProperty('trails', 'line-color', colourBy(colouring));
    setVisible('trail-grades', !whole);
  }
}
