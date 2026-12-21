// Opens the page as phones and a tablet would (size, touch, mobile user agent) and walks
// through it with taps: the layout, the panel under a finger, an area, a run tapped on the
// map, the chart, a route picked on the map, the sizes of what is pressed and read, the bar
// between map and panel, the avalanche layer. Prints what it saw and saves screenshots.
//   node tests/walk/phone.mjs [address] [screenshot folder]      (without an address: the local web/ folder)
// It is Chrome made to look like a phone: it shows what the page does with a small touch
// screen, not what Safari on a real iPhone does.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { standIn } from './forecast.mjs';
import { sizes, sideways } from './sizes.mjs';

const [address, shots = 'out'] = process.argv.slice(2);
await mkdir(shots, { recursive: true });
const server = address ? null : await serve('web', 0);
const url = address ?? `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [];
const failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };
const print = (title, value) => console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

async function open(device) {
  const context = await browser.newContext({ ...devices[device] });
  await standIn(context);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${device}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${device}: ${e}`));
  await page.goto(url);
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 120_000 });
  const started = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!started.ready) throw new Error(`${device}: the page did not start: ${started.error}`);
  await page.waitForFunction(() => skiApp.settled, null, { timeout: 180_000 });
  await page.waitForTimeout(2000);
  return page;
}
const layout = (page) => page.evaluate(() => {
  const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
  const view = document.querySelector('.view:not([hidden])'), panel = document.getElementById('panel'), tabs = document.getElementById('tabs');
  // `view`: how wide the view is and how much of it is in sight; `room`: what it has once the panel is scrolled and only the tabs are left above it
  const seen = Math.round(panel.getBoundingClientRect().bottom - Math.max(view.getBoundingClientRect().top, tabs.getBoundingClientRect().bottom));
  return { window: [innerWidth, innerHeight], map: box('map'), panel: box('panel'), view: [view.clientWidth, seen], room: panel.clientHeight - tabs.offsetHeight,
    widerThanScreen: document.documentElement.scrollWidth > innerWidth || document.getElementById('panel').scrollWidth > document.getElementById('panel').clientWidth,
    tab: document.querySelector('#tabs [aria-selected=true]').dataset.view };
});
/** Where a place on the map is on the screen. */
const onScreen = (page, lon, lat) => page.evaluate(([x, y]) => {
  const p = skiApp.map.project([x, y]), r = document.getElementById('map').getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, [lon, lat]);
/** Where the parts of the panel are, in px below its top edge: [top, bottom]. `status`: how high the line is that says what is loading; `under`: what is left of the panel under the tabs. */
const parts = (page) => page.evaluate(() => {
  const panel = document.getElementById('panel'), edge = panel.getBoundingClientRect();
  const at = (el) => { const box = el.getBoundingClientRect(); return [Math.round(box.top - edge.top), Math.round(box.bottom - edge.top)]; };
  return { scrolled: Math.round(panel.scrollTop), search: at(document.getElementById('search')), modes: at(document.getElementById('mode-switch')), tabs: at(document.getElementById('tabs')),
    view: at(document.querySelector('.view:not([hidden])')), status: document.getElementById('status').offsetHeight, under: Math.round(edge.bottom - document.getElementById('tabs').getBoundingClientRect().bottom) };
});
/** Scrolls the panel to `top` px, or to its end. */
const scrollPanel = (page, top = Infinity) => page.evaluate(async (y) => {
  const panel = document.getElementById('panel');
  panel.scrollTop = y ?? panel.scrollHeight;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return Math.round(panel.scrollTop);
}, Number.isFinite(top) ? top : null);
const settle = (page) => page.evaluate(() => new Promise((done) => (skiApp.map.isMoving() ? skiApp.map.once('idle', () => done()) : done())));
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });

let failed;
try {
  // ---- a phone held upright
  const page = await open('iPhone 14');
  const start = await layout(page);
  print('Phone, upright', start);
  expect(start.map[2] === start.window[0] && start.map[3] >= 200, 'the map spans the screen and has height');
  expect(start.panel[2] === start.window[0] && start.view[1] >= 150, 'the panel is under the map, with room for its content');
  expect(!start.widerThanScreen, 'nothing is wider than the screen');
  await shot(page, 'phone-1-start');

  // ---- the panel under a finger: it scrolls as a whole, and of what is above the list only the tabs stay
  const finger = await page.context().newCDPSession(page);
  const swipe = async (x, from, to) => {
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] });
    for (let i = 1; i <= 10; i++) {
      await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + (to - from) * i / 10 }] });
      await page.waitForTimeout(30);
    }
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(1500);                       // it glides on for a moment
  };
  await swipe(start.panel[0] + start.panel[2] / 2, start.panel[1] + start.panel[3] - 50, start.panel[1] + start.panel[3] - 300);
  const read = { ...(await parts(page)), head: await page.evaluate(() => {
    const head = document.querySelector('#areas thead th').getBoundingClientRect(), tabs = document.getElementById('tabs').getBoundingClientRect();
    return [Math.round(head.top - tabs.bottom), Math.round(head.bottom - tabs.bottom)];
  }) };
  await shot(page, 'phone-1b-read');
  await scrollPanel(page);
  const end = await page.evaluate(() => {
    const made = document.getElementById('made-with').getBoundingClientRect(), panel = document.getElementById('panel').getBoundingClientRect();
    return { says: `${document.getElementById('made-with').textContent.trim()} ${document.querySelector('#made-with img').alt}`, height: Math.round(made.height),
      belowTheEnd: Math.round(made.bottom - panel.bottom), credits: getComputedStyle(document.getElementById('credits')).display };
  });
  await scrollPanel(page, 0);
  const back = await parts(page);
  print('The panel under a finger', { read, end, back });
  expect(read.scrolled >= 200 && read.search[1] <= 0 && read.modes[1] <= 0 && read.tabs[0] === 0,
    'a finger scrolls the whole panel: the search and the switch between modes go up with what is read, the tabs stay at its top');
  expect(read.under === start.room && read.under >= start.view[1] + 80, `which leaves what is read more room (${start.view[1]} px under the whole header, ${read.under} px under the tabs)`);
  expect(read.head[0] <= 0 && read.head[1] >= 30, 'the head of the list stays in sight under the tabs');
  expect(end.says === 'Made with DuckDB' && end.height > 0 && end.belowTheEnd <= 0 && end.credits === 'none', 'what the page is made with is the last line of the panel; the licences stay behind the map\'s ⓘ');
  expect(back.search[0] > 0 && back.modes[0] > back.search[1] && Math.abs(back.view[0] - (start.panel[3] - start.view[1])) <= 1, 'at the panel\'s top the search and the switch are back');

  // ---- tapping an area in the table opens it and moves the map there
  await page.locator('#areas tbody tr', { hasText: 'Zermatt' }).first().tap();
  await page.waitForTimeout(8000);
  await settle(page);
  const area = await page.evaluate(() => ({ name: document.getElementById('area-name').textContent, zoom: +skiApp.map.getZoom().toFixed(1),
    chart: document.querySelectorAll('#frost-chart svg').length }));
  print('Area tapped', { ...area, layout: await layout(page) });
  expect(area.name.includes('Zermatt') && area.zoom > 11 && area.chart === 1, 'tapping an area opens its card and flies there');
  await shot(page, 'phone-2-area');

  // ---- tapping a run on the map opens it on the Runs tab
  const target = await page.evaluate(async () => {
    const [r] = await skiApp.sql(`SELECT id, name, ST_X(ST_PointN(geometry, (ST_NPoints(geometry) / 2)::INT)) AS lon,
                                         ST_Y(ST_PointN(geometry, (ST_NPoints(geometry) / 2)::INT)) AS lat
                                  FROM runs WHERE downhill AND name = 'Furgg - Furi' ORDER BY length_m DESC LIMIT 1`);
    skiApp.map.jumpTo({ center: [r.lon, r.lat], zoom: 13.5, pitch: 0, bearing: 0 });
    return r;
  });
  await page.waitForTimeout(3000);
  const leftAt = await scrollPanel(page, 400);             // the area's card is being read, the search has gone up
  const at = await onScreen(page, target.lon, target.lat);
  await page.touchscreen.tap(at.x + 5, at.y + 5);          // a little beside the line: a finger is not exact
  await page.waitForTimeout(1500);
  const opened = await parts(page);
  await page.locator('#tab-areas').tap();
  const found = await parts(page);
  await page.locator('#tab-runs').tap();
  const run = await page.evaluate(() => ({ name: document.getElementById('run-name').textContent, shown: !document.getElementById('run').hidden,
    hint: document.getElementById('run-hint').textContent }));
  print('Run tapped on the map', { tapped: target.name, ...run, layout: await layout(page) });
  expect(run.shown && run.name === target.name && (await layout(page)).tab === 'runs', 'tapping a run opens it on the Runs tab');
  expect(run.hint.startsWith('Tap '), 'the page says "tap" on a touch screen');
  print('The panel when a card opens, and on the tab left', { leftAt, opened, found, again: await parts(page) });
  expect(leftAt === 400 && opened.view[0] === opened.tabs[1] + opened.status && opened.tabs[0] === 0 && opened.search[1] <= 0, 'the run\'s card is read from its top, right under the tabs, and what had gone up stays up');
  expect(Math.abs(found.scrolled - leftAt) <= 1 && (await parts(page)).view[0] === opened.view[0], 'a tab is found again where it was left');

  // ---- a finger moved over the chart reads it and moves the dot on the map
  await page.locator('#chart svg').scrollIntoViewIfNeeded();
  const chart = await page.locator('#chart svg').boundingBox();
  await page.mouse.move(chart.x + chart.width * 0.6, chart.y + chart.height / 2);
  await page.waitForTimeout(300);
  const dot = await page.evaluate(async () => (await skiApp.map.getSource('hover').getData()).features.length);
  print('Chart', { tip: await page.locator('#chart .tip').innerText(), dotsOnTheMap: dot });
  expect(dot === 1, 'the chart points along the run on the map');
  await shot(page, 'phone-3-run');
  const fit = { run: await page.evaluate(sizes) };         // how big what is pressed and read is: on the run's card, and further down on the other tabs

  // ---- the sun colouring: the day, the slider and the line under it fit the narrow panel
  await page.locator('#run-close').tap();
  await page.locator('#colourings button[data-colouring=sun]').tap();
  await page.waitForTimeout(5000);
  const sun = await page.evaluate(() => ({ controls: !document.getElementById('sun-controls').hidden, said: document.getElementById('sun-said').textContent,
    classes: document.querySelectorAll('#stats tbody tr').length, modes: document.querySelectorAll('#colourings button').length }));
  print('Sun colouring', { ...sun, layout: await layout(page) });
  expect(sun.controls && sun.said.includes('the sun stands') && sun.classes >= 1 && !(await layout(page)).widerThanScreen, 'the sun colouring and its controls fit the phone');
  await shot(page, 'phone-3b-sun');
  await page.locator('#colourings button[data-colouring=difficulty]').tap();
  await page.waitForTimeout(1000);

  // ---- a route picked with two taps on the map
  await page.locator('#tab-route').tap();
  const picking = await page.evaluate(() => ({ picking: skiApp.state.picking, button: document.getElementById('add-stop').textContent.trim(),
    fromHere: !document.getElementById('from-here').hidden }));
  const ends = await page.evaluate(async () => {
    const at = async (label) => (await skiApp.sql('SELECT lon, lat FROM node WHERE label = ?', [label]))[0];
    const a = await at('Matterhorn Express 1 (bottom station)'), b = await at('Furi - Trockener Steg (top station)');
    skiApp.map.fitBounds([[Math.min(a.lon, b.lon), Math.min(a.lat, b.lat)], [Math.max(a.lon, b.lon), Math.max(a.lat, b.lat)]], { padding: 50, duration: 0 });
    return [a, b];
  });
  await page.waitForTimeout(3000);
  for (const end of ends) {
    const p = await onScreen(page, end.lon, end.lat);
    await page.touchscreen.tap(p.x, p.y);
    await page.waitForTimeout(2500);
  }
  await page.waitForTimeout(2500);
  const route = await page.evaluate(() => ({ stops: skiApp.state.stops.map((s) => s.label), picking: skiApp.state.picking,
    result: document.getElementById('route-result').textContent, steps: document.querySelectorAll('#route-steps li').length,
    pins: document.querySelectorAll('.pin').length, gpx: !document.getElementById('route-gpx').hidden }));
  print('Route by two taps', { before: picking, ...route, layout: await layout(page) });
  expect(picking.picking && picking.button.includes('Tap the map') && picking.fromHere, 'the Route tab asks for a tap on the map, or offers to start from where the phone is');
  expect(route.result.includes(', about ') && route.gpx && !(await layout(page)).widerThanScreen, 'the route says how long it takes and offers its GPX file');
  expect(route.stops.length === 2 && route.steps >= 1 && route.pins === 2 && !route.picking, 'two taps make a route');
  await shot(page, 'phone-4-route');

  // ---- fingers and eyes: what is pressed is 40 px or more each way, and no word is under 13 px
  fit.route = await page.evaluate(sizes);
  await page.locator('#tab-runs').tap();
  fit.runs = await page.evaluate(sizes);
  await page.locator('#tab-areas').tap();
  fit.area = await page.evaluate(sizes);
  await page.locator('#tab-route').tap();
  print('Sizes on the phone', fit);
  for (const [tab, seen] of Object.entries(fit)) {
    expect(seen.pressed >= 10 && !seen.small.length, `${tab}: everything pressed in the panel answers to 40 px or more each way (${seen.pressed} things)`);
    expect(!seen.tiny.length, `${tab}: no word in the panel is smaller than 13 px`);
  }

  // ---- the two stops the other way round: a finger drags the first below the second
  await page.locator('#stops').scrollIntoViewIfNeeded();
  const grips = await page.locator('#stops .grip').evaluateAll((all) => all.map((grip) => { const box = grip.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height }; }));
  const scrolled = () => page.evaluate(() => document.getElementById('panel').scrollTop + document.querySelector('.view:not([hidden])').scrollTop + document.scrollingElement.scrollTop);
  const scrolledBefore = await scrolled();
  const touch = (type, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: grips[0].x, y }] });
  await touch('touchStart', grips[0].y);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', grips[0].y + (grips[1].y + 6 - grips[0].y) * i / 8);
    await page.waitForTimeout(30);
  }
  await touch('touchEnd');
  await page.waitForTimeout(3000);
  const turned = await page.evaluate(() => ({ stops: skiApp.state.stops.map((s) => s.label), result: document.getElementById('route-result').textContent }));
  print('Stops the other way round, by a finger', { grips, ...turned, panelScrolledBy: (await scrolled()) - scrolledBefore });
  expect(grips.length === 2 && grips.every((grip) => grip.width >= 40 && grip.height >= 40), 'each stop has a grip big enough for a finger');
  expect(turned.stops.join('|') === [...route.stops].reverse().join('|') && turned.result !== route.result && (await scrolled()) === scrolledBefore,
    'a finger on the grip drags the stop to another place in the order, and the panel does not scroll meanwhile');

  // ---- the bar between the map and the panel
  const bar = await page.locator('#handle').boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2, bar.y - 150, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const dragged = await layout(page);
  print('Bar dragged up by 150 px', dragged);
  expect(dragged.map[3] <= start.map[3] - 140 && dragged.room >= start.room + 140, 'dragging the bar gives the panel more room');
  expect((await page.evaluate(() => skiApp.map.getCanvas().clientHeight)) === dragged.map[3], 'the map follows its new size');
  await shot(page, 'phone-5-more-panel');

  // ---- "Offline" on the map, beside "Layers": what keeping the area takes is asked without hiding the area
  await page.evaluate(() => document.getElementById('app').style.removeProperty('--map-height'));
  await page.waitForSelector('#offline-toggle', { state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(500);
  const theCard = () => page.evaluate(() => {
    const seen = (el) => el.getClientRects().length > 0;
    const card = document.getElementById('layers').getBoundingClientRect(), map = document.getElementById('map').getBoundingClientRect();
    return { state: document.getElementById('keep').dataset.state, says: document.querySelector('#keep .note').textContent,
             layers: seen(document.getElementById('layers-list')), offline: seen(document.getElementById('keep')),
             card: [card.width, card.height].map(Math.round), map: [map.width, map.height].map(Math.round),
             clearOfTheMiddle: card.left >= map.left && card.right <= map.right && card.bottom < map.top + map.height / 2,
             smallestButton: Math.min(...[...document.querySelectorAll('#layers-heads button, #keep button')].filter(seen)
               .flatMap((button) => { const box = button.getBoundingClientRect(); return [box.width, box.height]; }).map(Math.round)) };
  });
  await page.locator('#offline-toggle').tap();
  const offlineOpen = await theCard();
  await page.locator('#keep-area').tap();
  await page.waitForSelector('#keep-yes', { state: 'visible', timeout: 30_000 });
  const question = await theCard();
  await shot(page, 'phone-5a-keeping-asks');
  await page.locator('#keep .choice button', { hasText: 'Not now' }).tap();
  await page.locator('#layers-toggle').tap();
  const layersInstead = await theCard();
  await page.locator('#layers-toggle').tap();
  print('"Offline" on the phone', { offlineOpen, question, layersInstead });
  expect(offlineOpen.offline && !offlineOpen.layers && layersInstead.layers && !layersInstead.offline, '"Layers" and "Offline" are two headings of one card: opening one closes the other');
  expect(question.state === 'asked' && /^About \d+ MB for what is in view/.test(question.says) && question.clearOfTheMiddle && question.card[1] <= 130,
    'what keeping the area takes is asked in a line or two at the top of the map, and the area stays in sight');
  expect(offlineOpen.smallestButton >= 40 && question.smallestButton >= 40, 'the headings and what is under "Offline" are big enough for a finger');

  // ---- the avalanche layer; a tap on a region says what it is
  await page.evaluate(() => { document.getElementById('app').style.removeProperty('--map-height'); skiApp.clearRoute(); });
  await page.locator('#layers-toggle').tap();
  // the basemaps are offered here too, and fit the map
  const bases = await page.evaluate(() => {
    const card = document.getElementById('layers').getBoundingClientRect(), map = document.getElementById('map').getBoundingClientRect();
    return { offered: [...document.querySelectorAll('#base button')].map((button) => button.textContent).join(),
             heights: [...document.querySelectorAll('#base button')].map((button) => Math.round(button.getBoundingClientRect().height)),
             inside: card.left >= map.left && card.right <= map.right && card.bottom <= map.bottom, width: Math.round(card.width) };
  });
  await page.locator('#base button', { hasText: 'Satellite' }).tap();
  await page.waitForTimeout(1500);
  await shot(page, 'phone-5b-satellite');
  const onPhoto = await page.evaluate(() => ({ chosen: document.querySelector('#base [aria-checked=true]').textContent, shown: skiApp.map.getLayoutProperty('base-satellite', 'visibility') }));
  await page.locator('#base button', { hasText: 'Map' }).tap();
  print('Basemaps on the phone', { ...bases, ...onPhoto });
  expect(bases.offered === 'Map,Satellite,Topo' && bases.inside && Math.min(...bases.heights) >= 34, 'the basemaps are offered behind "Layers", big enough for a finger, within the map');
  expect(onPhoto.chosen === 'Satellite' && onPhoto.shown === 'visible', 'a tap puts the aerial photos under the runs');
  await page.locator('#layer-snow').tap();
  await page.locator('#layer-danger').tap();
  await page.locator('#layers-toggle').tap();
  const region = await page.evaluate(async () => {
    const [r] = await skiApp.sql(`
      SELECT a.region, a.level, ST_X(ST_PointOnSurface(a.geometry)) AS lon, ST_Y(ST_PointOnSurface(a.geometry)) AS lat
      FROM avalanche a
      ORDER BY (SELECT min(ST_Distance(ST_PointOnSurface(a.geometry), r.geometry)) FROM runs r WHERE r.downhill) DESC LIMIT 1`);
    skiApp.map.jumpTo({ center: [r.lon, r.lat], zoom: 8.5, pitch: 0, bearing: 0 });
    return r;
  });
  await page.waitForTimeout(3500);
  const centre = await onScreen(page, region.lon, region.lat);
  await page.touchscreen.tap(centre.x, centre.y);
  await page.waitForTimeout(600);
  const tip = await page.evaluate(() => ({ shown: !document.getElementById('tip').hidden, text: document.getElementById('tip').innerText.replace(/\s+/g, ' ') }));
  print('Avalanche region tapped', { region: region.region, ...tip, key: await page.locator('#danger-key').isVisible(), layout: await layout(page) });
  expect(tip.shown && tip.text.includes(region.region), 'a tap on an avalanche region says its danger level');
  expect(await page.locator('#danger-key').isVisible(), 'the avalanche key is on the map');
  await shot(page, 'phone-6-avalanche');

  // ---- an Android phone, a phone on its side, a tablet held upright
  for (const [device, name, check] of [
    ['Pixel 7', 'phone-7-android', (l) => l.map[2] === l.window[0] && l.map[1] === 0 && l.panel[1] > l.map[3]],
    ['iPhone 14 landscape', 'phone-8-on-its-side', (l) => l.panel[0] === 0 && l.map[0] >= l.panel[2] && l.map[2] >= 300 && l.view[1] >= 150],
    ['iPad Mini', 'phone-9-tablet', (l) => l.map[2] === l.window[0] && l.panel[1] > l.map[3]],
  ]) {
    const other = await open(device);
    const seen = { ...(await layout(other)), ...(await other.evaluate(sizes)) };
    print(device, seen);
    expect(check(seen) && !seen.widerThanScreen, `${device}: map and panel both have their place`);
    expect(!seen.small.length && !seen.tiny.length, `${device}: what is pressed is big enough for a finger, what is read for the eye`);
    await shot(other, name);
    await other.context().close();
  }

  // ---- the narrowest phone there is (320 px), and a phone on its side, whose panel is about as narrow: nothing in
  // the panel is wider than it, and neither the panel nor the page moves sideways. An area's card, with its
  // forecast, is the widest thing there is.
  for (const [device, name] of [['iPhone SE', 'phone-10-narrowest'], ['iPhone 14 landscape', 'phone-11-on-its-side-area']]) {
    const narrow = await open(device);
    const seen = { panel: (await layout(narrow)).panel[2], list: await narrow.evaluate(sideways) };
    await narrow.locator('#areas tbody tr', { hasText: 'Zermatt' }).first().tap();
    await narrow.waitForFunction(() => document.querySelectorAll('#forecast tbody tr').length === 5, null, { timeout: 60_000 });
    await narrow.waitForTimeout(1500);
    seen.card = await narrow.evaluate(sideways);
    seen.day = await narrow.evaluate(() => { const cell = document.querySelector('#forecast tbody td');
      return { says: cell.textContent, skyUnder: cell.querySelector('.sky').getBoundingClientRect().top >= cell.querySelector('.day').getBoundingClientRect().bottom - 1 }; });
    await narrow.evaluate(() => document.getElementById('forecast').scrollIntoView({ block: 'center' }));
    await shot(narrow, name);
    await narrow.locator('#tab-runs').tap();
    seen.runs = await narrow.evaluate(sideways);
    print(`${device}: sideways`, seen);
    expect(seen.panel <= 340 && !seen.list.length && !seen.card.length && !seen.runs.length,
      `${device}: nothing is wider than the panel and nothing moves sideways: the areas, an area's card with its forecast, the runs`);
    expect(seen.day.skyUnder, `${device}: the sky of a day is written under the day, and the numbers keep their columns`);
    await narrow.context().close();
  }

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
  server?.close();
}
console.log(failed ? '\nPhone walk-through FAILED' : '\nPhone walk-through passed');
process.exit(failed ? 1 : 0);
