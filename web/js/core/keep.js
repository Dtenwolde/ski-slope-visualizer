// Keeping an area: the map of what is in view is fetched down to its finest level and
// held apart from what is merely looked at, so that it is there on the mountain, where
// there is no connection. Its place on the map is "Offline", beside "Layers": the two are
// headings of one card and open one at a time. Under "Offline" are the button, the areas
// kept so far, and what the page says about them. While it asks what a press would take,
// and while it fetches, the card is no more than a line or two and its buttons, so that
// on a small map the ground in question stays in sight. What is kept is the map as it is
// chosen under "Layers":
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
import { map, NARROW } from './map.js';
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
 * Wires "Offline" on the map and lists the areas kept. Call once the mode's layers are on
 * the map. Where the browser has no service worker the heading stays hidden: there the
 * page does not open without a connection at all.
 */
export async function keepAreas(mode) {
  if (!globalThis.caches) return;
  await workerReady();

  const card = $('layers'), head = $('offline-toggle'), layers = $('layers-list'), box = $('keep'), button = $('keep-area');
  const says = h('p', { class: 'note', role: 'status', hidden: true });
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'How much of the area has been fetched' });
  const yes = h('button', { type: 'button', id: 'keep-yes', onclick: () => fetchIt() }, 'Keep it');
  const choice = h('div', { class: 'choice', hidden: true }, yes, h('button', { type: 'button', onclick: () => leave('') }, 'Not now'));
  const stop = h('button', { type: 'button', id: 'keep-stop', hidden: true, onclick: () => { stopped = true; stop.disabled = true; } }, 'Stop');
  const list = h('ul', { id: 'kept-areas', 'aria-label': 'The areas kept on this device' });
  box.append(says, bar, choice, stop, list);

  // `turn` counts the questions: an answer that comes after a newer question, or after the choice was made, is dropped.
  let planned = null, stopped = false, turn = 0;
  function tell(text) {
    says.textContent = text;
    says.hidden = !text;
  }
  /**
   * 'idle': the button and the areas kept. 'asked': what it would take, and the choice.
   * 'fetching': how far it is, and Stop. In the last two the card shows nothing else (style.css).
   */
  function state(now) {
    const held = card.contains(document.activeElement) || stop.disabled;          // Stop, once pressed, cannot hold the keyboard
    box.dataset.state = card.dataset.keep = now;
    button.hidden = now !== 'idle';
    choice.hidden = now !== 'asked';
    bar.hidden = stop.hidden = now !== 'fetching';
    stop.disabled = false;
    list.hidden = now !== 'idle' || !list.children.length;
    // What was pressed is gone from the card: the keyboard goes on with what took its place.
    if (held && !box.hidden) ({ idle: button, asked: yes, fetching: stop })[now].focus();
  }
  /** Back to the button, with a word on why if there is one. */
  function leave(why) {
    turn += 1;
    tell(why);
    state('idle');
  }

  /** Opens what is under "Offline", or closes it. It shares its place with the layers: they close when it opens. */
  function open(wide) {
    if (wide && !layers.hidden) $('layers-toggle').click();
    if (!wide && box.contains(document.activeElement)) head.focus();
    box.hidden = !wide;
    head.setAttribute('aria-expanded', String(wide));
    if (!wide && box.dataset.state !== 'fetching') leave('');          // closed, it forgets what it said and what it asked
  }
  head.addEventListener('click', () => open(box.hidden));
  // And it closes when they open, whatever opened them.
  new MutationObserver(() => { if (!layers.hidden && !box.hidden) open(false); }).observe(layers, { attributeFilter: ['hidden'] });

  function show(areas) {
    const held = list.contains(document.activeElement);
    list.replaceChildren(...areas.map((area) => h('li', {},
      h('button', { type: 'button', class: 'name', title: 'Shows this area on the map', onclick: () => goTo(area) }, area.part ? `${area.name} (part)` : area.name),
      h('span', {}, megabytes(area.bytes)),
      h('button', { type: 'button', class: 'drop', title: `Drops ${area.name} from this device`, 'aria-label': `Drop ${area.name}`,
                    onclick: () => drop(area.id) }, '×'))));
    list.hidden = box.dataset.state !== 'idle' || !areas.length;
    if (held) button.focus();                    // the line that was pressed is gone
  }
  /** The map goes to an area. On a small screen the list would lie over it: the card closes. */
  function goTo(area) {
    map.fitBounds(area.box, { padding: 0, pitch: 0, bearing: 0 });
    if (NARROW.matches) open(false);
  }

  /**
   * The press on the button: what keeping the area in view would take, before anything
   * is fetched. Asked again when the map has moved before the choice is made: the answer
   * is for what is in view then.
   */
  async function ask() {
    turn += 1;
    const mine = turn;
    if (!navigator.onLine) return leave('There is no connection now. An area is kept while there is one.');
    const area = map.getBounds().toArray().map((corner) => corner.map((degrees) => Number(degrees.toFixed(5))));
    const made = plan(area, kindsShown());
    if (!made) return leave('This is too much ground to keep at once. Zoom in on a region and try again.');
    const held = (await listed()).reduce((sum, kept) => sum + kept.bytes, 0);
    const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.().catch(() => null) ?? {};
    if (mine !== turn) return;
    if (held + made.bytes > MOST_KEPT) return leave(`The areas kept may take ${megabytes(MOST_KEPT)} in all, and with this one they would take more. Drop one of them first.`);
    if (quota - usage < made.bytes * 1.1) return leave(`This device has not enough room left for this area (${megabytes(made.bytes, { about: true })}).`);
    const what = ['the map as close in as it goes', ...pictures().map((picture) => picture.words)];
    const all = what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0];
    const about = megabytes(made.bytes, { about: true }).replace(/^a/, 'A');
    tell(made.whole ? `${about} for what is in view: ${all}.`
      : `${about} for what is in view, less close in than the map goes: zoom in first to keep a smaller area in full.`);
    planned = { box: area, kinds: made.kinds, files: filesOfTheMap() };
    if (box.dataset.state !== 'asked') state('asked');
  }
  map.on('moveend', () => { if (box.dataset.state === 'asked') ask(); });

  /** Fetches what was planned, a few files at a time, and says how it went. */
  async function fetchIt() {
    const area = { id: String(Date.now()), name: placeIn(planned.box) ?? 'An area', ...planned, mode: mode.id, bytes: 0, asked: 0, part: true, at: Date.now() };
    turn += 1;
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
  head.hidden = false;

  // What the mode keeps region by region is asked for again on a later visit: a region
  // whose file has changed since is fetched anew, the others are there already.
  if (mode.keepArea) {
    setTimeout(async () => {
      for (const area of navigator.onLine ? await listed() : []) if (area.mode === mode.id) await mode.keepArea(area.box).catch(() => {});
    }, 15_000);
  }
}
