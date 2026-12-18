// Keeping an area: the map of what is in view is fetched down to its finest level and
// held apart from what is merely looked at, so that it is there on the mountain, where
// there is no connection. The button is behind "Layers", under the basemaps, because what
// is kept is the map as it is chosen there:
//
//   the base map        its shapes and its relief, from the country as a whole down to
//                       their finest level, and its fonts and symbols
//   the terrain         likewise
//   the picture chosen  the aerial photos or the national map, down to the level where a
//                       closer look shows little more; and the steep slopes, if they are on
//   the mode's regions  what the mode reads region by region, where it does (keepArea in
//                       ../modes.js). The rest of its data the page holds whole anyway.
//
// How many tiles that is, what they weigh and how much one press may fetch is in area.js.
// The service worker does the fetching (intoAreas in offline.js), a few files at a time,
// into a store of its own that it answers from and never trims (AREAS in ../../sw.js):
// what is looked at afterwards does not push a kept area out. The list of the areas lies
// in that same store, so that the list and what it lists come and go together.
import { map } from './map.js';
import { pictures } from './base.js';
import { intoAreas, newerWorker, persist, workerReady } from './offline.js';
import { $, h, fmt } from './util.js';
import { FROM, AT_ONCE, PACE_MS, MOST_KEPT, weightOf, plan, addressesOf, covers, toDropOf, megabytes } from './area.js';

const STORE = 'ski-areas-v1';                    // AREAS in sw.js
// The list of the areas, in that store under an address of this site's. No such file is ever fetched.
const LIST = new URL('../../kept-areas.json', import.meta.url).href;
/** The letters of Swiss names lie in the first two ranges of a font; a range beyond them is kept if this visit has shown it. */
const RANGES = ['0-255', '256-511'];

const store = () => caches.open(STORE);
/** The areas kept: [{ id, name, box, kinds, files, mode, bytes, asked, part, at }]. `part`: not all of it was fetched. */
async function listed() {
  try {
    return await (await (await store()).match(LIST))?.json() ?? [];
  } catch {
    return [];
  }
}
const write = async (areas) => (await store()).put(LIST, new Response(JSON.stringify(areas), { headers: { 'content-type': 'application/json' } }));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The kinds of tile the map is made of now, each with the levels worth keeping: what plan() in area.js takes. */
function kindsShown() {
  const zoom = map.getZoom();
  const boxOf = (source) => {
    const within = source.tileBounds?.bounds;
    return within ? [within.getWest(), within.getSouth(), within.getEast(), within.getNorth()] : undefined;
  };
  const kinds = [];
  for (const [id, { type }] of Object.entries(map.getStyle().sources)) {
    if (type !== 'vector' && type !== 'raster-dem') continue;
    const source = map.getSource(id);
    if (!source?.tiles?.length || source.scheme === 'tms') continue;
    // The terrain is asked for one level coarser than the map is drawn at.
    const shown = Math.max(0, Math.min(source.maxzoom, Math.floor(zoom) - (type === 'raster-dem' ? 1 : 0)));
    kinds.push({ tiles: [...source.tiles], from: Math.max(FROM, source.minzoom), finest: source.maxzoom, shown, within: boxOf(source), weight: weightOf(type) });
  }
  for (const picture of pictures()) {
    const source = map.getSource(picture.source);
    // A picture's tiles are half the size of the base map's: it is drawn a level finer.
    const shown = Math.min(source.maxzoom, Math.round(zoom + Math.log2(512 / source.tileSize)));
    kinds.push({ tiles: picture.tiles, from: FROM, finest: Math.max(picture.sharp, shown), shown, within: picture.within, weight: () => picture.kb });
  }
  return kinds;
}

/**
 * The fonts and symbols of the map: every font a layer names, the fonts this visit has
 * fetched besides, and the symbols for this screen and for a sharper one.
 */
function filesOfTheMap() {
  const style = map.getStyle();
  const stacks = new Set();
  const within = (value) => {                    // a font may be chosen by an expression: ['literal', [fonts]] somewhere in it
    if (!Array.isArray(value)) return;
    if (value[0] === 'literal' && Array.isArray(value[1])) stacks.add(value[1].join(','));
    else value.forEach(within);
  };
  for (const layer of style.layers) {
    const fonts = layer.layout?.['text-font'];
    if (Array.isArray(fonts) && fonts.every((font) => typeof font === 'string')) stacks.add(fonts.join(','));
    else within(fonts);
  }
  const files = [];
  if (style.glyphs) {
    for (const fonts of stacks) for (const range of RANGES) files.push(style.glyphs.replace('{fontstack}', fonts).replace('{range}', range));
    const fonts = style.glyphs.split('{')[0];
    files.push(...performance.getEntriesByType('resource').map((entry) => entry.name).filter((url) => url.startsWith(fonts)));
  }
  if (typeof style.sprite === 'string') files.push(`${style.sprite}.png`, `${style.sprite}@2x.png`);
  return [...new Set(files.map((url) => new URL(url).href))];
}

/** The layers that write the base map's places, and so the source and the layer of its tiles that the places are in. */
const placeLayers = () => map.getStyle().layers.filter((layer) => layer.type === 'symbol' && layer['source-layer'] === 'place');

/**
 * The place nearest the middle of a box among those the map has read: a town or a
 * village before anything smaller. Its name, or null if the map has read none.
 */
function placeIn([[west, south], [east, north]]) {
  const [{ source } = {}] = placeLayers();
  if (!source) return null;
  const lon = (west + east) / 2, lat = (south + north) / 2, squeeze = Math.cos(lat * Math.PI / 180);
  const nameIn = (place) => place.properties['name:latin'] ?? place.properties.name;
  const far = ({ geometry: { coordinates: [x, y] } }) => Math.hypot((x - lon) * squeeze, y - lat);
  const places = map.querySourceFeatures(source, { sourceLayer: 'place' }).filter((place) => place.geometry.type === 'Point' && nameIn(place));
  const towns = places.filter((place) => ['city', 'town', 'village'].includes(place.properties.class));
  const [nearest] = (towns.length ? towns : places).sort((a, b) => far(a) - far(b));
  return nearest ? nameIn(nearest) : null;
}

/**
 * What to call an area: by the place nearest its middle. Under a picture that has names
 * of its own the base map's are hidden and their tiles are not on the map: a layer that
 * draws nothing has them read for a moment, out of what was just kept. Where no place is
 * to be had, the area is called by where its middle lies.
 */
async function nameOf(box) {
  let name = placeIn(box);
  const [{ source } = {}] = placeLayers();
  if (!name && source) {
    const id = 'keep-places';
    map.addLayer({ id, type: 'circle', source, 'source-layer': 'place', paint: { 'circle-radius': 0, 'circle-opacity': 0 } });
    await Promise.race([new Promise((resolve) => map.once('idle', resolve)), wait(5000)]);
    name = placeIn(box);
    map.removeLayer(id);
  }
  const [[west, south], [east, north]] = box;
  return name ?? `${fmt((south + north) / 2, 2)}° N, ${fmt((west + east) / 2, 2)}° E`;
}

/**
 * Wires the button behind "Layers" and lists the areas kept. Call once the mode's layers
 * are on the map. Where the browser has no service worker the button stays hidden: there
 * the page does not open without a connection at all.
 */
export async function keepAreas(mode) {
  if (!globalThis.caches) return;
  await workerReady();

  const box = $('keep'), button = $('keep-area');
  const says = h('p', { class: 'note', role: 'status', hidden: true });
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'How much of the area has been fetched' });
  const choice = h('div', { class: 'choice', hidden: true },
    h('button', { type: 'button', id: 'keep-yes', onclick: () => fetchIt() }, 'Keep it'),
    h('button', { type: 'button', onclick: () => { tell(''); state('idle'); } }, 'Not now'));
  const stop = h('button', { type: 'button', id: 'keep-stop', hidden: true, onclick: () => { stopped = true; stop.disabled = true; } }, 'Stop');
  const list = h('ul', { id: 'kept-areas', 'aria-label': 'The areas kept on this device' });
  box.append(says, bar, choice, stop, list);

  let planned = null, stopped = false;
  function tell(text) {
    says.textContent = text;
    says.hidden = !text;
  }
  /** 'idle': the button. 'asked': what it would take, and the choice. 'fetching': how far it is, and Stop. */
  function state(now) {
    box.dataset.state = now;
    button.hidden = now !== 'idle';
    choice.hidden = now !== 'asked';
    bar.hidden = stop.hidden = now !== 'fetching';
    stop.disabled = false;
    for (const cross of list.querySelectorAll('.drop')) cross.disabled = now === 'fetching';
  }

  function show(areas) {
    list.replaceChildren(...areas.map((area) => h('li', {},
      h('button', { type: 'button', class: 'name', title: 'Shows this area on the map',
                    onclick: () => map.fitBounds(area.box, { padding: 0, pitch: 0, bearing: 0 }) }, area.part ? `${area.name} (part)` : area.name),
      h('span', {}, megabytes(area.bytes)),
      h('button', { type: 'button', class: 'drop', title: `Drops ${area.name} from this device`, 'aria-label': `Drop ${area.name}`,
                    onclick: () => drop(area.id) }, '×'))));
    list.hidden = !areas.length;
  }

  /** The press on the button: what keeping the area in view would take, before anything is fetched. */
  async function ask() {
    if (!navigator.onLine) {
      tell('There is no connection now. An area is kept while there is one.');
      return;
    }
    const area = map.getBounds().toArray().map((corner) => corner.map((degrees) => Number(degrees.toFixed(5))));
    const made = plan(area, kindsShown());
    if (!made) {
      tell('This is too much ground to keep at once. Zoom in on a region and try again.');
      return;
    }
    const held = (await listed()).reduce((sum, kept) => sum + kept.bytes, 0);
    if (held + made.bytes > MOST_KEPT) {
      tell(`The areas kept may take ${megabytes(MOST_KEPT)} in all, and with this one they would take more. Drop one of them first.`);
      return;
    }
    const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.().catch(() => null) ?? {};
    if (quota - usage < made.bytes * 1.1) {
      tell(`This device has not enough room left for this area (${megabytes(made.bytes, { about: true })}).`);
      return;
    }
    const what = ['the map as close in as it goes', ...pictures().map((picture) => picture.words)];
    const all = what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0];
    const about = megabytes(made.bytes, { about: true }).replace(/^a/, 'A');
    tell(made.whole ? `${about} for what is in view: ${all}.`
      : `${about} for what is in view. This is a lot of ground, so it is kept less close in than the map goes: zoom in first to keep a smaller area in full.`);
    planned = { box: area, kinds: made.kinds, files: filesOfTheMap() };
    state('asked');
  }

  /** Fetches what was planned, a few files at a time, and says how it went. */
  async function fetchIt() {
    const area = { id: String(Date.now()), name: placeIn(planned.box) ?? 'An area', ...planned, mode: mode.id, bytes: 0, asked: 0, part: true, at: Date.now() };
    stopped = false;
    bar.value = 0;
    tell('Fetching the map…');
    state('fetching');
    persist();
    // A worker from before areas could be kept gives no answer: the new one is fetched, or comes with a reload.
    const there = await intoAreas([], 4000) ?? (await newerWorker(), await intoAreas([], 4000));
    if (!there) {
      tell('The page has to be loaded again before it can keep an area: reload it and press once more.');
      state('idle');
      return;
    }
    // Listed before anything is fetched, and again now and then, so that it can be dropped whatever becomes of the page.
    const note = async () => write([...(await listed()).filter((other) => other.id !== area.id), area]);
    await note();
    let trouble = null;
    await mode.keepArea?.(area.box).catch(() => { trouble = 'failed'; });
    const urls = addressesOf(area);
    for (let i = 0; i < urls.length && !trouble && !stopped; i += AT_ONCE) {
      const started = performance.now(), some = urls.slice(i, i + AT_ONCE);
      let results = await intoAreas(some);
      const count = () => { area.asked += (results ?? []).filter((result) => result.asked).length; };
      count();
      if (results?.some((result) => result.failed && !result.status && !result.full)) {      // a line that dropped for a moment: once more
        await wait(2000);
        results = await intoAreas(some);
        count();
      }
      if (!results || results.some((result) => result.failed)) trouble = results?.some((result) => result.full) ? 'full' : 'failed';
      area.bytes += (results ?? []).reduce((sum, result) => sum + (result.bytes ?? 0), 0);
      bar.value = Math.min(1, (i + AT_ONCE) / urls.length);
      tell(`Fetching the map… ${fmt(bar.value * 100)} %`);
      if (i % (50 * AT_ONCE) === 0) await note();
      if (results?.some((result) => result.asked)) await wait(PACE_MS - (performance.now() - started));
    }
    area.part = Boolean(trouble) || stopped;
    if (area.bytes) area.name = await nameOf(area.box);
    // What it holds whole goes from the list: an earlier try at the same view, for one. A part takes the place of a part only.
    const others = (await listed()).filter((other) => other.id !== area.id && !(covers(area, other) && (!area.part || other.part)));
    const areas = area.bytes ? [...others, area] : others;
    await write(areas);
    show(areas);
    const size = megabytes(area.bytes);
    tell(!area.bytes ? (stopped ? '' : 'Nothing could be fetched. Try again where the connection is better.')
      : !area.part ? `Kept: ${area.name}, ${size}. It shows without a connection now.`
      : stopped ? `Stopped. ${size} of ${area.name} are kept: × drops them.`
      : trouble === 'full' ? `This device has no room left. ${size} of ${area.name} are kept: × drops them.`
      : `The connection gave out. ${size} of ${area.name} are kept: press again for the rest.`);
    state('idle');
  }

  /** Takes an area off the device: what it alone holds, and then its line in the list. */
  async function drop(id) {
    const areas = await listed();
    const area = areas.find((kept) => kept.id === id);
    if (!area || box.dataset.state === 'fetching') return;
    const others = areas.filter((kept) => kept.id !== id);
    tell(`Dropping ${area.name}…`);
    const files = await store(), gone = toDropOf(area, others);
    for (let i = 0; i < gone.length; i += 50) await Promise.all(gone.slice(i, i + 50).map((address) => files.delete(address, { ignoreVary: true })));
    await write(others);
    show(others);
    tell(`${area.name} is dropped.`);
  }

  button.addEventListener('click', ask);
  show(await listed());
  state('idle');
  box.hidden = false;

  // What the mode keeps region by region is asked for again on a later visit: a region
  // whose file has changed since is fetched anew, the others are there already.
  if (mode.keepArea) {
    setTimeout(async () => {
      for (const area of navigator.onLine ? await listed() : []) if (area.mode === mode.id) await mode.keepArea(area.box).catch(() => {});
    }, 15_000);
  }
}
