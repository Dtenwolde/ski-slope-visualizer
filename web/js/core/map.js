// The map: basemap, terrain, and the layers every mode shares. A mode adds its own
// sources and layers on top of these (addSource, addLayer).
const css = getComputedStyle(document.querySelector('.viz-root'));
/** A colour the stylesheet names: cssVar('--accent'). */
export const cssVar = (name) => css.getPropertyValue(name).trim();
export const ACCENT = cssVar('--accent');
const QUERY = '#c2185b';   // what the SQL console draws

export const SWITZERLAND = [[5.9, 45.8], [10.55, 47.85]];
export const NARROW = matchMedia('(max-width: 860px) and (orientation: portrait), (max-height: 500px)');   // the small-screen layouts (see style.css)
export const TOUCH = matchMedia('(pointer: coarse)').matches;
export const CLICK = TOUCH ? 'Tap' : 'Click';

// Pieces of MapLibre style that the modes' layers are made of.
/** The colour of a feature by one of its properties: `colouring` is { property, classes: [{ key, colour }], fallback }. */
export const colourBy = (colouring) => ['match', ['get', colouring.property],
  ...colouring.classes.flatMap((c) => [c.key, c.colour]), colouring.fallback];
export const isLine = ['==', ['geometry-type'], 'LineString'];
export const width = (at8, at15) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, at8, 15, at15];
export const ROUND = { 'line-cap': 'round', 'line-join': 'round' };
const EMPTY = { type: 'FeatureCollection', features: [] };

export const map = new maplibregl.Map({
  container: 'map',
  style: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json',
  bounds: SWITZERLAND,
  maxPitch: 75,
  hash: 'map',            // the camera lives in the address, next to the page's own state
  attributionControl: false,   // added by credit(), once the mode is known
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));
// "Where am I": a dot that follows the device. The position stays in the browser.
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }));
// `mapStyled`: the basemap's style is there, and layers can be added. `mapLoaded`: its first tiles are drawn too.
export const mapStyled = new Promise((resolve) => map.once('style.load', resolve));
export const mapLoaded = new Promise((resolve) => map.on('load', resolve));

/**
 * The licences of everything the page shows, behind the ⓘ in the map's corner. The
 * sources on the map carry their own; `custom` names what a mode fetches besides.
 */
export function credit(custom) {
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: custom }));
  // On a small map the opened credits would cover a good part of it: they start folded behind the ⓘ.
  if (NARROW.matches) {
    mapLoaded.then(() => {
      const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      credits?.classList.remove('maplibregl-compact-show');
      credits?.removeAttribute('open');
    });
  }
}

// Under the first label layer, so that place names stay readable.
const labels = () => map.getStyle().layers.find((l) => l.type === 'symbol')?.id;

/**
 * Holds the middle of the map to the ground while the map moves by itself, and after.
 *
 * A zoom level says how large the ground at the middle of the map is drawn, so the map
 * has to know how high that ground is. When MapLibre 5.24 moves the camera by itself
 * (flyTo, easeTo, fitBounds), it reckons that height for every frame and then writes the
 * state the move began with over it, and it never lifts the hold it puts on the height
 * for the move. The middle then stays as high as where the move began, and the picture
 * comes out too large or too small by the difference: a flight to a view from zoom 14
 * of a place 400 m higher shows it an eighth too large, and a route that was to fill
 * the map runs off its edges.
 *
 * A move by hand is left as MapLibre has it: the height is held while the map is
 * dragged, so that the picture does not swell and shrink over every ridge.
 */
function keepToTheGround() {
  let unaided = false;                 // the map is moving, and no hand moved it
  map.on('movestart', (event) => { unaided = !event.originalEvent; });
  map.on('moveend', () => { unaided = false; });
  map.transformCameraUpdate = (next) => {
    const ground = unaided && map.isEasing() ? map.queryTerrainElevation(next.center) : null;
    return ground == null ? {} : { elevation: ground };
  };
  // Where the ground at the end of a move was not loaded yet, once it is. A jump to where
  // the map is already sets the height, and changes nothing else.
  map.on('idle', () => {
    const ground = map.queryTerrainElevation(map.getCenter());
    if (ground != null && Math.abs(ground - map.getCenterElevation()) > 5) map.jumpTo({ center: map.getCenter() });
  });
}

/** The terrain, and the layers every mode shares: what the SQL console draws and what the panel points at. */
export function addBaseLayers() {
  map.addSource('dem', {
    type: 'raster-dem',
    tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
    encoding: 'terrarium', tileSize: 512, maxzoom: 12,
    attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
  });
  map.setTerrain({ source: 'dem', exaggeration: 1.3 });
  keepToTheGround();
  addSource('query');
  addSource('hover');
  const add = (layer) => map.addLayer(layer, labels());

  add({ id: 'query-fill', type: 'fill', source: 'query', filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': QUERY, 'fill-opacity': 0.14 } });
  add({ id: 'query-line', type: 'line', source: 'query', filter: ['!=', ['geometry-type'], 'Point'], layout: ROUND,
        paint: { 'line-color': QUERY, 'line-width': width(1.6, 5) } });
  add({ id: 'query-point', type: 'circle', source: 'query', filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-color': QUERY, 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  // What the panel points at: a stretch of a line, a place, a point along a line.
  add({ id: 'hover-leg', type: 'line', source: 'hover', filter: ['==', ['geometry-type'], 'LineString'], layout: ROUND,
        paint: { 'line-color': ACCENT, 'line-width': width(4, 13) } });
  add({ id: 'hover-ring', type: 'circle', source: 'hover', filter: ['==', ['get', 'kind'], 'ring'],
        paint: { 'circle-radius': 17, 'circle-opacity': 0, 'circle-stroke-color': ACCENT, 'circle-stroke-width': 3 } });
  add({ id: 'hover-dot', type: 'circle', source: 'hover', filter: ['==', ['get', 'kind'], 'dot'],
        paint: { 'circle-color': '#191919', 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
}

/** A GeoJSON source for a mode's own shapes, empty until setData fills it. */
export function addSource(id, options = {}) {
  map.addSource(id, { type: 'geojson', data: EMPTY, ...options });
}

// Where a mode's layer goes among the shared ones, from the ground up.
const SLOTS = {
  below: () => 'query-fill',     // under what the SQL console draws: the mode's own picture
  above: () => 'hover-leg',      // over it, under what the panel points at: markers
  top: labels,                   // over everything but the place names: what catches the pointer
};
/** Adds a layer of a mode, after addBaseLayers. `slot`: 'below' (the default), 'above' or 'top'. */
export function addLayer(layer, slot = 'below') {
  map.addLayer(layer, SLOTS[slot]());
}

export const setData = (source, data) => map.getSource(source).setData(data ?? EMPTY);

export function setVisible(layers, visible) {
  for (const id of [].concat(layers)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

/** Moves the camera to a box, with room around it: less room on a small map, where fixed margins would not fit. */
export function fitTo(box, { padding, ...options }) {
  const { clientWidth, clientHeight } = map.getContainer();
  map.fitBounds(box, { padding: Math.min(padding, Math.floor(Math.min(clientWidth, clientHeight) / 6)), ...options });
}

// What the panel points at on the map: features in the "hover" source. A line is drawn
// as a line; a point is a ring around a place or a dot along a line (mark).
export const hover = (features) => setData('hover', features && { type: 'FeatureCollection', features });
export const mark = (kind, [lon, lat]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { kind } });

/**
 * A small round marker with a number or a letter that stays where it is put and can be
 * clicked: where a stage begins. Returns the marker's remove().
 */
export function badge(text, [lon, lat], { title, onClick, current = false }) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'badge';
  element.textContent = text;
  element.title = title;
  element.setAttribute('aria-label', title);
  if (current) element.setAttribute('aria-current', 'true');
  element.addEventListener('click', (event) => { event.stopPropagation(); onClick(); });
  const marker = new maplibregl.Marker({ element }).setLngLat([lon, lat]).addTo(map);
  return () => marker.remove();
}

/** A round marker with a letter, for the stops of a route. */
export function pin(letter, onMoved) {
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
