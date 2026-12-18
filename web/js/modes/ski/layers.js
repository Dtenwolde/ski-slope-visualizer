// The ski mode's sources and layers on the map, and how the runs are coloured.
import { map, addSource, addLayer, setVisible, colourBy, isLine, width, ROUND, ACCENT, TOUCH } from '../../core/map.js';
import { sunShareExpression, SUN_STEPS } from '../../core/sun.js';
import { COLOURINGS } from './colourings.js';
import { DANGER } from './danger.js';

const isDashed = ['==', ['get', 'colour'], 'yellow'];

/** After the shared layers are there (core/map.js): the mode's picture under them, its markers among them. */
export function addLayers() {

  const credit = '<a href="https://openskimap.org" title="Runs, lifts and ski areas">OpenSkiMap</a>, © OpenStreetMap contributors (ODbL)';
  for (const id of ['danger', 'lifts', 'segments', 'reach', 'route', 'stations', 'snow']) addSource(id);
  // No promoteId: MapLibre reads a feature id that starts with digits as a number, and a run's id
  // (a hash) that starts with twenty of them does not fit the tile, which then fails as a whole.
  addSource('runs', { attribution: credit });

  const add = (layer) => addLayer(layer);
  const above = (layer) => addLayer(layer, 'above');
  const top = (layer) => addLayer(layer, 'top');
  const difficulty = colourBy(COLOURINGS.difficulty);

  add({ id: 'danger', type: 'fill', source: 'danger', layout: { visibility: 'none' },
        paint: { 'fill-color': ['match', ['get', 'level'], ...DANGER.flatMap((d) => [d.level, d.colour]), '#c4c4c4'],
                 'fill-opacity': 0.32 } });
  add({ id: 'danger-edge', type: 'line', source: 'danger', layout: { visibility: 'none' },
        paint: { 'line-color': '#666666', 'line-width': 0.6, 'line-opacity': 0.7 } });
  add({ id: 'run-areas', type: 'fill', source: 'runs', filter: ['!', isLine],
        paint: { 'fill-color': difficulty, 'fill-opacity': 0.22 } });
  // What can be reached, and the route: wide and translucent, under the runs they follow.
  add({ id: 'reach', type: 'line', source: 'reach', layout: ROUND,
        paint: { 'line-color': ACCENT, 'line-width': width(5, 18), 'line-opacity': 0.4 } });
  add({ id: 'route', type: 'line', source: 'route', layout: ROUND,
        paint: { 'line-color': ACCENT, 'line-width': width(7, 22), 'line-opacity': 0.62 } });
  // Thin and dark, a lift is lost on an aerial photo: a white edge keeps it there, and hardly shows on the map.
  add({ id: 'lift-casing', type: 'line', source: 'lifts', minzoom: 9,
        paint: { 'line-color': '#ffffff', 'line-width': width(1.2, 3.8), 'line-opacity': 0.7 } });
  add({ id: 'lifts', type: 'line', source: 'lifts', minzoom: 9,
        paint: { 'line-color': '#4d4d4d', 'line-width': width(0.4, 1.6) } });
  // A white casing keeps neighbouring runs apart and lifts them off the basemap.
  add({ id: 'run-casing', type: 'line', source: 'runs', filter: isLine, layout: ROUND,
        paint: { 'line-color': '#ffffff', 'line-width': width(1.8, 8.5), 'line-opacity': 0.9 } });
  add({ id: 'runs', type: 'line', source: 'runs', filter: ['all', isLine, ['!', isDashed]], layout: ROUND,
        paint: { 'line-color': difficulty, 'line-width': width(1.1, 5) } });
  add({ id: 'runs-dashed', type: 'line', source: 'runs', filter: ['all', isLine, isDashed],
        paint: { 'line-color': difficulty, 'line-width': width(1.1, 5), 'line-dasharray': [2.5, 1.5] } });
  add({ id: 'segments', type: 'line', source: 'segments', layout: { ...ROUND, visibility: 'none' },
        paint: { 'line-color': colourBy(COLOURINGS.steepness), 'line-width': width(1.1, 5) } });
  add({ id: 'run-selected', type: 'line', source: 'runs', filter: ['==', ['get', 'id'], ''], layout: ROUND,
        paint: { 'line-color': '#191919', 'line-width': width(4, 13), 'line-opacity': 0.3 } });

  // Lift stations, shown while a start or an end is being picked.
  above({ id: 'stations', type: 'circle', source: 'stations', minzoom: 10, layout: { visibility: 'none' },
        paint: { 'circle-color': '#ffffff', 'circle-radius': 4, 'circle-stroke-color': ACCENT, 'circle-stroke-width': 2 } });
  // New snow in the forecast, one circle per ski area, while zoomed out. Area grows with the snow.
  above({ id: 'snow', type: 'circle', source: 'snow', maxzoom: 10,
        paint: { 'circle-color': '#257de0', 'circle-opacity': 0.5,
                 'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'snow_next_cm']], 0, 3, 10, 24],
                 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  // Wide and invisible: the pointer only has to come near a run. A finger is wider than a mouse.
  top({ id: 'run-hit', type: 'line', source: 'runs', filter: isLine,
        paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': TOUCH ? 30 : 16 } });
}

/** The stretches coloured by how the sun strikes them: `sun` is its azimuth and elevation in degrees. */
export function paintSun(sun) {
  const [shade, ...lit] = COLOURINGS.sun.classes.map((c) => c.colour);
  map.setPaintProperty('segments', 'line-color', sun.elevation <= 0 ? shade
    : ['step', sunShareExpression(sun), shade, ...SUN_STEPS.flatMap((step, i) => [step, lit[i]])]);
}

/** Switches the runs to another colouring. The sun colouring needs to know where the sun stands. */
export function applyColouring(key, sun) {
  const colouring = COLOURINGS[key];
  const whole = !colouring.bySegment;                 // one colour per run, or per stretch of it
  setVisible('segments', !whole);
  setVisible('runs', whole);
  setVisible('runs-dashed', key === 'difficulty');
  if (whole) {
    map.setPaintProperty('runs', 'line-color', colourBy(colouring));
    map.setFilter('runs', key === 'difficulty' ? ['all', isLine, ['!', isDashed]] : isLine);
  } else if (key === 'sun') {
    paintSun(sun);
  } else {
    map.setPaintProperty('segments', 'line-color', colourBy(colouring));
  }
  map.setPaintProperty('run-areas', 'fill-color', whole ? colourBy(colouring) : '#8a8a8a');
}
