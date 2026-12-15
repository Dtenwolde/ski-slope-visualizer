// Opens the page in headless Chrome and walks through what it offers: the three tabs of
// the panel, the area table and an area's forecast, the colourings, a run's profile, routes,
// what the panel points at on the map, the search, the SQL console and a shared address.
// Prints what it saw and saves screenshots.
//   node scripts/smoke.mjs [screenshot folder]
// It asks Open-Meteo and SLF for today's weather, as the page does.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const shots = process.argv[2] ?? 'out';
await mkdir(shots, { recursive: true });

const server = await serve('web', 0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [];
const failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };

async function open(address) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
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
  await page.waitForFunction(() => skiApp.settled, null, { timeout: 180_000 });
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

let failed = false;
try {
  const page = await open(url);

  // ---- start
  const start = await page.evaluate(async () => ({
    version: (await skiApp.sql('SELECT version() AS v'))[0].v,
    extensions: (await skiApp.sql("SELECT extension_name FROM duckdb_extensions() WHERE loaded AND extension_name IN ('spatial', 'duckpgq') ORDER BY 1")).map((r) => r.extension_name),
    tables: await skiApp.sql(`SELECT table_name, estimated_size AS rows FROM duckdb_tables() WHERE table_name IN
      ('runs', 'lifts', 'ski_areas', 'run_segments', 'node', 'hop', 'stop', 'unit', 'area_weather', 'avalanche', 'area_danger') ORDER BY 1`),
    graphs: await skiApp.sql("SELECT count(*) AS n FROM stop_component"),
    statusShown: !document.getElementById('status').hidden,
    panelWords: document.getElementById('panel').innerText.split(/\s+/).length,
  }));
  print('Start', { ...start, status: await content(page, '#status'), engine: await content(page, '#engine'), panel: await panel(page) });
  expect(start.version.startsWith('v2.'), 'DuckDB 2.x');
  expect(start.extensions.length === 2, 'spatial and duckpgq loaded');
  expect(!start.statusShown, 'no status line once everything is loaded');
  expect(/DuckDB-WASM v2.*runs drawn.*graph of.*forecast for/.test(await content(page, '#engine')), 'the engine facts are in the console');
  const areaRows = await rows(page, '#areas tbody tr');
  print('Ski areas table, first rows', areaRows.slice(0, 4));
  expect(areaRows.length > 90, 'area table filled');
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
  print('Area card', {
    area: zermatt.name,
    facts: await rows(page, '#area-facts dd'),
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
  for (const mode of ['steepness', 'facing', 'difficulty']) {
    await page.click(`#modes button[data-mode=${mode}]`);
    await page.waitForTimeout(mode === 'steepness' ? 5000 : 2500);
    print(`Runs in view by ${mode}`, await rows(page, '#stats tbody tr, #stats tfoot tr'));
    expect(await page.locator('#stats tbody tr').count() >= 2, `${mode}: classes in view`);
    if (mode !== 'difficulty') await shot(page, `5-colour-by-${mode}`);
  }
  expect(await page.locator('#modes button').count() === 3, 'three colourings');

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
    const top = await at('Trockener Steg - Klein Matterhorn Glacier Ride (top station)');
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
  print('Route', { ...route, listed: await rows(page, '#stops li span'), result: await text(page, '#route-result'),
    bar: await page.getAttribute('#route-bar', 'aria-label'), parts, partLines, steps: stepCount, secondPart: steps.slice(0, 4),
    pointedAt: leg, pins: await rows(page, '.pin'), tabBadge: await page.getAttribute('#tab-route', 'data-count'),
    panelWithStepsClosed: closed, panelWithOnePartOpen: await panel(page) });
  expect(route.stops.length === 3 && parts.length === 2 && stepCount >= 8, 'route through three stops has two parts');
  expect(parts.every((part, i) => part === `${route.stops[i]} to ${route.stops[i + 1]}`), 'each part is headed by its two stops');
  expect(closed.tab === 'route' && closed.screens <= 1, 'the route with its steps closed fits the panel');
  expect(leg.length >= 1 && leg.every((kind) => kind === 'leg'), 'a step points at its stretch on the map');
  expect((await page.locator('.pin').count()) === 3, 'one pin per stop');
  expect(!/DuckPGQ|ms\b/.test(await text(page, '#route-result')), 'no engine talk in the route');
  await page.hover('#search');
  const address = await page.evaluate(() => location.href);

  // ---- taking the middle stop out leaves no way: lifts only go up
  await page.locator('#stops li button').nth(1).click();
  await page.waitForTimeout(1500);
  print('Middle stop taken out', { listed: await rows(page, '#stops li span'), result: await text(page, '#route-result') });
  expect((await page.locator('#stops li').count()) === 2, 'a stop can be taken out');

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

  // ---- SQL console: every example
  await page.click('#console-toggle');
  print('Under the console bar', await text(page, '#engine'));
  const examples = await page.locator('#examples option').count() - 1;
  for (let i = 0; i < examples; i++) {
    const label = await page.locator('#examples option').nth(i + 1).innerText();
    await page.selectOption('#examples', String(i));
    await page.waitForFunction(() => /\d|failed/.test(document.getElementById('console-status').textContent), null, { timeout: 120_000 });
    const said = await text(page, '#console-status');
    const error = await page.locator('#result .error').count() ? await text(page, '#result .error') : null;
    print(`Console: ${label}`, error ? `${said}: ${error}` : said);
    expect(!error, `console example "${label}"`);
    if (label.startsWith('Graph: the largest')) { await page.waitForTimeout(5000); await shot(page, '11-console-networks'); }
    await page.evaluate(() => { document.getElementById('console-status').textContent = ''; });
  }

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

  // ---- a link made before routes had more than two ends, before the tabs, with the colouring that is gone
  const old = await open(address.replace(/stops=([^&]*?)%3B[^&]*%3B([^&]*)/, 'from=$1&to=$2').replace(/&?tab=[a-z]+/, '') + '&mode=frost');
  await old.waitForTimeout(8000);
  const oldLink = await old.evaluate(() => ({ stops: skiApp.state.stops.map((stop) => stop.label), view: skiApp.state.view, mode: skiApp.state.mode }));
  print('Opened from an old address', oldLink);
  expect(oldLink.stops.length === 2 && oldLink.stops[0] === route.stops[0] && oldLink.stops[1] === route.stops[2], 'an address with from and to still opens');
  expect(oldLink.view === 'route' && oldLink.mode === 'difficulty', 'an old address lands on the route, with the default colouring');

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
