// The map: basemap, terrain, and one layer per thing the page draws.
/* global maplibregl */
import { sunShareExpression, SUN_STEPS } from './sun.js';

const css = getComputedStyle(document.querySelector('.viz-root'));
export const ink = (name) => css.getPropertyValue(`--piste-${name}`).trim();
export const ACCENT = css.getPropertyValue('--accent').trim();
const QUERY = '#c2185b';   // what the SQL console draws

export const SWITZERLAND = [[5.9, 45.8], [10.55, 47.85]];
export const NARROW = matchMedia('(max-width: 860px) and (orientation: portrait), (max-height: 500px)');   // the small-screen layouts (see style.css)
export const TOUCH = matchMedia('(pointer: coarse)').matches;

/**
 * The ways to colour the runs. Each class has a fixed key and a fixed colour, so a filter
 * never repaints the rest. The sets were checked with the dataviz validator:
 *   steepness  one hue, light to dark (ordinal)
 *   facing     four hues, every pair apart for colour-blind and normal vision
 *   sun        one hue, light to dark, for how squarely the sun strikes (ordinal); shade is a muted slate
 */
export const MODES = {
  difficulty: {
    label: 'Difficulty', property: 'colour', fallback: ink('unknown'),
    classes: [
      { key: 'green',   label: 'Green · novice',        colour: ink('green') },
      { key: 'blue',    label: 'Blue · easy',           colour: ink('blue') },
      { key: 'red',     label: 'Red · intermediate',    colour: ink('red') },
      { key: 'black',   label: 'Black · advanced',      colour: ink('black') },
      { key: 'yellow',  label: 'Yellow · itinerary',    colour: ink('yellow'), dashed: true },
      { key: 'unknown', label: 'Not tagged',            colour: ink('unknown') },
    ],
    note: '',     // piste colours need no explaining
  },
  steepness: {
    label: 'Steepness', property: 'steepness', fallback: '#8a8a8a', bySegment: true,
    classes: [
      { key: 1, label: 'Under 15 %',    colour: '#c3a6f2' },
      { key: 2, label: '15 to 25 %',    colour: '#a07ee9' },
      { key: 3, label: '25 to 40 %',    colour: '#7c57dc' },
      { key: 4, label: '40 to 60 %',    colour: '#5a37b5' },
      { key: 5, label: '60 % and over', colour: '#391d7c' },
    ],
    note: 'The gradient measured along each run from its elevation profile, smoothed over about 75 m. '
        + 'The Swiss guideline allows a blue run up to 25 % and a red one up to 40 %.',
  },
  facing: {
    label: 'Facing', property: 'facing', fallback: '#8a8a8a',
    classes: [
      { key: 'north',   label: 'North',     colour: '#257de0' },
      { key: 'east',    label: 'East',      colour: '#00b894' },
      { key: 'south',   label: 'South',     colour: '#f47230' },
      { key: 'west',    label: 'West',      colour: '#a3206b' },
      { key: 'unknown', label: 'Too short to tell', colour: '#8a8a8a' },
    ],
    note: 'The direction a run descends in, from its top to its bottom. North-facing runs keep their snow '
        + 'longest; south-facing ones get the sun.',
  },
  sun: {
    label: 'Sun', property: 'sun', fallback: '#8a8a8a', bySegment: true,
    classes: [      // by how squarely the sun strikes the stretch, see sun.js
      { key: 0, label: 'Shade',       colour: '#5f7391' },
      { key: 1, label: 'Grazing sun', colour: '#f09a3e' },
      { key: 2, label: 'Sun',         colour: '#d9650f' },
      { key: 3, label: 'Full sun',    colour: '#9c3d08' },
    ],
    note: 'How the sun strikes each stretch at that time, from its gradient and the direction it descends in. '
        + 'A stretch that faces away from the sun lies in its own shade. Not counted: the shadow of the mountain '
        + 'across the valley, which in midwinter reaches far, and clouds.',
  },
};

/** EAWS danger levels and their colours, as on every European avalanche bulletin. */
export const DANGER = [
  { level: 1, name: 'low',          colour: '#ccff66' },
  { level: 2, name: 'moderate',     colour: '#ffff00' },
  { level: 3, name: 'considerable', colour: '#ff9900' },
  { level: 4, name: 'high',         colour: '#ff0000' },
  { level: 5, name: 'very high',    colour: '#7a0019' },
];

const colourBy = (mode) => ['match', ['get', mode.property],
  ...mode.classes.flatMap((c) => [c.key, c.colour]), mode.fallback];
const isLine = ['==', ['geometry-type'], 'LineString'];
const isDashed = ['==', ['get', 'colour'], 'yellow'];
const width = (at8, at15) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, at8, 15, at15];
const EMPTY = { type: 'FeatureCollection', features: [] };

export function createMap() {
  const map = new maplibregl.Map({
    container: 'map',
    style: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json',
    bounds: SWITZERLAND,
    maxPitch: 75,
    hash: 'map',            // the camera lives in the address, next to the page's own state
    // The licences of everything the page shows, behind the ⓘ in the map's corner.
    attributionControl: { compact: true, customAttribution: [
      '<a href="https://open-meteo.com/" title="Forecast">Open-Meteo</a> (CC BY 4.0)',
      '<a href="https://www.slf.ch" title="Avalanche bulletin and measured snow depths: WSL Institute for Snow and Avalanche Research SLF">SLF</a> (CC BY 4.0)',
    ] },
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));
  // "Where am I": a dot that follows the device. The position stays in the browser.
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }));
  // On a small map the opened credits would cover a good part of it: they start folded behind the ⓘ.
  if (NARROW.matches) {
    map.once('load', () => {
      const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      credits?.classList.remove('maplibregl-compact-show');
      credits?.removeAttribute('open');
    });
  }
  return map;
}

export function addLayers(map) {
  map.addSource('dem', {
    type: 'raster-dem',
    tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
    encoding: 'terrarium', tileSize: 512, maxzoom: 12,
    attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
  });
  map.setTerrain({ source: 'dem', exaggeration: 1.3 });

  const credit = '<a href="https://openskimap.org" title="Runs, lifts and ski areas">OpenSkiMap</a>, © OpenStreetMap contributors (ODbL)';
  for (const id of ['danger', 'lifts', 'segments', 'reach', 'route', 'stations', 'snow', 'query', 'hover']) {
    map.addSource(id, { type: 'geojson', data: EMPTY });
  }
  // No promoteId: MapLibre reads a feature id that starts with digits as a number, and a run's id
  // (a hash) that starts with twenty of them does not fit the tile, which then fails as a whole.
  map.addSource('runs', { type: 'geojson', data: EMPTY, attribution: credit });

  // Under the first label layer, so that place names stay readable.
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  const add = (layer) => map.addLayer(layer, before);
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const difficulty = colourBy(MODES.difficulty);

  add({ id: 'danger', type: 'fill', source: 'danger', layout: { visibility: 'none' },
        paint: { 'fill-color': ['match', ['get', 'level'], ...DANGER.flatMap((d) => [d.level, d.colour]), '#c4c4c4'],
                 'fill-opacity': 0.32 } });
  add({ id: 'danger-edge', type: 'line', source: 'danger', layout: { visibility: 'none' },
        paint: { 'line-color': '#666666', 'line-width': 0.6, 'line-opacity': 0.7 } });
  add({ id: 'run-areas', type: 'fill', source: 'runs', filter: ['!', isLine],
        paint: { 'fill-color': difficulty, 'fill-opacity': 0.22 } });
  // What can be reached, and the route: wide and translucent, under the runs they follow.
  add({ id: 'reach', type: 'line', source: 'reach', layout: round,
        paint: { 'line-color': ACCENT, 'line-width': width(5, 18), 'line-opacity': 0.4 } });
  add({ id: 'route', type: 'line', source: 'route', layout: round,
        paint: { 'line-color': ACCENT, 'line-width': width(7, 22), 'line-opacity': 0.62 } });
  add({ id: 'lifts', type: 'line', source: 'lifts', minzoom: 9,
        paint: { 'line-color': '#4d4d4d', 'line-width': width(0.4, 1.6) } });
  // A white casing keeps neighbouring runs apart and lifts them off the basemap.
  add({ id: 'run-casing', type: 'line', source: 'runs', filter: isLine, layout: round,
        paint: { 'line-color': '#ffffff', 'line-width': width(1.8, 8.5), 'line-opacity': 0.9 } });
  add({ id: 'runs', type: 'line', source: 'runs', filter: ['all', isLine, ['!', isDashed]], layout: round,
        paint: { 'line-color': difficulty, 'line-width': width(1.1, 5) } });
  add({ id: 'runs-dashed', type: 'line', source: 'runs', filter: ['all', isLine, isDashed],
        paint: { 'line-color': difficulty, 'line-width': width(1.1, 5), 'line-dasharray': [2.5, 1.5] } });
  add({ id: 'segments', type: 'line', source: 'segments', layout: { ...round, visibility: 'none' },
        paint: { 'line-color': colourBy(MODES.steepness), 'line-width': width(1.1, 5) } });
  add({ id: 'run-selected', type: 'line', source: 'runs', filter: ['==', ['get', 'id'], ''], layout: round,
        paint: { 'line-color': '#191919', 'line-width': width(4, 13), 'line-opacity': 0.3 } });

  add({ id: 'query-fill', type: 'fill', source: 'query', filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': QUERY, 'fill-opacity': 0.14 } });
  add({ id: 'query-line', type: 'line', source: 'query', filter: ['!=', ['geometry-type'], 'Point'], layout: round,
        paint: { 'line-color': QUERY, 'line-width': width(1.6, 5) } });
  add({ id: 'query-point', type: 'circle', source: 'query', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-color': QUERY, 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });

  // Lift stations, shown while a start or an end is being picked.
  add({ id: 'stations', type: 'circle', source: 'stations', minzoom: 10, layout: { visibility: 'none' },
        paint: { 'circle-color': '#ffffff', 'circle-radius': 4, 'circle-stroke-color': ACCENT, 'circle-stroke-width': 2 } });
  // New snow in the forecast, one circle per ski area, while zoomed out. Area grows with the snow.
  add({ id: 'snow', type: 'circle', source: 'snow', maxzoom: 10,
        paint: { 'circle-color': '#257de0', 'circle-opacity': 0.5,
                 'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'snow_next_cm']], 0, 3, 10, 24],
                 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  // What the panel points at: a leg of the route, a ski area, a point along a run.
  add({ id: 'hover-leg', type: 'line', source: 'hover', filter: ['==', ['geometry-type'], 'LineString'], layout: round,
        paint: { 'line-color': ACCENT, 'line-width': width(4, 13) } });
  add({ id: 'hover-ring', type: 'circle', source: 'hover', filter: ['==', ['get', 'kind'], 'ring'],
        paint: { 'circle-radius': 17, 'circle-opacity': 0, 'circle-stroke-color': ACCENT, 'circle-stroke-width': 3 } });
  add({ id: 'hover-dot', type: 'circle', source: 'hover', filter: ['==', ['get', 'kind'], 'dot'],
        paint: { 'circle-color': '#191919', 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
  // Wide and invisible: the pointer only has to come near a run. A finger is wider than a mouse.
  add({ id: 'run-hit', type: 'line', source: 'runs', filter: isLine,
        paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': TOUCH ? 30 : 16 } });
}

export const setData = (map, source, data) => map.getSource(source).setData(data ?? EMPTY);

export function setVisible(map, layers, visible) {
  for (const id of [].concat(layers)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

/** The stretches coloured by how the sun strikes them: `sun` is its azimuth and elevation in degrees. */
export function paintSun(map, sun) {
  const [shade, ...lit] = MODES.sun.classes.map((c) => c.colour);
  map.setPaintProperty('segments', 'line-color', sun.elevation <= 0 ? shade
    : ['step', sunShareExpression(sun), shade, ...SUN_STEPS.flatMap((step, i) => [step, lit[i]])]);
}

/** Switches the runs to another colouring. The sun colouring needs to know where the sun stands. */
export function applyMode(map, key, sun) {
  const mode = MODES[key];
  const whole = !mode.bySegment;                 // one colour per run, or per stretch of it
  setVisible(map, 'segments', !whole);
  setVisible(map, 'runs', whole);
  setVisible(map, 'runs-dashed', key === 'difficulty');
  if (whole) {
    map.setPaintProperty('runs', 'line-color', colourBy(mode));
    map.setFilter('runs', key === 'difficulty' ? ['all', isLine, ['!', isDashed]] : isLine);
  } else if (key === 'sun') {
    paintSun(map, sun);
  } else {
    map.setPaintProperty('segments', 'line-color', colourBy(mode));
  }
  map.setPaintProperty('run-areas', 'fill-color', whole ? colourBy(mode) : '#8a8a8a');
}

/** A round marker with a letter, for the ends of a route. */
export function pin(map, letter, onMoved) {
  const element = document.createElement('div');
  element.className = 'pin';
  element.textContent = letter;
  const marker = new maplibregl.Marker({ element, draggable: true });
  marker.on('dragend', () => { const p = marker.getLngLat(); onMoved(p.lng, p.lat); });
  return {
    show(lon, lat) { marker.setLngLat([lon, lat]).addTo(map); },
    hide() { marker.remove(); },
  };
}
