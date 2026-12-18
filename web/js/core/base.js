// What lies under the lines. The page opens on swisstopo's light base map, drawn from
// vector tiles (map.js). Two pictures of the country can take its place, both cut into
// tiles by swisstopo: its aerial photos, and its national map, in the winter edition
// where a mode asks for that. A picture is laid over the base map's shapes, which are
// hidden meanwhile, so that their tiles are not fetched for nothing. Over the photos the
// base map's place names stay, in white; the national map has names of its own.
//
// The choice is in the address (base=…), so that a link opens on the same view, and the
// one made by hand is remembered for the next visit.
import { map } from './map.js';
import { $, h } from './util.js';
import { initial, keep } from './url.js';

/**
 * `picture(winter)`: swisstopo's name for the tiles. `names`: the base map's place names
 * stay over it. `drawn`: it is another map at every zoom level, drawn for that scale.
 */
const BASES = {
  map: { label: 'Map', title: 'A plain map' },
  satellite: { label: 'Satellite', title: 'Aerial photos (swisstopo SWISSIMAGE)',
               picture: () => 'ch.swisstopo.swissimage', maxzoom: 20, names: true },
  topo: { label: 'Topo', title: 'The national map of Switzerland (swisstopo)',
          picture: (winter) => winter ? 'ch.swisstopo.pixelkarte-farbe-winter' : 'ch.swisstopo.pixelkarte-farbe', maxzoom: 19, drawn: true },
};
const DEFAULT = 'map';
const tiles = (picture) => `https://wmts.geo.admin.ch/1.0.0/${picture}/default/current/3857/{z}/{x}/{y}.jpeg`;
const COVERED = [5.140242, 45.398181, 11.47757, 48.230651];   // beyond this box there are no tiles
const layerOf = (id) => `base-${id}`;

// Place names over a photo, as swisstopo's own photo map writes them.
const OVER_A_PHOTO = { 'text-color': 'rgba(255, 255, 250, 1)', 'text-halo-color': 'rgba(48, 48, 48, 1)', 'text-halo-width': 1.5, 'text-halo-blur': 1 };

const REMEMBERED = 'ski-base';      // every site at this origin shares one store: hence "ski-"
const known = (id) => Object.hasOwn(BASES, id ?? '') ? id : null;
function remembered() {
  try { return localStorage.getItem(REMEMBERED); } catch { return null; }   // no store: nothing remembered
}

let current = known(initial.base) ?? known(remembered()) ?? DEFAULT;
let shown = DEFAULT;                // what the map shows: the base map, until addBases() has run
let shapes = null;                  // the base map's own layers but its names: [id]
let names = [];                     // its names: [{ id, lone, paint }]

const buttons = Object.entries(BASES).map(([id, base]) => h('button', {
  type: 'button', role: 'radio', title: base.title, 'data-base': id, onclick: () => choose(id) }, base.label));
$('base').replaceChildren(...buttons);
said();

/** The choice, in the buttons and in the address. */
function said() {
  for (const button of buttons) button.setAttribute('aria-checked', String(button.dataset.base === current));
  keep('base', current === DEFAULT ? null : current, { everyMode: true });
}

function choose(id) {
  try { localStorage.setItem(REMEMBERED, id); } catch { /* not remembered, then */ }
  current = id;
  said();
  show();
}

/** Brings the map to the choice, once its style is there. */
function show() {
  if (!shapes || shown === current) return;
  const base = BASES[current];
  const picture = Boolean(base.picture);
  for (const id of Object.keys(BASES)) {
    if (BASES[id].picture) map.setLayoutProperty(layerOf(id), 'visibility', id === current ? 'visible' : 'none');
  }
  for (const id of shapes) map.setLayoutProperty(id, 'visibility', picture ? 'none' : 'visible');
  for (const name of names) {
    map.setLayoutProperty(name.id, 'visibility', !picture || (base.names && !name.lone) ? 'visible' : 'none');
    for (const [property, value] of Object.entries(name.paint)) {
      map.setPaintProperty(name.id, property, picture ? OVER_A_PHOTO[property] : value);
    }
  }
  shown = current;
}

// MapLibre asks for finer tiles where the ground is nearer the camera: in a tilted view,
// and on a mountain seen from above, the terrain being in relief. Tiles of two levels of
// a drawn map do not fit together, though: each level is a map of its own. In a tilted
// view that reads as distance. From above it reads as a fault, so there one level is
// asked for. The numbers are MapLibre's (setSourceTileLodParams): how many levels a view
// may hold at most, 9.314 being its own choice.
const FROM_ABOVE = 25;              // degrees of pitch up to which a view counts as from above
const LEVELS = { above: 1, tilted: 9.314 }, TILE_RATIO = 3;
let above = null;
function level() {
  const now = map.getPitch() <= FROM_ABOVE;
  if (now === above) return;
  above = now;
  for (const [id, base] of Object.entries(BASES)) {
    if (base.drawn) map.setSourceTileLodParams(now ? LEVELS.above : LEVELS.tilted, TILE_RATIO, layerOf(id));
  }
}

/**
 * Call the moment the basemap's style is there, before any other layer is added: the
 * pictures go over the base map's shapes and under everything the page adds, and the
 * tiles of what the chosen basemap hides are not asked for.
 * `winter`: the national map in its winter edition, with ski and snowshoe routes.
 */
export function addBases({ winter = false } = {}) {
  const layers = map.getStyle().layers.filter((layer) => (layer.layout?.visibility ?? 'visible') === 'visible');
  const under = layers.find((layer) => layer.type === 'symbol')?.id;
  shapes = layers.filter((layer) => layer.type !== 'symbol' && layer.type !== 'background').map((layer) => layer.id);
  names = layers.filter((layer) => layer.type === 'symbol').map(({ id, 'source-layer': of = '' }) => {
    // A name without a halo stands on a plate of its own, such as a road's number: it is left as it is.
    const haloed = (map.getPaintProperty(id, 'text-halo-width') ?? 0) !== 0;
    return {
      id,
      lone: /contour/.test(of),       // says something about a shape that is hidden: the height of a contour line
      paint: haloed ? Object.fromEntries(Object.keys(OVER_A_PHOTO).map((property) => [property, map.getPaintProperty(id, property) ?? null])) : {},
    };
  });
  for (const [id, base] of Object.entries(BASES)) {
    if (!base.picture) continue;
    // Nothing is fetched for a layer that is not shown.
    map.addSource(layerOf(id), { type: 'raster', tiles: [tiles(base.picture(winter))], tileSize: 256, maxzoom: base.maxzoom,
                                 bounds: COVERED, attribution: '© swisstopo' });
    map.addLayer({ id: layerOf(id), type: 'raster', source: layerOf(id), layout: { visibility: 'none' } }, under);
  }
  level();
  map.on('pitch', level);
  show();
}
