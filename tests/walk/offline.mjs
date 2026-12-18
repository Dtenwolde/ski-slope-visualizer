// Use on the mountain: opens the page with a connection, looks at one ski area and makes
// a route there, plans a ride in the cycling mode, and looks at the trails of one valley
// in the hiking mode; then cuts the connection and opens the same addresses again. The
// page has to start from what the browser kept (js/core/files.js, sw.js): the engine, the
// tables of the mode, the route, the last forecast and bulletin, and the map of the places
// that were looked at. In the hiking mode, whose trails come region by region: the trails
// of the valley, and a hike over them that nobody planned while there was a connection.
//
// Two areas are kept on purpose besides (js/core/keep.js), and never looked at closely:
// one in the ski mode, and one on a phone in the hiking mode, under the national map and
// the steep slopes, from too far out for its trails to be read by looking. Without a
// connection both have to be complete closer in, the second with its trails and a hike
// over them. Then the stores of what is merely looked at are filled to the brim and the
// map is looked at elsewhere, with a connection again: that pushes out the area that was
// only looked at, and neither of the two that were kept. In the end one of them is dropped.
// Prints what it saw and saves screenshots.
//   node tests/walk/offline.mjs [screenshot folder]
// It is Chrome: it does not show what Safari on an iPhone keeps.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { standIn, standDown } from './forecast.mjs';

const shots = process.argv[2] ?? 'out';
await mkdir(shots, { recursive: true });
const server = await serve('web', 0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await standIn(context);
const problems = [], failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };
const print = (title, value) => console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

async function open(address, lost, size) {
  const page = await context.newPage();
  if (size) await page.setViewportSize(size);
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText !== 'net::ERR_ABORTED') lost.push(new URL(r.url()).hostname);
  });
  const started = Date.now();
  await page.goto(address);
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 120_000 });
  const first = Date.now() - started;
  const state = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!state.ready) throw new Error(`the page did not start: ${state.error}`);
  await page.waitForFunction(() => skiApp.settled && skiApp.offline, null, { timeout: 180_000 });
  return { page, first };
}
const kept = (page) => page.evaluate(async () => ({
  stores: Object.fromEntries(await Promise.all((await caches.keys()).sort().map(async (name) => [name, (await (await caches.open(name)).keys()).length]))),
  megabytes: Math.round((await navigator.storage.estimate()).usage / 1e6),
}));
const seen = (page) => page.evaluate(async () => ({
  status: document.getElementById('status').textContent,
  runsDrawn: (await skiApp.map.getSource('runs').getData()).features.length,
  tables: (await skiApp.sql(`SELECT table_name FROM duckdb_tables() WHERE table_name IN
    ('runs', 'lifts', 'ski_areas', 'run_segments', 'run_profile', 'node', 'hop', 'stop') ORDER BY 1`)).map((t) => t.table_name).join(' '),
  areasWithForecast: (await skiApp.sql('SELECT count(*) AS n FROM area_weather'))[0].n,
  bulletinRegions: (await skiApp.sql('SELECT count(*) AS n FROM avalanche'))[0].n,
  area: skiApp.state.area?.name, forecastDays: document.querySelectorAll('#forecast tbody tr').length,
  stops: skiApp.state.stops.map((stop) => stop.label), route: document.getElementById('route-result').textContent,
  profile: document.querySelectorAll('#route-chart svg').length,
  mapComplete: skiApp.map.areTilesLoaded(),
}));
const ride = (page) => page.evaluate(async () => ({
  mode: skiApp.mode, status: document.getElementById('status').textContent,
  routes: document.querySelectorAll('#routes tbody tr').length,
  tables: (await skiApp.sql(`SELECT table_name FROM duckdb_tables() WHERE table_name IN
    ('route', 'edge', 'stage', 'stage_edge', 'piece', 'junction', 'place', 'profile', 'stop', 'unit') ORDER BY 1`)).map((t) => t.table_name).join(' '),
  stops: skiApp.state.stops.map((stop) => stop.label), result: document.getElementById('route-result').textContent,
  profile: document.querySelectorAll('#route-chart svg').length,
  drawn: (await skiApp.map.getSource('way').getData()).features.length,
}));
// The hiking mode: the trails that are read region by region, and what is planned over them.
const VALLEY = 'map=11.5/46.61/7.97';             // Grindelwald and Lauterbrunnen
const hike = (page) => page.evaluate(async () => ({
  mode: skiApp.mode, status: document.getElementById('status').textContent,
  trails: (await skiApp.map.getSource('trails').getData()).features.length,
  regions: Object.keys(skiApp.arrived).filter((name) => name.startsWith('cell-')).length,
  graph: skiApp.state.graph,
  stops: skiApp.state.stops.map((stop) => stop.label), result: document.getElementById('route-result').textContent,
  profile: document.querySelectorAll('#route-chart svg').length,
  drawn: (await skiApp.map.getSource('way').getData()).features.length,
}));

// The areas that are kept on purpose. Neither is looked at closer than this with a connection.
const KEPT_SKI = 'map=11.5/46.84/9.22';           // Laax and Flims
const KEPT_HIKE = 'map=10.8/47.27/9.4';           // the Alpstein, from too far out for the trails to show
const HIKE_THERE = 'tab=plan&stops=9.45594%2C47.297%3B9.34285%2C47.24906';     // from Brülisau up the Säntis
const PHONE = { width: 390, height: 844 };
const MOST_TILES = 2500;                          // what one press may fetch (js/core/area.js)
/** The card of "Layers" and "Offline" on the map: what of it shows, how large it is, and whether it leaves the middle of the map in sight. */
const card = (page) => page.evaluate(() => {
  const seen = (id) => document.getElementById(id).getClientRects().length > 0;
  const box = document.getElementById('layers').getBoundingClientRect(), map = document.getElementById('map').getBoundingClientRect();
  return { headings: seen('layers-heads'), layers: seen('layers-list'), offline: seen('keep'), key: seen('steep-key'),
           size: [Math.round(box.width), Math.round(box.height)], map: [Math.round(map.width), Math.round(map.height)],
           clearOfTheMiddle: box.left >= map.left && box.right <= map.right && box.bottom < map.top + map.height / 2 };
});
/**
 * Under "Offline", presses "Keep this area offline" and then "Keep it": what the page
 * said before and after, how long it took, and the card while it asked and while it fetched.
 */
async function keep(page) {
  await page.waitForFunction(() => skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  if (await page.locator('#offline-toggle').getAttribute('aria-expanded') !== 'true') await page.click('#offline-toggle');
  await page.waitForSelector('#keep-area', { state: 'visible', timeout: 30_000 });
  await page.click('#keep-area');
  await page.waitForSelector('#keep-yes', { state: 'visible', timeout: 30_000 });
  const asked = await page.locator('#keep .note').textContent();
  const whileAsked = await card(page);
  const started = Date.now();
  await page.click('#keep-yes');
  await page.waitForSelector('#keep-stop', { state: 'visible', timeout: 30_000 });
  const whileFetching = await card(page);
  await page.waitForFunction(() => document.getElementById('keep').dataset.state === 'idle', null, { timeout: 600_000 });
  return { asked, said: await page.locator('#keep .note').textContent(), seconds: Math.round((Date.now() - started) / 1000),
           card: { asked: whileAsked, fetching: whileFetching, after: await card(page) } };
}
/** While it asks and while it fetches: the question or the progress and nothing else, small, and clear of the middle of the map. */
const compact = ({ asked, fetching, after }) => [asked, fetching].every((it) => it.offline && !it.headings && !it.layers && !it.key && it.clearOfTheMiddle)
  && asked.size[1] <= 130 && fetching.size[1] <= 80 && after.headings && after.offline && !after.layers;
/** The areas kept, as the page has listed them, and how many files their store holds. */
const areas = (page) => page.evaluate(async () => {
  const store = await caches.open('ski-areas-v1');
  const list = await (await store.match(new URL('kept-areas.json', location.href).href))?.json() ?? [];
  return { files: (await store.keys()).length, persisted: await navigator.storage.persisted(),
    list: list.map(({ name, mode, bytes, asked, part, kinds, files }) => ({ name, mode, megabytes: Math.round(bytes / 1e6), asked, part, fonts: files.length,
      kinds: kinds.map((kind) => `${/(base|relief)\.vt|mapterhorn|pixelkarte[a-z-]*|swissimage|hangneigung/.exec(kind.tiles[0])[0]} ${kind.from}-${kind.to}`).join(', ') })) };
});
/** Looks at views of the map, closer and closer: [[zoom, [lon, lat]]], or [] for the view as it is. Resolves with how many requests were lost by then. */
async function closer(page, lost, views) {
  for (const [zoom, center] of views) {
    if (zoom) await page.evaluate(([zoom, center]) => skiApp.map.jumpTo({ zoom, center, pitch: 0, bearing: 0 }), [zoom, center]);
    await page.waitForTimeout(500);
    await page.waitForFunction(() => skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
    await page.waitForTimeout(2500);
  }
  return lost.length;
}
const megabytesIn = (text) => Number(/(\d+) MB/.exec(text)?.[1]);

let failed;
try {
  // ---- with a connection: one area, one route
  const lostOnline = [];
  const { page, first } = await open(url, lostOnline);
  const start = await page.evaluate(() => skiApp.offline);
  const installable = await page.evaluate(async () => {
    const link = document.querySelector('link[rel=manifest]');
    const manifest = await (await fetch(link.href)).json();
    const pictures = [...manifest.icons.map((icon) => new URL(icon.src, link.href).href),
      document.querySelector('link[rel=apple-touch-icon]').href, new URL('preview.jpg', location.href).href];
    const found = await Promise.all(pictures.map(async (address) => (await fetch(address)).ok));
    return { name: manifest.name, display: manifest.display, icons: manifest.icons.length, picturesFound: found.every(Boolean),
      preview: document.querySelector('meta[property="og:image"]').content };
  });
  await page.evaluate(async () => {
    const [area] = await skiApp.sql("SELECT id FROM ski_areas WHERE name ILIKE '%Zermatt%' ORDER BY downhill_km DESC LIMIT 1");
    await skiApp.selectArea(area.id);
    const at = async (label) => (await skiApp.sql('SELECT lon, lat FROM node WHERE label = ?', [label]))[0];
    const a = await at('Matterhorn Express 1 (bottom station)'), b = await at('Furi - Trockener Steg (top station)');
    await skiApp.addStop(a.lon, a.lat);
    await skiApp.addStop(b.lon, b.lat, { fit: true });
  });
  await page.waitForFunction(() => skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
  await page.waitForTimeout(3000);
  const address = await page.evaluate(() => location.href);
  const online = await seen(page);
  print('With a connection', { firstPictureMs: first, serviceWorker: start, installable, ...online, kept: await kept(page) });
  await page.screenshot({ path: join(shots, 'offline-1-with-a-connection.png') });
  expect(start.controlled, 'the service worker answers for the page on the first visit');
  expect(installable.display === 'standalone' && installable.icons === 3 && installable.picturesFound
    && installable.preview.endsWith('/preview.jpg'), 'the page can go on a home screen, and its icons and preview picture are there');
  expect(online.stops.length === 2 && /2 lifts\.$/.test(online.route) && online.forecastDays === 5, 'an area and a route to come back to');
  await page.close();

  // ---- with a connection, another mode: a ride planned there
  const cycling = await open(`${url}#mode=cycling`, lostOnline);
  await cycling.page.evaluate(async () => {
    const at = async (name) => (await skiApp.sql('SELECT lon, lat FROM place WHERE name = ?', [name]))[0];
    const a = await at('Andermatt'), b = await at('Brig');
    await skiApp.addStop(a.lon, a.lat);
    await skiApp.addStop(b.lon, b.lat, { fit: true });
  });
  await cycling.page.waitForFunction(() => !document.getElementById('route-gpx').hidden && skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
  await cycling.page.waitForTimeout(3000);
  const rideAddress = await cycling.page.evaluate(() => location.href);
  const rideOnline = await ride(cycling.page);
  print('With a connection, the cycling mode', { firstPictureMs: cycling.first, ...rideOnline, kept: await kept(cycling.page) });
  await cycling.page.screenshot({ path: join(shots, 'offline-1b-cycling-with-a-connection.png') });
  expect(rideOnline.mode === 'cycling' && rideOnline.stops.join() === 'Andermatt,Brig' && /^[\d,.]+ km, about /.test(rideOnline.result) && rideOnline.drawn > 0,
    'a ride to come back to in another mode');
  await cycling.page.close();

  // ---- with a connection, the hiking mode: the trails of one valley looked at, and nothing planned
  const hiking = await open(`${url}#${VALLEY}&mode=hiking`, lostOnline);
  await hiking.page.waitForFunction(async () => (await skiApp.map.getSource('trails').getData()).features.length > 0
    && document.getElementById('status').textContent === '' && skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
  await hiking.page.waitForTimeout(3000);
  const hikeOnline = await hike(hiking.page);
  print('With a connection, the hiking mode', { firstPictureMs: hiking.first, ...hikeOnline, kept: await kept(hiking.page) });
  await hiking.page.screenshot({ path: join(shots, 'offline-1c-hiking-with-a-connection.png') });
  expect(hikeOnline.mode === 'hiking' && hikeOnline.trails > 500 && hikeOnline.regions >= 1 && !hikeOnline.graph && hikeOnline.stops.length === 0,
    'the trails of a valley to come back to, with nothing planned there');
  // the national map of the valley is looked at as well, and the plain map chosen again
  await hiking.page.click('#layers-toggle');
  await hiking.page.locator('#base button', { hasText: 'Topo' }).click();
  await hiking.page.waitForTimeout(500);
  await hiking.page.waitForFunction(() => skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
  await hiking.page.waitForTimeout(3000);
  const picturesKept = (await kept(hiking.page)).stores['ski-pictures-v1'] ?? 0;
  await hiking.page.locator('#base button', { hasText: 'Map' }).click();
  await hiking.page.close();

  // ---- with a connection: an area kept on purpose in the ski mode, looked at from this far only
  const keeping = await open(`${url}#${KEPT_SKI}`, lostOnline);
  const skiKept = await keep(keeping.page);
  const afterSki = await areas(keeping.page);
  print('An area kept, in the ski mode', { ...skiKept, ...afterSki, kept: await kept(keeping.page) });
  await keeping.page.screenshot({ path: join(shots, 'offline-1d-an-area-kept.png') });
  const [skiArea] = afterSki.list;
  expect(/^About \d+ MB for what is in view: the map as close in as it goes\.$/.test(skiKept.asked), 'before it starts, the page says what keeping the area in view takes');
  expect(/^Kept: .+, \d+ MB\. It shows without a connection now\.$/.test(skiKept.said) && afterSki.list.length === 1 && !skiArea.part,
    'the area is kept whole, and the page says so');
  expect(skiArea.megabytes > 20 && megabytesIn(skiKept.asked) > 0.6 * skiArea.megabytes && megabytesIn(skiKept.asked) < 1.6 * skiArea.megabytes,
    'what it took is roughly what the page said it would');
  expect(skiArea.asked > 100 && skiArea.asked <= MOST_TILES + skiArea.fonts && skiKept.seconds >= skiArea.asked / 25 - 1,
    'no more is fetched than one press may fetch, and no faster than 25 files a second');
  expect(/^(base|relief)\.vt 5-14, (base|relief)\.vt 5-14, mapterhorn 5-12$/.test(skiArea.kinds) && !/^\d/.test(skiArea.name),
    'the base map and the terrain are kept from the country as a whole down to their finest level, under the name of a place');
  expect(compact(skiKept.card), 'while it asks and while it fetches, the card on the map is a line or two and its buttons, and the area stays in sight');
  await keeping.page.close();

  // ---- and one on a phone in the hiking mode: the national map, the steep slopes, and trails that looking from this far never read
  const pocket = await open(`${url}#${KEPT_HIKE}&mode=hiking&base=topo&steep=1`, lostOnline, PHONE);
  const unreadYet = await hike(pocket.page);
  const hikeKept = await keep(pocket.page);
  const afterHike = await areas(pocket.page);
  const regionsKept = (await hike(pocket.page)).regions;
  print('An area kept on a phone, in the hiking mode', { regionsReadBefore: unreadYet.regions, regionsKept, ...hikeKept, ...afterHike, kept: await kept(pocket.page) });
  await pocket.page.screenshot({ path: join(shots, 'offline-1e-an-area-kept-on-a-phone.png') });
  const hikeArea = afterHike.list.find((area) => area.mode === 'hiking');
  expect(unreadYet.regions === 0 && unreadYet.trails === 0 && regionsKept >= 1, 'the trails of the area are fetched with it, though they were not on the map');
  expect(/^About \d+ MB for what is in view: the map as close in as it goes, the national map at 1:25,000 and the slopes steeper than 30°\.$/.test(hikeKept.asked)
    && /^Kept: .+, \d+ MB\./.test(hikeKept.said) && afterHike.list.length === 2 && hikeArea && !hikeArea.part,
    'on a phone the area is kept with the national map and the steep slopes');
  expect(/pixelkarte-farbe 5-15, hangneigung 5-14$/.test(hikeArea?.kinds) && !/^\d/.test(hikeArea?.name) && hikeArea?.asked <= MOST_TILES + hikeArea?.fonts,
    'the national map is kept down to its 1:25,000 sheet, under the name of a place though the map shows none of its own');
  expect(megabytesIn(hikeKept.asked) > 0.6 * hikeArea?.megabytes && megabytesIn(hikeKept.asked) < 1.6 * hikeArea?.megabytes, 'and takes roughly what the page said');
  expect(compact(hikeKept.card) && hikeKept.card.asked.map[0] === PHONE.width, 'on the phone too the area stays in sight while it asks and while it fetches, with the steep slopes and their key on');
  expect(lostOnline.length === 0, 'with a connection no request is lost');
  await pocket.page.close();

  // ---- without one: the same address
  await standDown(context);
  await context.setOffline(true);
  const lost = [];
  const again = await open(address, lost);
  await again.page.waitForFunction(() => document.querySelectorAll('#route-steps li').length > 0, null, { timeout: 60_000 });
  await again.page.waitForTimeout(4000);
  const offline = await seen(again.page);
  const count = (hosts) => hosts.reduce((all, host) => ({ ...all, [host]: (all[host] ?? 0) + 1 }), {});
  print('Without a connection', { firstPictureMs: again.first, ...offline, requestsLost: count(lost), layersNote: await again.page.locator('#layers-note').textContent() });
  await again.page.screenshot({ path: join(shots, 'offline-2-without-a-connection.png') });
  expect(offline.status.startsWith('No connection.'), 'the page says that there is no connection');
  expect(offline.tables === online.tables && offline.runsDrawn === online.runsDrawn, 'the engine starts and every table is read');
  expect(offline.stops.join() === online.stops.join() && offline.route === online.route && offline.profile === 1, 'the route is found again, with its profile');
  expect(offline.areasWithForecast === online.areasWithForecast && offline.area === online.area && offline.forecastDays === 5, 'the last forecast is shown');
  expect(offline.bulletinRegions === online.bulletinRegions, 'the bulletin is shown while it is valid');
  expect(offline.mapComplete && lost.length === 0, 'the map of the area looked at before is complete, and no request is lost');

  // ---- without one, the other mode: its tables are kept apart from the first mode's
  const lostRiding = [];
  const riding = await open(rideAddress, lostRiding);
  await riding.page.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
  await riding.page.waitForTimeout(4000);
  const rideOffline = { ...(await ride(riding.page)), mapComplete: await riding.page.evaluate(() => skiApp.map.areTilesLoaded()) };
  print('Without a connection, the cycling mode', { firstPictureMs: riding.first, ...rideOffline, requestsLost: count(lostRiding) });
  await riding.page.screenshot({ path: join(shots, 'offline-2b-cycling-without-a-connection.png') });
  expect(rideOffline.mode === 'cycling' && rideOffline.status.startsWith('No connection.'), 'the other mode opens without a connection, and says so');
  expect(rideOffline.tables === rideOnline.tables && rideOffline.routes === rideOnline.routes && rideOffline.routes > 100, 'its tables are read and its routes listed');
  expect(rideOffline.stops.join() === rideOnline.stops.join() && rideOffline.result === rideOnline.result && rideOffline.profile === 1 && rideOffline.drawn === rideOnline.drawn,
    'the ride is found again, with its profile');
  expect(rideOffline.mapComplete && lostRiding.length === 0, 'the map of the ride is complete, and no request is lost');
  await riding.page.close();

  // ---- without one, the hiking mode: the trails of the valley, and a hike there for the first time
  const lostHiking = [];
  const walking = await open(`${url}#${VALLEY}&mode=hiking&tab=plan&stops=8.03387%2C46.62449%3B7.90769%2C46.59817`, lostHiking);
  await walking.page.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
  await walking.page.waitForTimeout(4000);
  const hikeOffline = { ...(await hike(walking.page)), mapComplete: await walking.page.evaluate(() => skiApp.map.areTilesLoaded()) };
  print('Without a connection, the hiking mode', { firstPictureMs: walking.first, ...hikeOffline, requestsLost: count(lostHiking) });
  await walking.page.screenshot({ path: join(shots, 'offline-2c-hiking-without-a-connection.png') });
  expect(hikeOffline.mode === 'hiking' && hikeOffline.status.startsWith('No connection.') && hikeOffline.trails === hikeOnline.trails,
    'the hiking mode opens without a connection, with the trails of the valley looked at before');
  expect(hikeOffline.graph && hikeOffline.stops.join() === 'Grindelwald,Lauterbrunnen' && /^[\d,.]+ km, about /.test(hikeOffline.result) && hikeOffline.profile === 1 && hikeOffline.drawn > 0,
    'and a hike is planned there, though none was while there was a connection');
  expect(hikeOffline.mapComplete && lostHiking.length === 0, 'the map of the valley is complete, and no request is lost');

  // ---- and the national map of that valley, which was looked at with a connection
  await walking.page.click('#layers-toggle');
  await walking.page.locator('#base button', { hasText: 'Topo' }).click();
  await walking.page.waitForTimeout(4000);
  const drawnOffline = await walking.page.evaluate(() => ({ shown: skiApp.map.getLayoutProperty('base-topo', 'visibility'), complete: skiApp.map.areTilesLoaded() }));
  print('Without a connection, the national map', { picturesKept, ...drawnOffline, requestsLost: count(lostHiking) });
  await walking.page.screenshot({ path: join(shots, 'offline-2d-national-map-without-a-connection.png') });
  expect(picturesKept > 20 && drawnOffline.shown === 'visible' && drawnOffline.complete && lostHiking.length === 0,
    'the national map of the valley is kept apart from the plain map, and is complete without a connection');
  await walking.page.locator('#base button', { hasText: 'Map' }).click();
  await walking.page.click('#layers-toggle');

  // ---- without one, the area kept in the ski mode: closer in than it was ever looked at
  const lostKept = [];
  const there = await open(`${url}#${KEPT_SKI}`, lostKept);
  const skiViews = [[], [12.6, [9.2, 46.85]], [13.6, [9.26, 46.83]], [14.7, [9.2, 46.85]], [16, [9.17, 46.86]]];
  const skiLost = await closer(there.page, lostKept, skiViews);
  const skiThere = await there.page.evaluate(() => ({ status: document.getElementById('status').textContent, complete: skiApp.map.areTilesLoaded(),
    runsOnScreen: skiApp.map.queryRenderedFeatures({ layers: ['run-hit'] }).length, zoom: skiApp.map.getZoom() }));
  print('Without a connection, the area kept in the ski mode', { ...skiThere, views: skiViews.length, requestsLost: count(lostKept) });
  await there.page.screenshot({ path: join(shots, 'offline-2e-the-area-kept-close-in.png') });
  expect(skiThere.status.startsWith('No connection.') && skiLost === 0 && skiThere.complete && skiThere.runsOnScreen > 0,
    'the area kept in the ski mode is complete at every level down to the finest, though it was never looked at closely');
  await there.page.close();

  // ---- and the one kept on a phone in the hiking mode: its maps, its trails, and a hike over them
  const lostPocket = [];
  const pocketAgain = await open(`${url}#${KEPT_HIKE}&mode=hiking&base=topo&steep=1&${HIKE_THERE}`, lostPocket, PHONE);
  await pocketAgain.page.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
  const hikeThere = await hike(pocketAgain.page);
  const withSteep = await closer(pocketAgain.page, lostPocket, [[], [11.6, [9.4, 47.27]], [12.6, [9.41, 47.28]], [13.4, [9.41, 47.28]]]);
  const trailsThere = (await hike(pocketAgain.page)).trails;
  await pocketAgain.page.screenshot({ path: join(shots, 'offline-2f-the-area-kept-on-a-phone.png') });
  // the steep slopes are kept as fine as their grid of 10 m; the national map and the plain map further in
  await pocketAgain.page.click('#layers-toggle');
  await pocketAgain.page.click('#layer-steep');
  const withoutSteep = await closer(pocketAgain.page, lostPocket, [[13.6, [9.41, 47.28]], [14.4, [9.41, 47.28]]]);
  await pocketAgain.page.locator('#base button', { hasText: 'Map' }).click();
  const plain = await closer(pocketAgain.page, lostPocket, [[14.4, [9.41, 47.28]], [15.5, [9.43, 47.29]]]);
  print('Without a connection, the area kept on a phone in the hiking mode', { ...hikeThere, trailsCloseIn: trailsThere,
    requestsLost: { withTheSteepSlopes: withSteep, nationalMapCloser: withoutSteep, plainMapCloser: plain } });
  await pocketAgain.page.screenshot({ path: join(shots, 'offline-2g-the-area-kept-on-a-phone-plain-map.png') });
  expect(hikeThere.status.startsWith('No connection.') && !/could be read/.test(hikeThere.status) && trailsThere > 500,
    'the trails of the area kept are there without a connection, though they were never on the map with one');
  expect(hikeThere.graph && hikeThere.stops.join() === 'Brülisau,Säntis' && /^[\d,.]+ km, about /.test(hikeThere.result) && hikeThere.profile === 1 && hikeThere.drawn > 0,
    'and a hike is planned over them');
  expect(plain === 0, 'the national map, the steep slopes and the plain map of the area kept are complete closer in, and no request is lost');
  await pocketAgain.page.close();

  // ---- a place never looked at: no base map there, but the runs and lifts are the page's own
  const before = problems.length;                 // the map tiles that are missing there are no fault
  const elsewhere = await again.page.evaluate(async () => {
    skiApp.map.jumpTo({ center: [9.84, 46.5], zoom: 12.5, pitch: 0, bearing: 0 });      // above St. Moritz
    await new Promise((resolve) => setTimeout(resolve, 4000));
    return { runsOnScreen: skiApp.map.queryRenderedFeatures({ layers: ['run-hit'] }).length };
  });
  print('A place never looked at', { ...elsewhere, tilesMissing: lost.length });
  await again.page.screenshot({ path: join(shots, 'offline-3-a-place-never-looked-at.png') });
  expect(elsewhere.runsOnScreen > 50 && lost.length > 0, 'where the map was never looked at, the runs are still drawn');

  // ---- in the hiking mode, a valley never looked at: its trails were never read
  const unread = await walking.page.evaluate(async () => {
    skiApp.map.jumpTo({ center: [10.3, 46.8], zoom: 12, pitch: 0, bearing: 0 });        // around Scuol
    await new Promise((resolve) => setTimeout(resolve, 4000));
    return { status: document.getElementById('status').textContent.replace(/\s+/g, ' '), trails: (await skiApp.map.getSource('trails').getData()).features.length,
      numberedOnScreen: skiApp.map.queryRenderedFeatures({ layers: ['net-hit'] }).length, statsOf: document.getElementById('stats-of').textContent };
  });
  unread.stop = await walking.page.evaluate(async () => {
    await skiApp.clearPlan();
    await skiApp.addStop(10.3, 46.8);
    return { stops: skiApp.state.stops.length, said: document.getElementById('route-result').textContent };
  });
  print('A valley never looked at, in the hiking mode', unread);
  await walking.page.screenshot({ path: join(shots, 'offline-3b-a-valley-never-looked-at.png') });
  expect(/Not every signposted trail here could be read without a connection\./.test(unread.status) && unread.trails === 0 && unread.numberedOnScreen > 5 && /^The numbered routes in view/.test(unread.statsOf),
    'where the trails were never read the page says so, and shows the numbered routes, which it has whole');
  expect(unread.stop.stops === 0 && /have not been read on this device yet/.test(unread.stop.said), 'and a stop cannot be set there, which the plan says in words of its own');
  await walking.page.close();
  await again.page.close();

  // ---- with a connection again: the stores of what is merely looked at are filled to the brim, and the map is looked at elsewhere
  await context.setOffline(false);
  await standIn(context);
  const keptBefore = await (async () => {
    const lostBrowsing = [];
    const browsing = await open(`${url}#map=12.5/46.82/8.4`, lostBrowsing);          // around Engelberg
    const held = (await areas(browsing.page)).files;
    await browsing.page.evaluate(async () => {
      // as many tiles as each store holds, of levels that the map never asks for: the stand-ins for a long look around
      const fill = async (name, address) => {
        const store = await caches.open(name);
        for (let i = 0; i < 1500; i++) await store.put(address(i), new Response('x'));
      };
      await fill('ski-tiles-v1', (i) => `https://vectortiles0.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/20/${i}/0.pbf`);
      await fill('ski-pictures-v1', (i) => `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/22/${i}/0.jpeg`);
    });
    // the service worker trims a store with every hundredth tile it adds: more than a hundred new ones for each
    const around = [[8.4, 46.82], [8.55, 46.82], [8.7, 46.82], [8.4, 46.72], [8.55, 46.72], [8.7, 46.72], [8.4, 46.92]].map((center) => [12.5, center]);
    await closer(browsing.page, lostBrowsing, around);
    await browsing.page.click('#layers-toggle');
    await browsing.page.locator('#base button', { hasText: 'Topo' }).click();
    await closer(browsing.page, lostBrowsing, around.slice(0, 4));
    await browsing.page.locator('#base button', { hasText: 'Map' }).click();      // the choice is remembered: the plain map again
    const now = await kept(browsing.page);
    print('With a connection again, after a long look elsewhere', { stores: now.stores, areasKeptBefore: held, requestsLost: count(lostBrowsing) });
    expect(now.stores['ski-tiles-v1'] >= 1500 && now.stores['ski-tiles-v1'] < 1600 && now.stores['ski-pictures-v1'] >= 1500 && now.stores['ski-pictures-v1'] < 1600,
      'what is merely looked at is trimmed to what its stores hold');
    expect(now.stores['ski-areas-v1'] === held && lostBrowsing.length === 0, 'and the areas kept lose nothing by it');
    await browsing.page.close();
    return held;
  })();

  // ---- without one again: the area that was only looked at has been pushed out, the two that were kept have not
  await standDown(context);
  await context.setOffline(true);
  const lostZermatt = [];
  const pushed = await open(address, lostZermatt);
  await closer(pushed.page, lostZermatt, [[]]);
  await pushed.page.close();
  const lostAfter = [], quietFrom = problems.length;
  const after = await open(`${url}#${KEPT_SKI}`, lostAfter);
  const skiAfter = await closer(after.page, lostAfter, [[], [13.6, [9.26, 46.83]], [14.7, [9.2, 46.85]]]);
  const pocketAfter = await open(`${url}#${KEPT_HIKE}&mode=hiking&base=topo&steep=1`, lostAfter, PHONE);
  const hikeAfter = await closer(pocketAfter.page, lostAfter, [[], [12.6, [9.41, 47.28]]]);
  const trailsAfter = (await hike(pocketAfter.page)).trails;
  const quietAfter = problems.length === quietFrom;
  await pocketAfter.page.screenshot({ path: join(shots, 'offline-4-kept-after-a-long-look-elsewhere.png') });
  await pocketAfter.page.close();
  print('Without a connection, after the long look elsewhere', { looked: { where: 'Zermatt', requestsLost: lostZermatt.length },
    kept: { ski: skiAfter, hiking: hikeAfter, trails: trailsAfter, requestsLost: count(lostAfter) } });
  expect(lostZermatt.length > 0, 'the area that was only looked at has been pushed out by the long look elsewhere');
  expect(skiAfter === 0 && hikeAfter === 0 && trailsAfter > 500 && quietAfter, 'the areas that were kept have not: both are complete, and no request is lost');

  // ---- the list of the areas, under "Offline": a name takes the map there, and the cross drops one
  await after.page.click('#layers-toggle');
  const layersOpen = await card(after.page);
  await after.page.click('#offline-toggle');           // the two share one place: the layers close
  await after.page.waitForSelector('#kept-areas li', { state: 'visible', timeout: 30_000 });
  const offlineOpen = await card(after.page);
  // as a finger finds it: the headings, the button, and each area's name and cross
  const finger = await context.newCDPSession(after.page);
  await finger.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const forAFinger = await after.page.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches,
    buttons: [...document.querySelectorAll('#layers button')].filter((button) => button.getClientRects().length).map((button) => {
      const box = button.getBoundingClientRect();
      return [button.textContent, Math.round(box.width), Math.round(box.height)];
    }) }));
  await finger.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await finger.detach();
  const names = await after.page.locator('#kept-areas .name').allTextContents();
  await after.page.locator('#kept-areas .name').nth(1).click();
  await after.page.waitForTimeout(500);
  await after.page.waitForFunction(() => !skiApp.map.isMoving(), null, { timeout: 30_000 });
  const went = await after.page.evaluate(() => ({ lon: skiApp.map.getCenter().lng, lat: skiApp.map.getCenter().lat, zoom: skiApp.map.getZoom() }));
  await after.page.screenshot({ path: join(shots, 'offline-5-the-areas-kept.png') });
  await after.page.locator('#kept-areas .drop').first().click();
  await after.page.waitForFunction(() => /is dropped\.$/.test(document.querySelector('#keep .note').textContent), null, { timeout: 120_000 });
  const left = await areas(after.page);
  const missing = await after.page.evaluate(async () => {
    const { addressesOf } = await import(new URL('js/core/area.js', location.href).href);
    const store = await caches.open('ski-areas-v1');
    const [area] = await (await store.match(new URL('kept-areas.json', location.href).href)).json();
    const held = await Promise.all(addressesOf(area).map((one) => store.match(one, { ignoreVary: true })));
    return { files: held.length, missing: held.filter((file) => !file).length };
  });
  await after.page.click('#layers-toggle');             // and the other way round
  const layersAgain = await card(after.page);
  print('The areas kept', { names, went, filesBefore: keptBefore, left, ofTheOneLeft: missing, card: { layersOpen, offlineOpen, layersAgain }, forAFinger });
  expect(forAFinger.coarse && forAFinger.buttons.length === 7 && forAFinger.buttons.every(([, width, height]) => width >= 40 && height >= 40),
    'on a touch screen every button of that card is 40 px or more each way: the headings, the button, the names and the crosses');
  expect(layersOpen.layers && !layersOpen.offline && offlineOpen.offline && !offlineOpen.layers && layersAgain.layers && !layersAgain.offline,
    'the layers and the areas kept are two headings of one card: opening one closes the other');
  expect(names.length === 2 && Math.abs(went.lon - 9.4) < 0.01 && Math.abs(went.lat - 47.27) < 0.01, 'the name of an area in the list takes the map there');
  expect(left.list.length === 1 && left.list[0].mode === 'hiking' && left.files < keptBefore && left.files > 100 && missing.missing === 0,
    'an area is dropped by its cross, and the other one loses nothing by it');
  await after.page.close();

  const quiet = problems.slice(0, before);
  if (quiet.length) print('Problems in the browser', [...new Set(quiet)].join('\n'));
  if (failures.length) print('FAILED', failures);
  failed = failures.length > 0 || quiet.length > 0;
} catch (error) {
  failed = true;
  console.error(error);
  if (failures.length) print('FAILED so far', failures);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? '\nOffline walk-through FAILED' : '\nOffline walk-through passed');
process.exit(failed ? 1 : 0);
