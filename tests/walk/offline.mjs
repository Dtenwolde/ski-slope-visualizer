// Use on the mountain: opens the page with a connection, looks at one ski area and makes
// a route there, plans a ride in the cycling mode, and looks at the trails of one valley
// in the hiking mode; then cuts the connection and opens the same addresses again. The
// page has to start from what the browser kept (js/core/files.js, sw.js): the engine, the
// tables of the mode, the route, the last forecast and bulletin, and the map of the places
// that were looked at. In the hiking mode, whose trails come region by region: the trails
// of the valley, and a hike over them that nobody planned while there was a connection.
// Prints what it saw and saves screenshots.
//   node tests/walk/offline.mjs [screenshot folder]
// It is Chrome: it does not show what Safari on an iPhone keeps.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';

const shots = process.argv[2] ?? 'out';
await mkdir(shots, { recursive: true });
const server = await serve('web', 0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const problems = [], failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };
const print = (title, value) => console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

async function open(address, lost) {
  const page = await context.newPage();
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
  expect(lostOnline.length === 0, 'with a connection no request is lost');
  await hiking.page.close();

  // ---- without one: the same address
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
