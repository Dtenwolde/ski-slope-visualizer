// Use on the mountain: opens the page with a connection, looks at one ski area and makes
// a route there; then cuts the connection and opens the same address again. The page has
// to start from what the browser kept (js/core/files.js, sw.js): the engine, the tables, the
// route, the last forecast and bulletin, and the map of the area that was looked at.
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
