// Opens the page in headless Chrome and walks through what it offers: the three tabs of
// the panel, the area table and an area's forecast, the colourings (the sun by the hour among
// them), a run's profile, routes with their times and their GPX file, a route across the
// border, the device's location, what the panel points at on the map, the search and a
// shared address; then the switch between modes, an itinerary under a high
// avalanche danger, what is asked for before its table has been read, and a second visit,
// which finds the data files in the browser's own store. (Opening without a connection:
// tests/walk/offline.mjs.)
// Prints what it saw and saves screenshots.
//   node tests/walk/smoke.mjs [screenshot folder]
// It asks Open-Meteo and SLF for today's weather, as the page does.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { standIn } from './forecast.mjs';

const shots = process.argv[2] ?? 'out';
await mkdir(shots, { recursive: true });

const server = await serve('web', 0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [];
const failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };

const VIEWPORT = { width: 1500, height: 950 };
/** A page of its own; with `context`, one that shares that context's storage. `settled: false` returns at the first picture. */
async function open(address, { context = null, settled = true, prepare = null } = {}) {
  // A page whose requests are held back or rewritten here gets no service worker: its requests would pass these by.
  const page = context ? await context.newPage() : await browser.newPage({ viewport: VIEWPORT, serviceWorkers: prepare ? 'block' : 'allow' });
  if (!context) await standIn(page.context());
  await prepare?.(page);
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  // MapLibre cancels the tiles it no longer needs while the camera moves: not a failure.
  page.on('requestfailed', (r) => {
    const reason = r.failure()?.errorText;
    if (reason !== 'net::ERR_ABORTED') problems.push(`request failed: ${r.url()} ${reason}`);
  });
  await page.goto(address);
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 120_000 });
  const started = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!started.ready) throw new Error(`the page did not start: ${started.error}`);
  if (settled) await page.waitForFunction(() => skiApp.settled, null, { timeout: 180_000 });
  return page;
}
const text = (page, selector) => page.locator(selector).innerText();
const rows = (page, selector) => page.locator(selector).allInnerTexts().then((list) => list.map((t) => t.replace(/\s+/g, ' ').trim()));
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });
const print = (title, value) => console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

// What an element says, shown or not.
const content = (page, selector) => page.evaluate((sel) => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(), selector);
// What the panel points at on the map right now: the kinds of the shapes in the "hover" source.
const pointed = (page) => page.evaluate(async () =>
  (await skiApp.map.getSource('hover').getData()).features.map((f) => f.properties.kind ?? f.geometry.type));
// The tab that is open, and how its content compares with the room it has.
const panel = (page) => page.evaluate(() => {
  const view = document.querySelector('.view:not([hidden])');
  return { tab: document.querySelector('#tabs [aria-selected=true]').dataset.view, content: view.scrollHeight, room: view.clientHeight,
    screens: +(view.scrollHeight / view.clientHeight).toFixed(2) };
});

let failed;
try {
  const page = await open(url);

  // ---- start
  const start = await page.evaluate(async () => ({
    version: (await skiApp.sql('SELECT version() AS v'))[0].v,
    extensions: (await skiApp.sql("SELECT extension_name FROM duckdb_extensions() WHERE loaded AND extension_name IN ('spatial', 'duckpgq') ORDER BY 1")).map((r) => r.extension_name),
    tables: await skiApp.sql(`SELECT table_name, estimated_size AS rows FROM duckdb_tables() WHERE table_name IN
      ('runs', 'lifts', 'ski_areas', 'run_segments', 'node', 'hop', 'stop', 'unit', 'area_weather', 'avalanche', 'area_danger') ORDER BY 1`),
    graphs: await skiApp.sql("SELECT count(*) AS n FROM stop_component"),
    files: Object.entries(skiApp.arrived).map(([name, f]) => `${name} ${(f.bytes / 1e6).toFixed(2)} MB${f.kept ? ', kept' : ''}`).sort(),
    megabytes: Object.values(skiApp.arrived).reduce((sum, f) => sum + f.bytes, 0) / 1e6,
    // The page cuts the shapes of hops and stretches out of the runs' and the lifts' lines.
    // Each must come out as long as the build says it is, and a hop must leave from its own start.
    hops: (await skiApp.sql(`
      SELECT count(*) AS n, count(*) FILTER (h.geometry IS NULL) AS without_shape,
             count(*) FILTER (kind <> 'walk' AND abs(ST_Length_Spheroid(h.geometry) - length_m) > greatest(2, 0.01 * length_m)) AS length_off,
             count(*) FILTER (length_m >= 100 AND ST_Distance(ST_StartPoint(h.geometry), ST_Point(a.lon, a.lat))
                                                 > ST_Distance(ST_EndPoint(h.geometry), ST_Point(a.lon, a.lat))) AS wrong_way
      FROM hop h JOIN node a ON a.id = h.src`))[0],
    stretches: (await skiApp.sql(`
      SELECT count(*) AS n, count(*) FILTER (geometry IS NULL) AS without_shape,
             count(*) FILTER (abs(ST_Length_Spheroid(geometry) - (to_m - from_m)) > greatest(5, 0.05 * (to_m - from_m))) AS length_off
      FROM run_segments`))[0],
    profile: (await skiApp.sql('SELECT count(*) AS heights, count(DISTINCT run_id) AS runs, min(seq) AS first, max(distance_m) AS longest_m FROM run_profile'))[0],
    kinds: await skiApp.sql('SELECT downhill, count(*) AS runs FROM runs GROUP BY 1 ORDER BY 1'),
    statusShown: !document.getElementById('status').hidden,
    panelWords: document.getElementById('panel').innerText.split(/\s+/).length,
  }));
  const engine = (await page.evaluate(() => skiApp.facts())).join(' · ');
  print('Start', { ...start, status: await content(page, '#status'), engine, panel: await panel(page) });
  expect(start.version.startsWith('v2.'), 'DuckDB 2.x');
  expect(start.extensions.length === 2, 'spatial and duckpgq loaded');
  expect(!start.statusShown, 'no status line once everything is loaded');
  // How the engine did is not on the page: it is kept for the browser's console, skiApp.facts().
  expect([/DuckDB-WASM v2/, /runs drawn/, /graph of/, /forecast for/, /MB of data in 9 files/].every((fact) => fact.test(engine)), 'the engine facts are kept for the browser\'s console');
  expect(await page.locator('#console, #sql, #engine').count() === 0 && !/DuckDB|DuckPGQ|SQL/.test(await text(page, '#app')), 'the page has no SQL console and no engine talk');
  const madeWith = await page.evaluate(() => { const logo = document.querySelector('#made-with img'); return { words: document.getElementById('made-with').textContent.trim(),
    name: logo.alt, drawn: logo.naturalWidth > 0, height: logo.getBoundingClientRect().height, to: logo.closest('a').href }; });
  expect(madeWith.words === 'Made with' && madeWith.name === 'DuckDB' && madeWith.drawn && madeWith.height === 16 && madeWith.to === 'https://duckdb.org/', 'beside the credits: made with DuckDB, with its logo');
  expect(start.files.length === 9 && start.megabytes < 10, 'nine data files, under 10 MB together');
  expect(start.hops.n > 15000 && start.hops.without_shape === 0 && start.hops.length_off === 0 && start.hops.wrong_way === 0,
    'every hop is cut out of its run or lift: as long as it should be, and the right way round');
  expect(start.stretches.n > 20000 && start.stretches.without_shape === 0 && start.stretches.length_off === 0, 'every stretch is cut out of its run, as long as it should be');
  expect(start.profile.heights > 200000 && start.profile.first === 1 && start.profile.longest_m > 5000, 'the heights along the runs are one row each');
  expect(start.kinds.length === 2 && start.kinds.every((kind) => kind.runs > 3000), 'downhill runs and the others are in one table');
  const areaRows = await rows(page, '#areas tbody tr');
  print('Ski areas table, first rows', areaRows.slice(0, 4));
  expect(areaRows.length > 90, 'area table filled');
  const portes = areaRows.find((row) => row.startsWith('Les Portes du Soleil')) ?? '';
  expect(/VS · FR/.test(portes) && Number(portes.match(/FR (\d+)/)?.[1]) > 400, 'an area that crosses the border is listed whole, with the country across it');
  expect(start.tables.find((t) => t.table_name === 'area_weather')?.rows > 90, 'forecast loaded');
  expect(start.tables.find((t) => t.table_name === 'avalanche')?.rows > 100, 'bulletin loaded');
  await page.waitForTimeout(3000);
  await shot(page, '1-switzerland');

  // ---- sorting the area table; a row points at its area on the map
  await page.click('#areas th[data-sort=snow_next_cm]');
  await page.waitForTimeout(400);
  print('Areas by forecast snow', (await rows(page, '#areas tbody tr')).slice(0, 3));
  await page.hover('#areas tbody tr >> nth=1');
  await page.waitForTimeout(300);
  const ring = await pointed(page);
  await shot(page, '2-area-row-points-at-the-map');
  await page.hover('#search');
  print('Pointing at an area row', { during: ring, after: await pointed(page) });
  expect(ring.join() === 'ring' && (await pointed(page)).length === 0, 'an area row points at its area on the map');

  // ---- avalanche layer, switched on from the map
  await page.click('#layers-toggle');
  await page.click('#layer-danger');
  await page.waitForTimeout(2500);
  print('Avalanche key on the map', await content(page, '#danger-key'));
  expect(await page.locator('#danger-key').isVisible(), 'the avalanche key shows while the layer is on');
  await shot(page, '3-avalanche-danger');
  await page.click('#layer-danger');
  await page.click('#layers-toggle');
  expect(!(await page.locator('#danger-key').isVisible()) && !(await page.locator('#layers-list').isVisible()), 'the key and the layer list close again');

  // ---- one area with its forecast
  const zermatt = await page.evaluate(async () => {
    const [area] = await skiApp.sql("SELECT id, name FROM ski_areas WHERE name ILIKE '%Zermatt%' ORDER BY downhill_km DESC LIMIT 1");
    await skiApp.selectArea(area.id);
    return area;
  });
  await page.waitForTimeout(9000);
  const areaFacts = await rows(page, '#area-facts dd');
  expect(/\d+ km of them in Switzerland/.test(areaFacts[0]) && (await text(page, '#area-name')).endsWith('(VS, IT)'), 'the area card says how much of a border area is Swiss');
  print('Area card', {
    area: zermatt.name,
    facts: areaFacts,
    forecastDays: await rows(page, '#forecast tbody tr'),
    chart: await page.locator('#frost-chart svg').count(),
    hours: await page.locator('#frost-table tbody tr').count(),
    panel: await panel(page),
  });
  expect(await page.locator('#frost-chart svg').count() === 1, 'freezing level chart drawn');
  expect(!(await page.locator('#forecast-note').isVisible()), 'no waiting note once the forecast is in');
  await page.hover('#frost-chart svg', { position: { x: 200, y: 80 } });
  await page.waitForTimeout(300);
  await shot(page, '4-area-forecast');

  // ---- the colourings, on the Runs tab
  await page.click('#tab-runs');
  for (const mode of ['steepness', 'facing', 'sun', 'difficulty']) {
    await page.click(`#colourings button[data-colouring=${mode}]`);
    await page.waitForTimeout(mode === 'steepness' ? 5000 : 2500);
    if (mode === 'sun') {
      // The shortest day, in the morning and at midday. DuckDB's sum and the page's own must agree stretch by stretch.
      const sun = await page.evaluate(async () => {
        const maths = await import('./js/core/sun.js');
        const read = () => ({ said: document.getElementById('sun-said').textContent, slider: document.getElementById('sun-time').value,
          table: [...document.querySelectorAll('#stats tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()),
          paint: JSON.stringify(skiApp.map.getPaintProperty('segments', 'line-color')).slice(0, 7) });
        await skiApp.setSun({ date: '2026-12-21', minutes: 9 * 60 });
        const morning = read();
        await skiApp.setSun({ minutes: 12 * 60 + 30 });
        const midday = read();
        const centre = skiApp.map.getCenter();
        const at = maths.sunPosition(maths.swissInstant('2026-12-21', 12 * 60 + 30), centre.lat, centre.lng);
        const stretches = await skiApp.sql(`SELECT slope_pct, aspect_deg, ${maths.sunShareSql(at)} AS share FROM run_segments USING SAMPLE 3000 ROWS`);
        const apart = Math.max(...stretches.map((s) => Math.abs(s.share - maths.sunShare(at, s.slope_pct, s.aspect_deg))));
        return { morning, midday, apart, compared: stretches.length, address: decodeURIComponent(location.hash).match(/sun=[^&]*/)?.[0] };
      });
      await page.focus('#sun-time');
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(800);
      const stepped = await content(page, '#sun-said');
      print('Sun on the shortest day', { ...sun, afterOneStepOfTheSlider: stepped });
      expect(/^09:00: the sun stands \d+° above the horizon, in the south-east\.$/.test(sun.morning.said), 'the sun in the morning stands low in the south-east');
      expect(/^12:30: the sun stands 2\d° above the horizon, in the south\.$/.test(sun.midday.said), 'the sun at midday stands in the south');
      expect(sun.morning.table.join() !== sun.midday.table.join() && sun.midday.paint === '["step"', 'the colours and the numbers follow the time of day');
      expect(sun.compared === 3000 && sun.apart < 1e-9, 'DuckDB and the page agree on how the sun strikes a stretch');
      expect(sun.address === 'sun=2026-12-21T12:30' && stepped.startsWith('12:45'), 'the time is in the address, and the slider moves it');
    }
    print(`Runs in view by ${mode}`, await rows(page, '#stats tbody tr, #stats tfoot tr'));
    expect(await page.locator('#stats tbody tr').count() >= 2, `${mode}: classes in view`);
    expect(await page.locator('#sun-controls').isVisible() === (mode === 'sun'), `${mode}: the day and the time show for the sun only`);
    if (mode !== 'difficulty') await shot(page, `5-colour-by-${mode}`);
  }
  expect(await page.locator('#colourings button').count() === 4, 'four colourings');

  // ---- one run: opening it switches to the Runs tab, and the chart points along the run
  await page.click('#tab-areas');
  const run = await page.evaluate(async () => {
    const [r] = await skiApp.sql(`SELECT id, name FROM runs WHERE downhill AND colour = 'black' AND ski_area ILIKE '%Zermatt%'
                                  AND name IS NOT NULL ORDER BY length_m DESC LIMIT 1`);
    await skiApp.showRunById(r.id, { fit: false });
    return r;
  });
  await page.waitForTimeout(600);
  const dots = [];
  for (const x of [90, 200, 330]) {
    await page.hover('#chart svg', { position: { x, y: 60 } });
    await page.waitForTimeout(250);
    dots.push(await page.evaluate(async () => (await skiApp.map.getSource('hover').getData()).features.map((f) => f.geometry.coordinates.map((v) => +v.toFixed(4)))[0]));
  }
  print('Run', { run: run.name, facts: await rows(page, '#run-facts dd'), tip: await text(page, '#chart .tip'),
    profilePoints: await page.locator('#profile-table tbody tr').count(), dotsAlongTheRun: dots, panel: await panel(page) });
  expect((await panel(page)).tab === 'runs', 'opening a run switches to the Runs tab');
  expect(dots.every(Boolean) && new Set(dots.map(String)).size === 3, 'the chart moves a dot along the run on the map');
  await shot(page, '6-run-profile');
  await page.hover('#search');
  await page.click('#run-close');
  expect(!(await page.locator('#run').isVisible()) && await page.evaluate(() => skiApp.state.run === null), 'a run can be closed');
  await page.evaluate((id) => skiApp.showRunById(id, { fit: false }), run.id);

  // ---- the Route tab: with no route yet, the next clicks on the map set its ends
  await page.click('#tab-route');
  const picking = await page.evaluate(() => ({ picking: skiApp.state.picking, button: document.getElementById('add-stop').textContent.trim() }));
  await page.click('#tab-areas');
  print('Opening the Route tab', { ...picking, afterLeaving: await page.evaluate(() => skiApp.state.picking) });
  expect(picking.picking && !(await page.evaluate(() => skiApp.state.picking)), 'the Route tab starts picking, another tab ends it');

  // ---- route with three stops: village, glacier, village again, asking for blue runs only
  const route = await page.evaluate(async () => {
    const at = async (label) => (await skiApp.sql('SELECT lon, lat FROM node WHERE label = ?', [label]))[0];
    const top = await at('Matterhorn Glacier Ride II (top station)');
    const village = await at('Matterhorn Express 1 (bottom station)');
    await skiApp.addStop(village.lon, village.lat);
    await skiApp.addStop(top.lon, top.lat);
    await skiApp.addStop(village.lon, village.lat, { fit: true });
    return { stops: skiApp.state.stops.map((stop) => stop.label) };
  });
  await page.waitForTimeout(6000);
  const closed = await panel(page);
  await shot(page, '7-route-three-stops');
  const stepCount = await page.locator('#route-steps li').count();
  const parts = await rows(page, '#route-steps .part b');
  const partLines = await rows(page, '#route-steps .part summary small');
  await page.locator('#route-steps details').nth(1).locator('summary').click();
  await page.locator('#route-steps details').nth(1).locator('li').nth(2).hover();
  await page.waitForTimeout(300);
  const leg = await pointed(page);
  const steps = await rows(page, '#route-steps details >> nth=1 >> li');
  await shot(page, '8-route-step-points-at-the-map');
  const listed = await page.evaluate(() => [...document.querySelectorAll('#stops li')].map((li) => `${li.querySelector('b').textContent} ${li.querySelector('span').textContent}`));
  const adding = await content(page, '#add-stop');
  print('Route', { ...route, listed, adding, result: await text(page, '#route-result'),
    bar: await page.getAttribute('#route-bar', 'aria-label'), parts, partLines, steps: stepCount, secondPart: steps.slice(0, 4),
    pointedAt: leg, pins: await rows(page, '.pin'), tabBadge: await page.getAttribute('#tab-route', 'data-count'),
    panelWithStepsClosed: closed, panelWithOnePartOpen: await panel(page) });
  expect(route.stops.length === 3 && parts.length === 2 && stepCount >= 8, 'route through three stops has two parts');
  expect(parts.join('|') === `${route.stops[0]} to ${route.stops[1]}|${route.stops[1]} back to ${route.stops[0]}`, 'each part is headed by its two stops, the last one back to the start');
  // The village is the start and the end: it is listed once, with the way back to it as the last row, and counted once.
  expect(listed.join('|') === `A ${route.stops[0]}|B ${route.stops[1]}|A Back to the start` && adding === 'CAdd another stop' && await page.getAttribute('#tab-route', 'data-count') === '2',
    'a route that ends where it starts lists its start once: then the way back, and the next stop would be C');
  expect(closed.tab === 'route' && closed.screens <= 1, 'the route with its steps closed fits the panel');
  expect(leg.length >= 1 && leg.every((kind) => kind === 'leg'), 'a step points at its stretch on the map');
  // The end has no pin of its own either, which would lie on the start's.
  expect((await rows(page, '.pin')).join() === 'A,B', 'one pin per stop, and none for an end that is the start');
  expect(!/DuckPGQ|ms\b/.test(await text(page, '#route-result')), 'no engine talk in the route');
  const took = /(\d+ min|\d+ h \d\d)$/;
  expect(/, about (\d+ min|\d+ h \d\d): /.test(await text(page, '#route-result')) && partLines.every((line) => line.includes(', about '))
    && steps.every((step) => took.test(step)) && await page.locator('#route-note').isVisible(), 'the route, its parts and its steps say how long they take');
  // what the times are worth: one line, and how they are counted behind it
  const note = await page.evaluate(() => { const el = document.getElementById('route-note'); return { line: el.querySelector('summary').textContent, open: el.open, high: Math.round(el.getBoundingClientRect().height) }; });
  await page.locator('#route-note summary').click();
  note.rest = await page.locator('#route-note div').innerText();
  await page.locator('#route-note summary').click();
  expect(note.line === 'Times are rough, without queues or breaks.' && !note.open && note.high < 24 && note.rest === 'A lift is counted at its ride time, skiing at a steady 20 km/h.',
    `the times are rough, says one line under the steps, and how they are counted opens under it (${note.high} px: ${note.rest})`);
  // heights: metres down on skis, metres up on each lift, and the profile of the whole route
  const high = await page.evaluate(() => ({
    result: document.getElementById('route-result').textContent,
    lifts: [...document.querySelectorAll('#route-steps li')].map((li) => li.textContent).filter((step) => step.startsWith('↑')),
    chart: document.querySelector('#route-chart svg')?.getAttribute('aria-label') ?? null,
  }));
  await page.hover('#route-chart svg', { position: { x: 200, y: 70 } });
  await page.waitForTimeout(300);
  const onChart = { tip: await text(page, '#route-chart .tip'), pointedAt: await pointed(page) };
  print('Heights on the route', { ...high, ...onChart });
  const skied = Number(high.result.match(/and ([\d,]+) m down on skis/)?.[1].replace(',', ''));
  expect(skied > 1800 && skied < 2600, 'the route says how many metres it goes down on skis');
  expect(high.lifts.length === 3 && high.lifts.every((step) => /, [\d,]+ m up, /.test(step)), 'each lift says how far it climbs');
  expect(/from 1,6\d\d m to 1,6\d\d m over .* between 1,6\d\d m and 3,8\d\d m/.test(high.chart ?? ''), 'the profile runs from the village to the glacier and back');
  expect(/ m$/.test(onChart.tip.split('\n')[0]) && /along the route: /.test(onChart.tip) && onChart.pointedAt.join() === 'dot', 'a point on the profile reads its height and shows on the map');
  // the GPX file: a waypoint per stop, a track per part, a height on every point
  const gpx = await page.evaluate(() => {
    const file = skiApp.gpx(), doc = new DOMParser().parseFromString(file, 'application/xml');
    const count = (tag) => doc.getElementsByTagName(tag).length;
    const heights = [...doc.getElementsByTagName('ele')].map((e) => Number(e.textContent));
    return { wellFormed: !count('parsererror'), waypoints: count('wpt'), tracks: count('trk'), points: count('trkpt'), bytes: file.length,
      heights: heights.length, lowest: Math.min(...heights), highest: Math.max(...heights),
      names: [...doc.getElementsByTagName('name')].map((n) => n.textContent) };
  });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#route-gpx')]);
  print('GPX', { ...gpx, downloaded: download.suggestedFilename() });
  expect(gpx.wellFormed && gpx.waypoints === 3 && gpx.tracks === 2 && gpx.points > 200, 'the route as GPX: a waypoint per stop, a track per part');
  expect(gpx.heights === gpx.points + gpx.waypoints && gpx.lowest > 1500 && gpx.highest > 3700 && gpx.highest < 3900, 'every point of the GPX file has its height');

  // ---- the route kept on this device, and forgotten again (from another mode and another page: tests/walk/routes.mjs)
  const keep = () => page.evaluate(() => {
    const button = document.getElementById('route-save'), box = document.getElementById('saved');
    return { button: button.hidden ? null : `${button.textContent}${button.disabled ? ', done' : ''}`, list: box.hidden ? null : box.querySelector('summary').textContent,
      rows: [...box.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()), current: box.querySelectorAll('li[aria-current]').length,
      address: JSON.parse(localStorage.getItem('ski-saved') ?? '[]')[0]?.address ?? null };
  });
  const unkept = await keep();
  await page.click('#route-save');
  const kept = await keep();
  await page.click('#saved li .out');
  const unkeptAgain = await keep();
  print('The route kept on this device', { unkept, kept, unkeptAgain });
  expect(unkept.button === 'Save' && unkept.list === null, 'a route that is found can be saved');
  expect(kept.button === 'Saved, done' && kept.list === 'Saved on this device (1)' && kept.rows.length === 1 && kept.current === 1
    && /^Round trip from .+ski · [\d.,]+ k?m, about .+ · \d+ \w+×$/.test(kept.rows[0]) && /^tab=route&stops=[^&]+&tier=\w+$/.test(kept.address),
    `saved, it is listed under the route with what it is, and what is kept is its address (${kept.rows[0]})`);
  expect(unkeptAgain.button === 'Save' && unkeptAgain.list === null && unkeptAgain.address === null, 'and it can be forgotten again');
  expect(download.suggestedFilename() === 'ski-route.gpx', 'the button downloads the GPX file');
  await page.hover('#search');
  const address = await page.evaluate(() => location.href);

  // ---- the stops in another order: the top station dragged to the start, and put back with the keys
  const order = () => page.evaluate(() => {
    const a = [...document.querySelectorAll('.pin')].find((pin) => pin.textContent === 'A').getBoundingClientRect();
    return { listed: [...document.querySelectorAll('#stops li')].map((li) => `${li.querySelector('b').textContent} ${li.querySelector('span').textContent}`),
      parts: [...document.querySelectorAll('#route-steps .part b')].map((b) => b.textContent), result: document.getElementById('route-result').textContent,
      inAddress: decodeURIComponent(/stops=([^&]*)/.exec(location.hash)?.[1] ?? '').split(';'), pinA: [Math.round(a.x), Math.round(a.y)],
      grips: document.querySelectorAll('#stops .grip:enabled').length, held: document.activeElement?.className ?? null };
  });
  await page.locator('#stops').scrollIntoViewIfNeeded();      // the steps of the route had pushed the stops out of sight
  const inOrder = await order();
  const grip = await page.locator('#stops .grip').nth(1).boundingBox(), firstRow = await page.locator('#stops li').nth(0).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, firstRow.y + 2, { steps: 6 });
  await page.waitForTimeout(200);
  const lifted = await page.evaluate(() => [...document.querySelectorAll('#stops li')].map((li) => (li.classList.contains('moving') ? 'held' : li.style.transform ? 'aside' : 'still')).join());
  await shot(page, '8b-stop-dragged');
  await page.mouse.up();
  await page.waitForTimeout(2500);
  const reordered = await order();
  await page.locator('#stops .grip').nth(0).focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(2500);
  const putBack = await order();
  await page.hover('#search');
  print('Stops in another order', { inOrder, lifted, reordered, putBack });
  const [village, glacier] = route.stops;
  // the way back is no stop to drag, or to drag another past: it stays the last row
  expect(inOrder.grips === 2 && lifted === 'aside,held,still', 'a stop is dragged by its grip, and the row above makes room');
  // it is a round trip still, now from the glacier: down to the village and back up
  expect(reordered.listed.join('|') === `A ${glacier}|B ${village}|A Back to the start` && reordered.parts.join('|') === `${glacier} to ${village}|${village} back to ${glacier}`,
    'let go, it is the start, the way back leads to it, and the route is found again');
  expect(reordered.inAddress.join(';') === [inOrder.inAddress[1], inOrder.inAddress[0], inOrder.inAddress[1]].join(';')
    && reordered.pinA.join() !== inOrder.pinA.join(), 'the address and the pins on the map follow');
  expect(putBack.listed.join('|') === inOrder.listed.join('|') && putBack.result === inOrder.result && putBack.inAddress.join(';') === inOrder.inAddress.join(';')
    && putBack.held === 'grip', 'the arrow keys move a stop too, and keep hold of it');

  // ---- a third stop goes in before the way back; the way back taken out leaves the way there; and a stop can be taken out
  const taken = {};
  await page.evaluate(async () => {
    const [furi] = await skiApp.sql("SELECT lon, lat FROM node WHERE label LIKE '%(top station)' ORDER BY (lon - 7.7306) ** 2 + (lat - 45.9995) ** 2 LIMIT 1");
    await skiApp.addStop(furi.lon, furi.lat);
  });
  taken.added = { ...(await order()), pins: (await rows(page, '.pin')).join(), badge: await page.getAttribute('#tab-route', 'data-count') };
  await page.locator('#stops li.back .out').click();
  await page.waitForTimeout(2500);
  taken.oneWay = { ...(await order()), pins: (await rows(page, '.pin')).join(), badge: await page.getAttribute('#tab-route', 'data-count') };
  await page.locator('#stops li .out').nth(1).click();
  await page.waitForTimeout(2500);
  taken.without = { ...(await order()), pins: (await rows(page, '.pin')).join() };
  await page.hover('#search');
  print('Stops added and taken out', taken);
  expect(taken.added.listed.length === 4 && taken.added.listed[0] === `A ${village}` && taken.added.listed[1] === `B ${glacier}` && /^C /.test(taken.added.listed[2])
    && taken.added.listed[3] === 'A Back to the start' && taken.added.pins === 'A,B,C' && taken.added.badge === '3' && taken.added.inAddress.length === 4
    && taken.added.inAddress[3] === taken.added.inAddress[0], 'a stop added to a round trip goes in before the way back');
  expect(taken.oneWay.listed.join('|') === taken.added.listed.slice(0, 3).join('|') && taken.oneWay.pins === 'A,B,C' && taken.oneWay.badge === '3' && taken.oneWay.inAddress.length === 3
    && taken.oneWay.parts.every((part) => !/ back to /.test(part)), 'the way back can be taken out: the route ends at its last stop');
  expect(taken.without.listed.join('|') === `A ${village}|${taken.added.listed[2].replace(/^C/, 'B')}` && taken.without.pins === 'A,B', 'a stop can be taken out');

  // ---- the train: Lauterbrunnen up to Wengen with lifts and blue runs only
  const train = await page.evaluate(async () => {
    const station = async (lon, lat) => (await skiApp.sql(`
      SELECT n.lon, n.lat FROM node n JOIN hop h ON h.src = n.id
      WHERE h.lift_type = 'railway' ORDER BY (n.lon - ${lon}) ** 2 + (n.lat - ${lat}) ** 2 LIMIT 1`))[0];
    const lauterbrunnen = await station(7.9087, 46.5985), wengen = await station(7.9212, 46.6056);
    skiApp.clearRoute();
    await skiApp.addStop(lauterbrunnen.lon, lauterbrunnen.lat);
    await skiApp.addStop(wengen.lon, wengen.lat, { fit: true });
    return { lauterbrunnen, wengen };
  });
  await page.waitForTimeout(5000);
  const trainSteps = await rows(page, '#route-steps li');
  print('Train', { ...train, result: await text(page, '#route-result'), steps: trainSteps,
    stepsOpen: await page.locator('#route-steps details[open]').count() });
  expect(trainSteps.some((step) => step.includes('Train')) && !(await text(page, '#route-result')).includes('no way'), 'the train to Wengen counts as a lift');
  expect(await page.locator('#route-steps details[open]').count() === 1, 'a short route shows its steps straight away');
  await shot(page, '9-train');

  // ---- across the border: from Zermatt down to Breuil-Cervinia in Italy
  const border = await page.evaluate(async () => {
    const [village] = await skiApp.sql("SELECT lon, lat FROM node WHERE label = 'Matterhorn Express 1 (bottom station)'");
    const [cervinia] = await skiApp.sql(`SELECT lon, lat, label FROM node WHERE label LIKE '%(bottom station)'
                                          ORDER BY (lon - 7.6310) ** 2 + (lat - 45.9340) ** 2 LIMIT 1`);
    skiApp.clearRoute();
    await skiApp.addStop(village.lon, village.lat);
    await skiApp.addStop(cervinia.lon, cervinia.lat, { fit: true });
    const route = await skiApp.updateRoute();
    const runs = route.parts[0].found ? route.parts[0].legs.filter((leg) => leg.kind === 'run').map((leg) => `'${leg.feature_id}'`) : [];
    const [italian] = await skiApp.sql(`SELECT count(*) AS n FROM runs WHERE country = 'IT' AND id IN (${runs.join() || "''"})`);
    return { to: cervinia.label, found: route.parts[0].found, italianRuns: Number(italian.n), result: document.getElementById('route-result').textContent };
  });
  await page.waitForTimeout(4000);
  print('Across the border', border);
  expect(border.found && border.italianRuns >= 1, 'a route crosses the border into Italy');
  await shot(page, '9b-across-the-border');

  // ---- where am I: a route that starts there, and the dot on the map
  const context = page.context();
  await context.grantPermissions(['geolocation']);
  const station = await page.evaluate(async () => (await skiApp.sql("SELECT lon, lat FROM node WHERE label = 'Matterhorn Express 1 (bottom station)'"))[0]);
  await context.setGeolocation({ latitude: 47.3779, longitude: 8.5403 });              // Zurich main station: no piste for miles
  await page.evaluate(() => skiApp.clearRoute());
  await page.click('#tab-areas');
  await page.click('#tab-route');
  const offered = await page.locator('#from-here').isVisible();
  await page.click('#from-here');
  await page.waitForFunction(() => /not within|could not|may not/.test(document.getElementById('route-result').textContent), null, { timeout: 30_000 });
  const far = await text(page, '#route-result');
  await context.setGeolocation({ latitude: station.lat + 0.0004, longitude: station.lon });   // some 45 m from the valley station in Zermatt
  await page.waitForTimeout(11_000);                                                    // the page accepts a position up to 10 s old
  await page.click('#from-here');
  await page.waitForFunction(() => skiApp.state.stops.length === 1, null, { timeout: 30_000 });
  await page.waitForTimeout(3500);
  const here = await page.evaluate(() => ({ start: skiApp.state.stops[0].label, picking: skiApp.state.picking,
    button: document.getElementById('add-stop').textContent.trim(), offeredStill: !document.getElementById('from-here').hidden,
    zoom: +skiApp.map.getZoom().toFixed(1) }));
  await page.click('.maplibregl-ctrl-geolocate');
  await page.waitForTimeout(4000);
  const dot = await page.locator('.maplibregl-user-location-dot').count();
  await shot(page, '9c-where-am-i');
  await page.click('.maplibregl-ctrl-geolocate');                                       // and off again
  print('Where am I', { offered, far, ...here, dotOnTheMap: dot });
  expect(offered && far.includes('not within 400 m'), 'far from any run, the page says so');
  expect(here.start.includes('Matterhorn Express 1') && here.picking && here.button.includes('the end') && !here.offeredStill, 'a route starts at the lift nearest to the device, and the next click sets its end');
  expect(dot === 1, 'the map shows where the device is');

  // ---- what blue runs reach from the village
  await page.evaluate(async () => {
    const [village] = await skiApp.sql("SELECT lon, lat FROM node WHERE label = 'Matterhorn Express 1 (bottom station)'");
    skiApp.clearRoute();
    await skiApp.addStop(village.lon, village.lat);
    skiApp.map.jumpTo({ center: [village.lon, village.lat], zoom: 12.5 });
  });
  await page.waitForTimeout(4000);
  print('Reach', await text(page, '#route-result'));
  expect(/\d+ runs/.test(await text(page, '#route-result')), 'one stop shows what it reaches');
  await shot(page, '10-reach-on-blue');
  await page.evaluate(() => skiApp.clearRoute());

  // ---- a run without a name is called by its number or by where it leads
  const titles = await page.evaluate(async () => {
    const out = {};
    for (const [kind, where] of [['numbered', 'ref IS NOT NULL'], ['described', 'ref IS NULL AND described IS NOT NULL'], ['neither', 'ref IS NULL AND described IS NULL']]) {
      const [r] = await skiApp.sql(`SELECT id FROM runs WHERE downhill AND name IS NULL AND ${where} AND length_m > 300 ORDER BY id LIMIT 1`);
      await skiApp.showRunById(r.id, { fit: false });
      out[kind] = document.getElementById('run-name').textContent;
    }
    return out;
  });
  print('Titles of runs without a name', titles);
  expect(titles.numbered.startsWith('Piste ') && /^Unnamed run (to|from|along) /.test(titles.described) && titles.neither === 'Unnamed run', 'runs without a name get a title');
  await page.evaluate((id) => skiApp.showRunById(id, { fit: false }), run.id);

  // ---- search
  await page.fill('#search', 'matter');
  await page.waitForTimeout(1200);
  print('Search for "matter"', await rows(page, '#search-results li'));
  expect(await page.locator('#search-results li button').count() >= 2, 'search finds areas or runs');
  await page.keyboard.press('Escape');

  // ---- the chips; and a filter that is more than a condition must be refused
  await page.click('#presets button:has-text("Black runs")');
  await page.waitForTimeout(800);
  const chips = await page.evaluate(() => ({ where: skiApp.state.where,
    pressed: [...document.querySelectorAll('#presets [aria-pressed=true]')].map((b) => b.textContent) }));
  const guard = await page.evaluate(async () => {
    const refused = [];
    for (const attempt of ['true); DROP TABLE runs; --', 'true); DROP TABLE runs; SELECT (1']) {
      await skiApp.applyWhere(attempt);
      refused.push(document.getElementById('status').textContent.split('\n')[0]);
    }
    await skiApp.applyWhere('downhill AND length_m > 7000');
    const custom = [...document.querySelectorAll('#presets [aria-pressed=true]')].map((b) => b.textContent);
    await skiApp.applyWhere('downhill');
    return { refused, custom, runsLeft: (await skiApp.sql('SELECT count(*) AS n FROM runs'))[0].n, where: skiApp.state.where,
      statusShown: !document.getElementById('status').hidden };
  });
  print('Chips and the filter guard', { chips, ...guard });
  expect(chips.where.includes("colour = 'black'") && chips.pressed.join() === 'Black runs', 'a chip filters the runs and shows as pressed');
  expect(guard.custom.join() === 'Custom filter', 'a condition that is no chip gets one of its own');
  expect(guard.runsLeft > 13000 && guard.where === 'downhill' && !guard.statusShown, 'a second statement in the filter is refused, and the error goes away');
  // runs lit at night: the chip, and the line on such a run's card
  await page.click('#presets button:has-text("Lit at night")');
  await page.waitForTimeout(800);
  const lit = await page.evaluate(async () => {
    const [r] = await skiApp.sql('SELECT id FROM runs WHERE downhill AND lit ORDER BY snowmaking DESC NULLS LAST, length_m DESC LIMIT 1');
    await skiApp.showRunById(r.id, { fit: false });
    const out = { where: skiApp.state.where, drawn: (await skiApp.map.getSource('runs').getData()).features.length,
      also: [...document.querySelectorAll('#run-facts dt')].find((dt) => dt.textContent === 'Also')?.nextElementSibling.textContent,
      chips: document.querySelectorAll('#presets button').length };
    await skiApp.applyWhere('downhill');
    return out;
  });
  print('Lit at night', lit);
  expect(lit.where === 'downhill AND lit' && lit.drawn > 100 && lit.drawn < 2000 && /lit at night/.test(lit.also ?? ''), 'the chip shows the runs lit at night, and a run says so');

  // ---- the address of the route view opens the same view
  const again = await open(address);
  await again.waitForTimeout(8000);
  const restored = await again.evaluate(() => ({
    area: skiApp.state.area?.name, stops: skiApp.state.stops.map((stop) => stop.label),
    tier: skiApp.state.tier, run: skiApp.state.run, view: skiApp.state.view, result: document.getElementById('route-result').textContent,
    steps: document.querySelectorAll('#route-steps li').length,
  }));
  print('Opened from the address', { address, ...restored });
  expect(restored.stops.join('|') === route.stops.join('|') && restored.steps === stepCount, 'address restores the route');
  expect(restored.area === zermatt.name && restored.run === run.id, 'address restores area and run');
  expect(restored.view === 'route' && (await panel(again)).tab === 'route', 'address restores the tab');
  await shot(again, '12-from-address');

  // ---- the route alone on a phone: the map moves to it, and no stop ends up under the map's own buttons
  const pocketContext = await browser.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' });
  await standIn(pocketContext);
  const pocket = await open(`${url}#tab=route&stops=${/stops=([^&]*)/.exec(address)[1]}`, { context: pocketContext });
  await pocket.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
  await pocket.evaluate(() => new Promise((done) => (skiApp.map.isMoving() || !skiApp.map.loaded() ? skiApp.map.once('idle', () => done()) : done())));
  await pocket.waitForTimeout(500);
  const inPocket = await pocket.evaluate(() => {
    const box = (element) => { const r = element.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    const meet = ([l, t, r, b], [L, T, R, B]) => l < R && r > L && t < B && b > T;
    const map = box(document.getElementById('map'));
    const pins = [...document.querySelectorAll('.pin')].map((pin) => ({ letter: pin.textContent, at: box(pin) }));
    const buttons = [...document.querySelectorAll('#map .maplibregl-ctrl, #map .map-card')].map(box).filter(([l, t, r, b]) => r > l && b > t);
    return { map: map.join(), pins: pins.map((pin) => `${pin.letter} ${pin.at.join()}`), buttons: buttons.map((button) => button.join()),
      under: pins.filter((pin) => buttons.some((button) => meet(pin.at, button))).map((pin) => pin.letter),
      cut: pins.filter(({ at: [l, t, r, b] }) => l < map[0] || t < map[1] || r > map[2] || b > map[3]).map((pin) => pin.letter),
      listed: [...document.querySelectorAll('#stops li')].map((li) => `${li.querySelector('b').textContent} ${li.querySelector('span').textContent}`) };
  });
  await shot(pocket, '12b-route-on-a-phone');
  await pocketContext.close();
  print('The route on a phone', inPocket);
  expect(inPocket.pins.length === 2 && inPocket.buttons.length >= 4 && !inPocket.under.length && !inPocket.cut.length,
    `on a phone the map shows the route with its stops clear of the map's own buttons (${inPocket.pins.join(' | ')})`);
  expect(inPocket.listed.join('|') === `A ${route.stops[0]}|B ${route.stops[1]}|A Back to the start`, 'and the list reads as on a desk');

  // ---- a link made before routes had more than two ends, before the tabs, with the colouring that is gone
  const old = await open(address.replace(/stops=([^&]*?)%3B[^&]*%3B([^&]*)/, 'from=$1&to=$2').replace(/&?tab=[a-z]+/, '') + '&mode=frost');
  await old.waitForTimeout(8000);
  const oldLink = await old.evaluate(() => ({ stops: skiApp.state.stops.map((stop) => stop.label), view: skiApp.state.view, mode: skiApp.state.colouring }));
  print('Opened from an old address', oldLink);
  expect(oldLink.stops.length === 2 && oldLink.stops[0] === route.stops[0] && oldLink.stops[1] === route.stops[2], 'an address with from and to still opens');
  expect(oldLink.view === 'route' && oldLink.mode === 'difficulty', 'an old address lands on the route, with the default colouring');

  // ---- the modes. The switch opens another mode on the same part of the map, and what one
  // mode keeps in the address means nothing to the next. (The other modes have a walk-through
  // of their own, tests/walk/routes.mjs. The forecast is not asked for: three more visits would be.)
  const two = await open(`${url}#map=11.5/46.0/7.75/0/40&mode=steepness`, { prepare: (page) => page.route(/api\.open-meteo\.com/, (route) => route.abort('aborted')) });
  const inMode = (page) => page.evaluate(() => ({
    mode: skiApp.mode, title: document.title, colouring: skiApp.state.colouring, area: skiApp.state.area?.name ?? null,
    offered: [...document.querySelectorAll('#mode-switch button')].map((button) => button.textContent),
    shown: !document.getElementById('mode-switch').hidden, chosen: document.querySelector('#mode-switch [aria-checked=true]')?.textContent,
    camera: /map=[^&]*/.exec(location.hash)?.[0], address: location.hash.slice(1).replace(/map=[^&]*&?/, ''),
  }));
  const switchTo = async (page, label, id) => {
    await page.locator('#mode-switch button', { hasText: label }).click();
    await page.waitForFunction((wanted) => window.skiApp?.mode === wanted && skiApp.settled, id, { timeout: 120_000 });
  };
  await two.evaluate(async () => {
    const [area] = await skiApp.sql("SELECT id FROM ski_areas WHERE name ILIKE '%Zermatt%' ORDER BY downhill_km DESC LIMIT 1");
    await skiApp.selectArea(area.id, { fly: false });
  });
  const before = await inMode(two);
  await switchTo(two, 'Cycling', 'cycling');
  const other = { ...(await inMode(two)), routes: await two.locator('#routes tbody tr').count(), tabs: await rows(two, '#tabs button') };
  await switchTo(two, 'Ski', 'ski');
  const back = { ...(await inMode(two)), runs: await two.evaluate(async () => (await skiApp.map.getSource('runs').getData()).features.length) };
  print('The modes', { before, other, back });
  expect(before.mode === 'ski' && before.colouring === 'steepness', 'an address from before there were modes opens the first mode, with its colouring');
  expect(before.shown && before.offered.join() === 'Ski,Cycling,Mountain bike,Hiking' && before.chosen === 'Ski', 'there is a switch between the modes, on the one that is open');
  expect(/colour=steepness/.test(before.address) && /area=/.test(before.address) && !/mode=/.test(before.address), 'the first mode is not named in the address');
  expect(other.mode === 'cycling' && other.chosen === 'Cycling' && other.address === 'mode=cycling' && other.title === 'Swiss cycling routes',
    'the switch opens the other mode, and the address names it and nothing of the first');
  expect(other.camera === before.camera && other.area === null && other.routes > 100 && other.tabs.join() === 'Routes,Network,Plan',
    'the other mode opens on the same part of the map, with its own panel');
  expect(back.mode === 'ski' && back.chosen === 'Ski' && back.address === '' && back.camera === before.camera && back.title === 'Swiss ski runs'
    && back.area === null && back.colouring === 'difficulty' && back.runs > 6000, 'and back again, afresh');
  await two.close();

  // ---- the basemap: the map, aerial photos or the national map under the lines. The choice
  // is in the address, goes along to another mode and is remembered for the next visit.
  const based = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block' });
  await based.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
  const pictures = [];                                   // which of swisstopo's pictures were asked for
  based.on('request', (request) => {
    const at = new URL(request.url());
    if (at.hostname === 'wmts.geo.admin.ch') pictures.push(at.pathname.split('/')[2]);
  });
  const asked = () => [...new Set(pictures.splice(0))].join();
  const underneath = (page) => page.evaluate(async () => {
    const map = skiApp.map;
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (let i = 0; i < 120 && !map.areTilesLoaded(); i++) await new Promise((resolve) => setTimeout(resolve, 250));
    const style = map.getStyle();
    const shown = style.layers.filter((layer) => (layer.layout?.visibility ?? 'visible') === 'visible');
    const ofTheMap = shown.filter((layer) => style.sources[layer.source]?.type === 'vector');
    const names = ofTheMap.filter((layer) => layer.type === 'symbol');
    return {
      chosen: document.querySelector('#base [aria-checked=true]').textContent,
      pictures: shown.filter((layer) => layer.type === 'raster').map((layer) => layer.id).join(),
      shapes: ofTheMap.length - names.length, names: names.length,
      white: names.filter((layer) => layer.paint?.['text-color'] === 'rgba(255, 255, 250, 1)').length,
      // the zoom levels of the national map's tiles in view (MapLibre's own bookkeeping; null if it has moved)
      levels: map.style.tileManagers?.['base-topo']?.getVisibleCoordinates?.().map((tile) => tile.overscaledZ).filter((z, i, all) => all.indexOf(z) === i).join() ?? null,
      credited: /© swisstopo/.test(document.querySelector('.maplibregl-ctrl-attrib-inner').textContent),
      runsOnScreen: map.queryRenderedFeatures({ layers: ['run-hit', 'net-hit'].filter((id) => map.getLayer(id)) }).length > 0,
      address: location.hash.slice(1).replace(/map=[^&]*&?/, ''),
    };
  });
  const choose = async (page, label) => {
    if (!(await page.locator('#layers-list').isVisible())) await page.click('#layers-toggle');
    await page.locator('#base button', { hasText: label }).click();
    return underneath(page);
  };
  // zoom 12.5 over mountains: where MapLibre would by itself mix two zoom levels of tiles
  const three = await open(`${url}#map=12.5/46.0/7.75`, { context: based });
  const plain = { ...(await underneath(three)), asked: asked() };
  const photo = { ...(await choose(three, 'Satellite')), asked: asked() };
  await shot(three, '12-basemap-satellite');
  const drawn = { ...(await choose(three, 'Topo')), asked: asked() };
  await shot(three, '12-basemap-topo');
  await three.evaluate(() => skiApp.map.jumpTo({ pitch: 60 }));
  const tilted = { ...(await underneath(three)), asked: asked() };
  await three.evaluate(() => skiApp.map.jumpTo({ pitch: 0 }));
  // over it, the slopes steeper than 30 degrees, with their key
  await three.click('#layer-steep');
  const steepKey = () => three.evaluate(() => (document.getElementById('steep-key').hidden ? null : document.getElementById('steep-key').innerText.replace(/\s+/g, ' ').trim()));
  const steepOn = { ...(await underneath(three)), asked: asked(), key: await steepKey() };
  await three.click('#layers-toggle');
  steepOn.keyWithTheListClosed = await steepKey();
  await shot(three, '12-basemap-steep-slopes');
  await switchTo(three, 'Hiking', 'hiking');
  const carried = { ...(await underneath(three)), asked: asked() };
  await three.close();
  const next = await open(url, { context: based });
  const remembered = { ...(await underneath(next)), asked: asked() };
  await next.close();
  const linked = await open(`${url}#map=12.5/46.0/7.75&base=satellite`, { context: based });
  const fromLink = { ...(await underneath(linked)), asked: asked() };
  const backToMap = { ...(await choose(linked, 'Map')), asked: asked() };
  await linked.close();
  const afterwards = await open(url, { context: based });
  const forgotten = { ...(await underneath(afterwards)), asked: asked() };
  await afterwards.close();
  await based.close();
  print('The basemap', { plain, photo, drawn, tilted, steepOn, carried, remembered, fromLink, backToMap, forgotten });
  expect(plain.chosen === 'Map' && plain.pictures === '' && plain.shapes > 30 && plain.names > 10 && plain.white === 0 && plain.asked === '' && plain.address === '',
    'the page opens on the plain map, and asks for no picture');
  expect(photo.chosen === 'Satellite' && photo.pictures === 'base-satellite' && photo.shapes === 0 && photo.names > 10 && photo.white >= photo.names - 1
    && photo.asked === 'ch.swisstopo.swissimage' && photo.address === 'base=satellite' && photo.credited && photo.runsOnScreen,
    'aerial photos take the place of the map, its place names stay in white, the runs stay, and the address says so');
  expect(drawn.chosen === 'Topo' && drawn.pictures === 'base-topo' && drawn.shapes === 0 && drawn.names === 0
    && drawn.asked === 'ch.swisstopo.pixelkarte-farbe-winter' && drawn.address === 'base=topo' && drawn.credited && drawn.runsOnScreen,
    'the national map takes its place, in the winter edition for skiing, with its own names');
  expect(drawn.levels === null || !drawn.levels.includes(','), 'seen from above, the national map is of one zoom level: no seams');
  expect(tilted.levels === null || tilted.levels.includes(','), 'tilted, it is finer close by than far off');
  expect(steepOn.pictures === 'base-topo,steep' && steepOn.asked === 'ch.swisstopo.hangneigung-ueber_30' && steepOn.address === 'base=topo&steep=1'
    && steepOn.key === '30° 35° 40° 45° 50°+' && steepOn.keyWithTheListClosed === steepOn.key && steepOn.runsOnScreen,
    'the slopes steeper than 30 degrees go over the basemap and under the runs, with a key that stays when the list is closed');
  expect(carried.chosen === 'Topo' && carried.pictures === 'base-topo,steep' && carried.asked.split(',').sort().join() === 'ch.swisstopo.hangneigung-ueber_30,ch.swisstopo.pixelkarte-farbe'
    && carried.address === 'mode=hiking&base=topo&steep=1' && carried.runsOnScreen,
    'both go along to another mode, where the national map is the ordinary edition');
  expect(remembered.chosen === 'Topo' && remembered.pictures === 'base-topo' && remembered.address === 'base=topo', 'the choice made by hand is remembered on the next visit');
  expect(fromLink.chosen === 'Satellite' && fromLink.pictures === 'base-satellite' && fromLink.address === 'base=satellite', 'an address that names a basemap opens on that one');
  expect(backToMap.chosen === 'Map' && backToMap.pictures === '' && backToMap.shapes === plain.shapes && backToMap.names === plain.names && backToMap.white === 0 && backToMap.address === '',
    'back on the map, it is as it was');
  expect(forgotten.chosen === 'Map' && forgotten.asked === '' && forgotten.address === '', 'and that is remembered too');

  // ---- an itinerary against the avalanche bulletin. Today's levels are what they are, so one
  // region is given level 4 above 1,500 m; then above 4,500 m, which no run reaches.
  const snowy = await open(url);
  const flagged = await snowy.evaluate(async () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 700));
    // the longest piece of an itinerary in a region the bulletin covers, and the places it joins
    const [piece] = await skiApp.sql(`
      SELECT r.id, r.name, a.lon AS lon0, a.lat AS lat0, b.lon AS lon1, b.lat AS lat1
      FROM hop h JOIN runs r ON r.id = h.feature_id JOIN node a ON a.id = h.src JOIN node b ON b.id = h.dst
      WHERE h.kind = 'run' AND r.colour = 'yellow' AND r.top_m BETWEEN 2000 AND 4000
        AND EXISTS (FROM avalanche v WHERE v.level > 0 AND ST_Intersects(v.geometry, r.geometry))
      ORDER BY h.length_m DESC LIMIT 1`);
    const set = (above) => skiApp.sql(`
      UPDATE avalanche SET level = 4, danger = 'high', core = 'High danger above ${above}m.', core_above_m = ${above}, core_below_m = NULL
      WHERE ST_Intersects(geometry, (SELECT geometry FROM runs WHERE id = '${piece.id}'))`);
    const card = async () => { await skiApp.showRunById(piece.id, { fit: false }); await settle(); return document.getElementById('run-danger').textContent; };
    await set(1500); await skiApp.markDanger();
    const [{ level }] = await skiApp.sql(`SELECT avalanche_level AS level FROM runs WHERE id = '${piece.id}'`);
    const reached = await card();
    // a piste beside it gets no such card
    const [piste] = await skiApp.sql("SELECT id FROM runs WHERE downhill AND colour = 'red' AND avalanche_level = 4 LIMIT 1");
    await skiApp.showRunById(piste.id, { fit: false }); await settle();
    const onPiste = document.getElementById('run-danger').hidden;
    // a route along the itinerary
    skiApp.closeRun();
    document.getElementById('tier').value = '3';
    document.getElementById('tier').dispatchEvent(new Event('change'));
    await skiApp.addStop(piece.lon0, piece.lat0);
    await skiApp.addStop(piece.lon1, piece.lat1, { fit: true });
    const route = { note: document.getElementById('route-danger').textContent, hidden: document.getElementById('route-danger').hidden,
      steps: [...document.querySelectorAll('#route-steps li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()) };
    await set(4500); await skiApp.markDanger();
    const [{ level: below }] = await skiApp.sql(`SELECT avalanche_level AS level FROM runs WHERE id = '${piece.id}'`);
    const notReached = await card();
    await skiApp.updateRoute();
    return { itinerary: piece.name, level, reached, onPiste, route, below, notReached, routeNoteAfterwards: document.getElementById('route-danger').hidden };
  });
  await snowy.click('#tab-route');
  await shot(snowy, '13-itinerary-under-high-danger');
  await snowy.close();
  print('An itinerary where the avalanche danger is high', flagged);
  expect(flagged.level === 4 && /^Avalanche danger level 4 of 5, high, in .+\. High danger above 1500m\. An itinerary is neither groomed nor patrolled: check that it is open before you set off\. SLF bulletin$/.test(flagged.reached),
    'an itinerary under level 3 or more says so on its card, with a warning');
  expect(flagged.onPiste, 'a piste carries no avalanche note');
  expect(!flagged.route.hidden && /^Avalanche danger level 4 of 5, high, on an itinerary of this route today\./.test(flagged.route.note)
    && flagged.route.steps.some((step) => /avalanche danger level 4$/.test(step)), 'a route over that itinerary is warned of it, and so is its step');
  expect(flagged.below === null && /This run does not reach those heights\. SLF bulletin$/.test(flagged.notReached) && !/check that it is open/.test(flagged.notReached)
    && flagged.routeNoteAfterwards, 'a level given for heights the run does not reach brings no warning');

  // ---- asked for before it is there: the files behind the first picture held back for two seconds
  const hurried = await open(url, { settled: false, prepare: (page) =>
    page.route(/data\/ski\/(runs_other|run_segments|run_profile|nodes|hops)\.parquet/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    }) });
  const early = await hurried.evaluate(async () => {
    const drawn = async (source) => (await skiApp.map.getSource(source).getData()).features.length;
    const late = "('run_segments', 'run_profile', 'node', 'hop')";
    const atFirstPicture = {
      lateTables: (await skiApp.sql(`SELECT count(*) AS n FROM duckdb_tables() WHERE table_name IN ${late}`))[0].n,
      runsInTable: (await skiApp.sql('SELECT count(*) AS n FROM runs'))[0].n, runsDrawn: await drawn('runs'), liftsDrawn: await drawn('lifts'),
      areas: document.querySelectorAll('#areas tbody tr').length,
    };
    const said = new Set();
    const line = document.getElementById('status');
    new MutationObserver(() => { if (line.textContent) said.add(line.textContent); }).observe(line, { childList: true, characterData: true, subtree: true });
    // a colouring by stretch, a run's profile, the trails, a stop: each has to wait for its table
    await skiApp.setColouring('steepness');
    const stretches = await drawn('segments');
    const [run] = await skiApp.sql("SELECT id FROM runs WHERE downhill AND ski_area ILIKE '%Zermatt%' ORDER BY length_m DESC LIMIT 1");
    await skiApp.showRunById(run.id);
    const chart = document.querySelectorAll('#chart svg').length, profileRows = document.querySelectorAll('#profile-table tbody tr').length;
    const trailsShown = await skiApp.applyWhere("list_contains(uses, 'nordic')");
    const trails = await drawn('runs');
    await skiApp.applyWhere('downhill');
    await skiApp.setColouring('difficulty');
    await skiApp.addStop(7.742827, 46.014693);              // the Matterhorn Express in Zermatt
    const stop = skiApp.state.stops[0]?.label;
    return { atFirstPicture, said: [...said], stretches, chart, profileRows, trailsShown, trails, stop,
      lateTablesNow: (await skiApp.sql(`SELECT count(*) AS n FROM duckdb_tables() WHERE table_name IN ${late}`))[0].n };
  });
  await hurried.waitForFunction(() => skiApp.settled, null, { timeout: 180_000 });
  await hurried.waitForFunction(() => /From here, on/.test(document.getElementById('route-result').textContent), null, { timeout: 30_000 });
  print('Asked for before it was there', { ...early, afterwards: await content(hurried, '#route-result'), status: await content(hurried, '#status') });
  expect(early.atFirstPicture.lateTables === 0 && early.atFirstPicture.runsInTable === early.atFirstPicture.runsDrawn && early.atFirstPicture.runsDrawn > 6000
    && early.atFirstPicture.liftsDrawn > 2000 && early.atFirstPicture.areas > 90, 'the first picture is there with the downhill runs, the lifts and the areas, before any other table');
  expect(early.said.some((line) => /^Reading /.test(line)), 'the page says what it is waiting for');
  expect(early.stretches > 20000 && early.chart === 1 && early.profileRows > 50, 'a colouring by stretch and a profile wait for their tables');
  expect(early.trailsShown && early.trails > 3000, 'the trails wait for the other runs');
  expect(early.stop === 'Matterhorn Express 1 (bottom station)' && early.lateTablesNow === 4, 'a stop waits for the lifts and runs to be linked up');
  expect((await content(hurried, '#status')) === '', 'no status line is left behind');
  await hurried.close();

  // ---- a second visit takes the files from the browser's own store; one that has changed since is fetched again
  const visitor = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block' });
  await standIn(visitor);
  const firstVisit = await open(url, { context: visitor });
  const fetchedFirst = await firstVisit.evaluate(() => Object.values(skiApp.arrived).filter((f) => !f.kept).length);
  await firstVisit.close();
  const secondVisit = await open(url, { context: visitor });
  const second = await secondVisit.evaluate(async () => ({
    kept: Object.values(skiApp.arrived).filter((f) => f.kept).length, said: skiApp.facts().join(' · ').match(/[\d.]+ MB of data[^·.]*/)?.[0],
    held: (await (await caches.open('ski-data')).keys()).length,
    drawn: (await skiApp.map.getSource('runs').getData()).features.length,
  }));
  await secondVisit.close();
  // the list now names another snow file: only that one is fetched, and the old one is let go
  const thirdVisit = await open(url, { context: visitor, prepare: (page) => page.route(/data\/ski\/manifest\.json/, async (route) => {
    const list = await (await route.fetch()).json();
    list.find((entry) => entry.file === 'snow_stations.parquet').hash = 'f'.repeat(64);
    await route.fulfill({ json: list });
  }) });
  const third = await thirdVisit.evaluate(async () => ({
    fetched: Object.entries(skiApp.arrived).filter(([, f]) => !f.kept).map(([name]) => name),
    held: (await (await caches.open('ski-data')).keys()).length,
    stations: (await skiApp.sql('SELECT count(*) AS n FROM snow_station'))[0].n,
  }));
  await thirdVisit.close();
  await visitor.close();
  print('A second visit, and one after a file changed', { fetchedOnTheFirst: fetchedFirst, second, third });
  expect(fetchedFirst === 9 && second.kept === 9 && second.held === 9 && second.drawn > 6000, 'a second visit takes all nine files from the browser');
  expect(third.fetched.join() === 'snow_stations' && third.held === 8, 'a changed file is fetched again, alone, and the old one is dropped');

  if (problems.length) print('Problems in the browser', [...new Set(problems)].join('\n'));
  if (failures.length) print('FAILED', failures);
  failed = failures.length > 0 || problems.length > 0;
} catch (error) {
  failed = true;
  console.error(error);
  if (problems.length) print('Problems in the browser', [...new Set(problems)].join('\n'));
  if (failures.length) print('FAILED so far', failures);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? '\nSmoke test FAILED' : '\nSmoke test passed');
process.exit(failed ? 1 : 0);
