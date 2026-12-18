// Opens the three modes of signposted routes in headless Chrome, cycling, mountain bike
// and hiking, and walks through what they offer: the list of routes and its filter, a route's
// card with its stages, its heights and its GPX file, the way back, the colourings of the
// network, what the pointer finds on the map, the search, a ride or hike planned from A to B, the
// SQL console's examples, addresses that bring a card or a ride back, the forecast for a
// route, getting there and back by public transport, the switch between modes, a second
// visit, and a phone. In the hiking mode also
// the wider network of every trail: read by region as the map comes close, and hiked over.
// Prints what it saw, with how long the graph queries took, and saves screenshots.
//   node tests/walk/routes.mjs [screenshot folder] [mode ...]     all three modes, unless some are named
// The forecast is asked for once per mode; every other page is kept from Open-Meteo. The
// timetable service is never asked: the pages that show connections are answered here.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { standIn } from './forecast.mjs';

const shots = process.argv[2] ?? 'out';
const only = process.argv.slice(3);
await mkdir(shots, { recursive: true });

// What is particular to each mode. `route` is a national route with several stages, signposted both ways;
// `chips` the classes of route it can show; `timed`: the file says how long a stage takes;
// `colouring`: how the network is coloured to begin with; `examples`: how many the SQL console offers;
// `wider`: trips are planned over a wider network than the routes' own, read by region, of
// which `wider.one` is one way, `wider.over` what the plan says it runs over, `wider.at` a
// place with trails that no numbered route runs over; `tiers`: what a visitor may accept
// on a trip, from least to most, and `usual` the one a trip begins with; `loops`: round
// trips are found from a start, of the lengths `hours`, `usual` to begin with.
const MODES = {
  cycling: { title: 'Swiss cycling routes', label: 'Cycling', other: 'Mountain bike', otherId: 'mtb', route: 1, technique: false,
    chips: 'All,National,Regional,Local', trip: 'ride', moving: 'riding', timed: false, colouring: 'class', examples: 7, wider: null, tiers: null, loops: null,
    ride: { from: 'Andermatt', to: 'Brig', via: 'Sierre', km: [80, 95] } },
  mtb: { title: 'Swiss mountain bike routes', label: 'Mountain bike', other: 'Cycling', otherId: 'cycling', route: 1, technique: true,
    chips: 'All,National,Regional,Local', trip: 'ride', moving: 'riding', timed: false, colouring: 'class', examples: 7, wider: null, tiers: null, loops: null,
    ride: { from: 'Davos', to: 'Arosa', via: 'Lenzerheide', km: [15, 40] } },
  hiking: { title: 'Swiss hiking routes', label: 'Hiking', other: 'Cycling', otherId: 'cycling', route: 1, technique: true,
    chips: 'All,National,Regional,Local,Barrier-free', trip: 'hike', moving: 'walking', timed: true, colouring: 'trail', examples: 8,
    wider: { one: 'signposted trail', over: /over every signposted hiking trail/, at: [8.04, 46.62] },
    tiers: { choices: ['hiking trails only', 'hiking and mountain trails', 'alpine trails too'], usual: 'hiking and mountain trails' },
    loops: { hours: [1, 2, 3, 4, 5, 6, 8], usual: 3 },
    ride: { from: 'Grindelwald', to: 'Lauterbrunnen', via: 'Griesalp', km: [15, 20] } },
};
/** Hours as the page spells them: "4 h 15". */
const spell = (hours) => { const m = Math.round(hours * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

const server = await serve('web', 0);
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = [];
const failures = [];
let mode = '';
const expect = (condition, what) => { if (!condition) failures.push(`${mode}: ${what}`); };
const print = (title, value) => console.log(`\n## ${mode}: ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

const VIEWPORT = { width: 1500, height: 950 };
// The swisstopo basemap itself warns of a missing number in places; that is not the page's.
const watch = (page) => {
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${mode}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${mode}: ${e}`));
  page.on('crash', () => problems.push(`${mode}: the page crashed`));
};
const started = async (page) => {
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 120_000 });
  const state = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!state.ready) throw new Error(`${mode}: the page did not start: ${state.error}`);
  await page.waitForFunction(() => skiApp.settled, null, { timeout: 180_000 });
};
/**
 * A page of its own, kept from Open-Meteo unless `forecast` is set, and from the timetable service, which is
 * answered for where it is checked; with `context`, one that shares that context's storage.
 */
async function open(address, { context = null, forecast = false } = {}) {
  const page = context ? await context.newPage() : await browser.newPage({ viewport: VIEWPORT, serviceWorkers: 'block' });
  if (!context) await standIn(page.context());
  if (!forecast) await page.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
  await page.route(/transport\.opendata\.ch/, (route) => route.abort('aborted'));
  watch(page);
  await page.goto(address);
  await started(page);
  return page;
}
const shot = (page, name) => page.screenshot({ path: join(shots, `${mode}-${name}.png`) });
const rows = (page, selector) => page.locator(selector).allInnerTexts().then((list) => list.map((t) => t.replace(/\s+/g, ' ').trim()));
const content = (page, selector) => page.evaluate((sel) => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(), selector);
const hidden = (page, id) => page.evaluate((i) => document.getElementById(i).hidden, id);
const address = (page) => page.evaluate(() => location.hash.slice(1).replace(/map=[^&]*&?/, ''));
// What a page hands back from page.evaluate() is copied across: never the map itself (what jumpTo returns, or an
// event of the map's), which with every trail in it cannot be copied. Hence the braces, and done() with nothing.
const settle = (page) => page.evaluate(() => new Promise((done) => (skiApp.map.isMoving() || !skiApp.map.loaded() ? skiApp.map.once('idle', () => done()) : done())));
const drawn = (page, source) => page.evaluate(async (id) => (await skiApp.map.getSource(id).getData()).features.length, source);
const one = (page, query) => page.evaluate(async (q) => (await skiApp.sql(q))[0], query);
/** How the stages of the open route show on the map and along the chart: their badges, their bands by tone, the chart's dividers. */
const stagesShown = (page) => page.evaluate(async () => ({
  badges: [...document.querySelectorAll('#map .badge')].map((badge) => badge.textContent).join(' '),
  current: document.querySelector('#map .badge[aria-current=true]')?.textContent ?? null,
  tones: (await skiApp.map.getSource('stages').getData()).features.reduce((count, f) => { count[f.properties.tone]++; return count; }, [0, 0]),
  dividers: document.querySelectorAll('#card-chart .spans line').length,
  labels: [...document.querySelectorAll('#card-chart .spans text')].map((text) => text.textContent).join(' '),
}));
/** Where a place on the map is on the screen. */
const onScreen = (page, [lon, lat]) => page.evaluate(([x, y]) => {
  const p = skiApp.map.project([x, y]), r = document.getElementById('map').getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, [lon, lat]);
/** What a GPX text holds. */
const gpxOf = (text) => ({ tracks: (text.match(/<trk>/g) ?? []).length, waypoints: (text.match(/<wpt /g) ?? []).length,
  points: (text.match(/<trkpt /g) ?? []).length, heights: (text.match(/<ele>/g) ?? []).length });

let failed;
try {
  for (const [id, about] of Object.entries(MODES).filter(([name]) => !only.length || only.includes(name))) {
    mode = id;
    const page = await open(`${url}#mode=${id}`);

    // ---- start
    const start = await page.evaluate(async () => ({
      title: document.title, heading: document.getElementById('title').textContent,
      offered: [...document.querySelectorAll('#mode-switch button')].map((b) => b.textContent), chosen: document.querySelector('#mode-switch [aria-checked=true]')?.textContent,
      tabs: [...document.querySelectorAll('#tabs button')].map((b) => b.textContent),
      tables: await skiApp.sql(`SELECT table_name, estimated_size AS rows FROM duckdb_tables() WHERE table_name IN
        ('route', 'stage', 'stage_edge', 'edge', 'piece', 'profile', 'junction', 'place', 'stop', 'unit', 'stop_component') ORDER BY 1`),
      files: Object.entries(skiApp.arrived).map(([name, f]) => `${name} ${(f.bytes / 1e6).toFixed(2)} MB`).sort(),
      facts: document.getElementById('engine').textContent.split(' · ').filter((f) => /graph|network|MB of data/.test(f)),
      status: document.getElementById('status').textContent, credits: document.getElementById('credits').textContent.replace(/\s+/g, ' '),
      searchFor: document.getElementById('search').placeholder, colouring: skiApp.state.colouring, graph: skiApp.state.graph,
      keys: document.getElementById('map-keys').hidden ? null : [...document.querySelectorAll('#map-keys > span')].map((key) => key.textContent).join(),
      regions: Object.keys(skiApp.arrived).filter((name) => name.startsWith('cell-')).length, statsOf: document.getElementById('stats-of')?.textContent ?? null,
      chips: [...document.querySelectorAll('#shows button')].map((b) => b.textContent).join(),
    }));
    print('Start', start);
    expect(start.title === about.title && start.heading === about.title, 'the page carries the mode\'s title');
    expect(start.offered.join() === 'Ski,Cycling,Mountain bike,Hiking' && start.chosen === about.label, 'the switch offers the four modes, on the one that is open');
    expect(start.chips === about.chips, 'the list can be narrowed to each class of route the mode has');
    expect(start.tabs.join() === 'Routes,Network,Plan', 'three tabs');
    if (about.wider) {
      // the graph of a wider network is of the whole country: made when someone turns to planning
      expect(start.tables.length === 8 && start.tables.every((t) => t.rows > 0) && !start.graph, 'every table is there; the graph waits for whoever plans');
      expect(start.files.length === 10 && ['cells ', 'links '].every((name) => start.files.some((file) => file.startsWith(name))) && start.status === '',
        'eight data files, and of the wider network the list of regions and what a way is found over; no status line left');
      expect(start.regions === 0 && await drawn(page, 'trails') === 0 && /^The numbered routes in view\. Zoom in for every signposted trail\.$/.test(start.statsOf),
        'from far out the map has the numbered routes alone, no region is read, and the table says what it adds up');
    } else {
      expect(start.tables.length === 11 && start.tables.every((t) => t.rows > 0) && start.graph, 'every table is there, the graph\'s too');
      expect(start.files.length === 8 && start.status === '', 'eight data files, and no status line left');
    }
    expect(start.colouring === about.colouring && (about.colouring === 'class' ? start.keys === null : /^Hiking trail,Mountain trail,Alpine trail,/.test(start.keys)),
      'the network is coloured the mode\'s own way; where that is not by route, the list of routes says what the colours stand for');
    expect(/SchweizMobil/.test(start.credits) && /ASTRA/.test(start.credits), 'the source is named');

    // ---- the list of routes: sorted, filtered, pointed at
    const counts = await one(page, "SELECT count(*) AS routes, count(*) FILTER (class = 'national') AS national, (SELECT count(*) FROM edge) AS edges, (SELECT count(*) FROM edge WHERE list_contains(classes, 1)) AS national_edges FROM route");
    const list = { rows: await page.locator('#routes tbody tr').count(), heads: await rows(page, '#routes thead th'), first: (await rows(page, '#routes tbody tr'))[0],
      count: await content(page, '#routes-count'), net: await drawn(page, 'net') };
    await page.locator('#routes th[data-sort=km]').click();
    await page.waitForTimeout(300);
    const longest = await one(page, 'SELECT id, name FROM route ORDER BY km DESC, id LIMIT 1');
    list.byKm = (await rows(page, '#routes tbody tr'))[0];
    await page.locator('#shows button', { hasText: 'National' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('#routes tbody tr').length === n, counts.national);
    await settle(page);
    list.national = { rows: await page.locator('#routes tbody tr').count(), net: await drawn(page, 'net'), address: await address(page),
      stats: await rows(page, '#stats tbody tr') };
    await page.locator('#routes tbody tr').first().hover();
    await page.waitForTimeout(400);
    list.pointedAt = await page.evaluate(async () => (await skiApp.map.getSource('hover').getData()).features.length);
    await shot(page, '1-national-routes');
    // the last class of route that the mode has: the barrier-free routes, where there are any
    const lastChip = about.chips.split(',').at(-1);
    await page.locator('#shows button', { hasText: lastChip }).click();
    await page.waitForFunction((label) => document.getElementById('routes-count').textContent.endsWith(`, ${label} only.`), lastChip.toLowerCase());
    const lastClass = await page.evaluate(async () => ({
      key: skiApp.state.show, rows: document.querySelectorAll('#routes tbody tr').length, count: document.getElementById('routes-count').textContent,
      inData: (await skiApp.sql('SELECT count(*) AS n FROM route WHERE class = ?', [skiApp.state.show]))[0].n,
      first: (await skiApp.sql('SELECT id FROM route WHERE class = ? ORDER BY id LIMIT 1', [skiApp.state.show]))[0].id }));
    await page.evaluate((id) => skiApp.showRoute(id, { fit: false }), lastClass.first);
    lastClass.card = await content(page, '#card-name');
    await page.evaluate(() => skiApp.closeRoute());
    list.lastClass = lastClass;
    await page.locator('#shows button', { hasText: 'All' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('#routes tbody tr').length === n, counts.routes);
    await page.locator('#routes th[data-sort=id]').click();
    print('The list of routes', { counts, ...list });
    expect(list.rows === counts.routes && list.rows > 100 && list.net === counts.edges, 'every route is listed and every stretch drawn');
    expect(list.heads.join() === (about.technique ? 'Nr,Route,km,Climb,Fitness,Skill' : 'Nr,Route,km,Climb,Fitness'), 'the columns, with the skill grade where routes have one');
    expect(list.byKm.includes(longest.name), 'a click on a column sorts by it');
    expect(list.national.rows === counts.national && list.national.net === counts.national_edges && list.national.address === `mode=${id}&show=national`,
      'the filter shows the national routes alone, in the list, on the map and in the address');
    expect(about.colouring === 'class' ? list.national.stats.length === 1 && /^National/.test(list.national.stats[0])
      : list.national.stats.length >= 2 && list.national.stats.every((row) => /^(Hiking|Mountain|Alpine) trail|^Not a signposted trail/.test(row)), 'and the table of what is in view follows');
    expect(list.pointedAt > 0, 'pointing at a route in the list shows it on the map');
    expect(lastClass.rows === lastClass.inData && lastClass.rows > 0 && lastClass.count.endsWith(`, ${lastChip.toLowerCase()} only.`)
      && lastClass.card.endsWith(`${lastChip.toLowerCase()} route`), `the last class, ${lastChip}, has its routes and its name on a card`);

    // ---- a route's card
    const facts = await one(page, `SELECT name, km, ascent_m, descent_m, one_way, from_place, to_place,
      (SELECT count(*) FROM stage s WHERE s.route_id = r.id AND s.variant <> 'back') AS stages FROM route r WHERE id = ${about.route}`);
    await page.locator('#routes tbody tr', { hasText: facts.name }).first().click();
    await page.waitForFunction(() => document.querySelector('#card-chart svg') && !document.getElementById('card-gpx').hidden);
    await settle(page);
    const card = {
      name: await content(page, '#card-name'), way: await content(page, '#card-way'), facts: await rows(page, '#card-facts dd'),
      stages: await rows(page, '#card-stages tbody tr'), stageHeads: (await rows(page, '#card-stages thead th')).join(),
      chart: await page.locator('#card-chart svg').getAttribute('aria-label'),
      keys: await rows(page, '#card-keys > span'), listHidden: await hidden(page, 'route-list'), address: await address(page),
      faded: await page.evaluate(() => JSON.stringify(skiApp.map.getPaintProperty('net', 'line-opacity'))),
      gpx: gpxOf(await page.evaluate(() => skiApp.cardGpx())), weather: await content(page, '#outlook-note'),
      apart: await stagesShown(page),
    };
    await shot(page, '2-route-card');
    print('A route\'s card', card);
    expect(card.name.includes(facts.name) && card.way === `${facts.from_place} to ${facts.to_place}` && card.listHidden, 'the card names the route and where it runs, in place of the list');
    expect(card.facts[0].startsWith(`${facts.km.toLocaleString('en-GB')} km in ${facts.stages} stages`) && card.stages.length === facts.stages, 'its length and its stages are the data\'s');
    expect(new RegExp(`, about [\\d,]+ h \\d\\d of ${about.moving}$`).test(card.facts[0]), `and it says how long it takes (${card.facts[0]})`);
    expect(card.stageHeads === ['Stage', 'km', 'Up', 'Down', ...(about.timed ? ['Time'] : []), 'Fitness', ...(about.technique ? ['Skill'] : [])].join(),
      'the stages have a time where the file gives one, and a skill grade where routes have one');
    expect(/^Elevation along the route, from [\d,]+ m to [\d,]+ m over [\d,.]+ km/.test(card.chart), 'the heights along the whole route are charted');
    const charted = Number(/over ([\d,.]+) km/.exec(card.chart)[1].replace(/,/g, ''));
    expect(Math.abs(charted - facts.km) <= Math.max(3, facts.km * 0.03), `the chart is as long as the route (${charted} km against ${facts.km} km)`);
    expect(card.keys.length >= 2 && card.keys.every((key) => / km$/.test(key)), 'the bar of surfaces has its key, with kilometres');
    expect(card.faded.includes(`" ${about.route} "`) && card.address === `mode=${id}&route=${about.route}`, 'the rest of the network fades, and the address names the route');
    expect(card.gpx.tracks === facts.stages && card.gpx.waypoints === facts.stages + 1 && card.gpx.points > 500 && card.gpx.heights >= card.gpx.points,
      'its GPX file has a track per stage, a waypoint where each begins and ends, and a height at every point');
    expect(/^No forecast/.test(card.weather), 'without the forecast service the card says so and stands');
    const numbers = card.stages.map((row) => row.split(' ')[0]);
    expect(card.apart.badges === numbers.join(' ') && card.apart.current === null, `each stage has a badge with its number on the map (${card.apart.badges})`);
    expect(card.apart.tones[0] > 0 && card.apart.tones[1] > 0, `and a band under it, darker under every other stage (${card.apart.tones.join(' and ')} stretches)`);
    expect(card.apart.dividers === facts.stages - 1 && card.apart.labels.split(' ').every((label) => numbers.includes(label)) && card.apart.labels.startsWith(numbers[0]),
      `the chart is parted where the stages are, with their numbers (${card.apart.labels})`);

    // ---- a stage, and the way back
    await page.locator('#card-stages tbody tr').nth(1).click();
    await page.waitForFunction(() => !document.getElementById('card-shown').hidden);
    await settle(page);
    const stage = { shown: await content(page, '#card-shown'), chart: await page.locator('#card-chart svg').getAttribute('aria-label'),
      band: await drawn(page, 'chosen'), button: await content(page, '#card-gpx'), address: await address(page),
      gpx: gpxOf(await page.evaluate(() => skiApp.cardGpx())), selected: await rows(page, '#card-stages tr[aria-selected=true]'),
      apart: await stagesShown(page) };
    await shot(page, '3-stage');
    await page.locator('#card-ways button[data-way=back]').click();
    await page.waitForFunction((from) => document.getElementById('card-way').textContent.startsWith(from), facts.to_place);
    await page.waitForTimeout(500);
    const back = { way: await content(page, '#card-way'), facts: await rows(page, '#card-facts dd'), first: (await rows(page, '#card-stages tbody tr'))[0],
      shown: await content(page, '#card-shown'), chart: await page.locator('#card-chart svg').getAttribute('aria-label'), address: await address(page) };
    await page.locator('#card-stages tr[aria-selected=true]').click();
    await page.waitForFunction(() => document.getElementById('card-shown').hidden);
    const whole = { band: await drawn(page, 'chosen'), address: await address(page) };
    // a stage's badge on the map picks it, and lets it go again
    await page.evaluate(() => skiApp.setWay(false));
    await settle(page);
    const badge = await page.evaluate(() => {
      const map = document.getElementById('map').getBoundingClientRect();
      const inside = (b) => { const r = b.getBoundingClientRect(); return r.left > map.left + 80 && r.right < map.right - 80 && r.top > map.top + 60 && r.bottom < map.bottom - 60; };
      const found = [...document.querySelectorAll('#map .badge')].find(inside);
      found?.setAttribute('data-test', 'pick');
      return found ? { nr: Number(found.textContent), title: found.title } : null;
    });
    const byBadge = { badge };
    if (badge) {
      await page.locator('#map .badge[data-test=pick]').click();
      await page.waitForFunction(() => !document.getElementById('card-shown').hidden);
      byBadge.picked = await page.evaluate(() => skiApp.state.stage);
      byBadge.shown = await content(page, '#card-shown');
      byBadge.apart = await stagesShown(page);
      await settle(page);
      await page.locator(`#map .badge[aria-current=true]`).click();
      await page.waitForFunction(() => document.getElementById('card-shown').hidden);
      byBadge.again = await page.evaluate(() => skiApp.state.stage);
      byBadge.bands = (await stagesShown(page)).tones;
    }
    await page.locator('#card-close').click();
    const closed = { listHidden: await hidden(page, 'route-list'), cardHidden: await hidden(page, 'card'), address: await address(page),
      faded: await page.evaluate(() => skiApp.map.getPaintProperty('net', 'line-opacity')), apart: await stagesShown(page) };
    print('A stage, and the way back', { stage, back, whole, byBadge, closed });
    expect(stage.apart.current === '2' && stage.apart.tones.join() === '0,0' && stage.apart.badges === card.apart.badges && stage.apart.dividers === 0,
      'with a stage picked, only that one has a band; the badges stay, and its own is marked');
    expect(badge && byBadge.picked === badge.nr && byBadge.shown.startsWith(`Stage ${badge.nr}, `) && byBadge.apart.current === String(badge.nr) && badge.title.startsWith(`Stage ${badge.nr}: `),
      `a click on a stage's badge on the map picks that stage (${badge?.title})`);
    expect(badge && byBadge.again === null && byBadge.bands[0] > 0 && byBadge.bands[1] > 0, 'and a click on it again shows the whole route, with its bands');
    expect(closed.apart.badges === '' && closed.apart.tones.join() === '0,0', 'a closed card leaves no badge and no band on the map');
    expect(/^Stage 2, .+ to .+: \d+ km, [\d,]+ m up, [\d,]+ m down(, about .+)?\.$/.test(stage.shown) && /^Elevation along the stage/.test(stage.chart) && stage.selected.length === 1,
      'a click on a stage shows that stage: its numbers, its heights');
    if (about.timed) {
      const hours = await one(page, `SELECT hours_out, hours_back FROM stage WHERE route_id = ${about.route} AND nr = 2 AND variant <> 'back'`);
      expect(stage.shown.endsWith(`, about ${spell(hours.hours_out)}.`) && stage.selected[0].includes(spell(hours.hours_out)) && back.shown.endsWith(`, about ${spell(hours.hours_back)}.`),
        `a stage takes what the file says, each way (${spell(hours.hours_out)} out, ${spell(hours.hours_back)} back)`);
    } else {
      expect(!/about/.test(stage.shown), 'a stage without a time in the file says none');
    }
    expect(stage.band > 0 && stage.button === 'Download GPX of stage 2' && stage.gpx.tracks === 1 && stage.gpx.waypoints === 2 && stage.address === `mode=${id}&route=${about.route}&stage=2`,
      'with a band on the map, a GPX file of its own, and its number in the address');
    const ends = (label) => /from ([\d,]+) m to ([\d,]+) m/.exec(label).slice(1, 3);
    expect(back.way === `${facts.to_place} to ${facts.from_place}` && back.first.startsWith(`${facts.stages} `) && back.address === `mode=${id}&route=${about.route}&stage=2&way=back`,
      'the way back runs the other way, last stage first');
    expect(back.facts[1].startsWith(`${facts.descent_m.toLocaleString('en-GB')} m up, ${facts.ascent_m.toLocaleString('en-GB')} m down`), 'what was down is up');
    expect(ends(back.chart).join(' ') === ends(stage.chart).reverse().join(' '), 'and the stage\'s heights are ridden from its other end');
    expect(whole.band === 0 && closed.cardHidden && !closed.listHidden && closed.address === `mode=${id}` && closed.faded === 1, 'the card closes on the list, and the network is itself again');

    // ---- a route that runs one way, and a round trip
    const special = await page.evaluate(async () => {
      const [loop] = await skiApp.sql(`SELECT r.id, r.name, r.one_way FROM route r JOIN stage s ON s.route_id = r.id
        WHERE r.stages = 1 AND s.start IS NULL ORDER BY r.one_way DESC, r.id LIMIT 1`);
      await skiApp.showRoute(loop.id);
      const seen = { ...loop, way: document.getElementById('card-way').textContent, toggle: !document.getElementById('card-ways').hidden,
        stagesShown: !document.getElementById('card-stages-box').hidden, loopNote: !document.getElementById('card-loop').hidden,
        chart: document.querySelector('#card-chart svg')?.getAttribute('aria-label'), signposted: [...document.querySelectorAll('#card-facts dd')].at(-1).textContent,
        badges: document.querySelectorAll('#map .badge').length, dividers: document.querySelectorAll('#card-chart .spans line').length };
      skiApp.closeRoute();
      return seen;
    });
    print('A round trip', special);
    expect(/^Round trip from /.test(special.way) && !special.stagesShown && special.loopNote, 'a round trip of one stage says so, without a table of stages');
    expect(special.badges === 0 && special.dividers === 0, 'and a route of one stage has no badges and no parted chart');
    expect(special.toggle === !special.one_way && special.signposted === (special.one_way ? 'in this direction only' : 'both ways'), 'a route signposted one way has no way back');
    const loopEnds = /from ([\d,]+) m to ([\d,]+) m/.exec(special.chart);
    expect(loopEnds && Math.abs(Number(loopEnds[1].replace(/,/g, '')) - Number(loopEnds[2].replace(/,/g, ''))) <= 15, 'and its heights end where they began');

    // ---- the colourings of the network
    await page.locator('#tab-network').click();
    const colourings = {};
    for (const key of ['surface', 'gradient', ...new Set(['class', about.colouring])]) {
      await page.locator(`#colourings button[data-colouring=${key}]`).click();
      await page.waitForFunction((k) => skiApp.state.colouring === k && document.getElementById('status').textContent === '', key);
      await page.waitForTimeout(300);
      colourings[key] = { head: await content(page, '#stats thead th'), rows: await rows(page, '#stats tbody tr'), all: await content(page, '#stats tfoot'),
        note: await content(page, '#colouring-note'), address: await address(page),
        pieces: await page.evaluate(() => skiApp.map.getLayoutProperty('grades', 'visibility') === 'visible'), drawn: key === 'gradient' ? await drawn(page, 'grades') : null };
      if (key === 'gradient') { await page.evaluate(() => { skiApp.map.jumpTo({ center: [8.42, 46.62], zoom: 10.5, pitch: 45 }); }); await settle(page); await shot(page, '4-gradient'); }
    }
    await page.evaluate(() => { skiApp.map.jumpTo({ center: [8.225, 46.835], zoom: 7.35, pitch: 0 }); });
    await settle(page);
    const pieces = await one(page, 'SELECT count(*) AS n FROM piece');
    print('The colourings', colourings);
    expect(colourings.surface.head === 'Surface' && colourings.surface.rows.length >= 2 && /^Paved/.test(colourings.surface.rows[0]) && colourings.surface.address === `mode=${id}&tab=network&colour=surface`,
      'by surface: the table is the legend, and the address says so');
    expect(colourings.gradient.pieces && colourings.gradient.drawn === pieces.n && colourings.gradient.rows.length >= 4, 'by gradient the network is drawn piece by piece, every piece of it');
    expect(!colourings.class.pieces && colourings.class.head === 'Routes'
      && colourings.class.address === (about.colouring === 'class' ? `mode=${id}&tab=network` : `mode=${id}&tab=network&colour=class`), 'by route');
    expect(!colourings[about.colouring].pieces && colourings[about.colouring].address === `mode=${id}&tab=network`, 'and back the mode\'s own way, which the address need not say');

    // ---- the wider network: read by region as the map comes close, and drawn under the routes' own
    if (about.wider) {
      await page.evaluate((at) => { skiApp.map.jumpTo({ center: at, zoom: 12 }); }, about.wider.at);
      await page.waitForFunction(async () => (await skiApp.map.getSource('trails').getData()).features.length > 0 && document.getElementById('status').textContent === '', null, { timeout: 60_000 });
      await settle(page);
      await page.waitForTimeout(400);
      const closeIn = await page.evaluate(async () => {
        const [read] = await skiApp.sql('SELECT count(DISTINCT cell) AS cells, count(*) AS trails, count(*) FILTER (len(routes) = 0) AS free FROM trail');
        const [all] = await skiApp.sql('SELECT count(*) AS cells FROM trail_cell');
        const shown = (await skiApp.map.getSource('trails').getData()).features;
        return { of: document.getElementById('stats-of').textContent, rows: [...document.querySelectorAll('#stats tbody tr')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
          read, regions: all.cells, shown: shown.length, categories: [...new Set(shown.map((f) => f.properties.category))].sort().join(),
          grades: (await skiApp.map.getSource('trail-grades').getData()).features.length,
          fact: document.getElementById('engine').textContent.split(' · ').find((f) => /regions read/.test(f)),
          files: Object.keys(skiApp.arrived).filter((name) => name.startsWith('cell-')).length };
      });
      await shot(page, '4a-every-trail');
      // a trail that no numbered route runs over, under the pointer
      const free = await page.evaluate(() => {
        const { clientWidth: w, clientHeight: h } = skiApp.map.getContainer();
        const numbered = skiApp.map.queryRenderedFeatures({ layers: ['net-hit'] });
        const lone = skiApp.map.queryRenderedFeatures([[w * 0.2, h * 0.2], [w * 0.8, h * 0.8]], { layers: ['trails-hit'] })
          .filter((f) => !f.properties.routes.trim() && f.geometry.type === 'LineString' && f.geometry.coordinates.length >= 5);
        // a point of one, in the middle of the map, that lies clear of the numbered routes on the screen
        for (const f of lone) {
          for (const at of f.geometry.coordinates) {
            const p = skiApp.map.project(at);
            if (p.x < w * 0.2 || p.x > w * 0.8 || p.y < h * 0.2 || p.y > h * 0.8) continue;
            if (!skiApp.map.queryRenderedFeatures([[p.x - 20, p.y - 20], [p.x + 20, p.y + 20]], { layers: ['net-hit'] }).length) return { at, category: f.properties.category, numbered: numbered.length };
          }
        }
        return null;
      });
      const freeAt = await onScreen(page, free.at);
      await page.mouse.move(freeAt.x, freeAt.y);
      await page.waitForTimeout(300);
      free.tip = await page.evaluate(() => document.getElementById('tip').hidden ? null : document.getElementById('tip').innerText.replace(/\s+/g, ' '));
      free.cursor = await page.evaluate(() => skiApp.map.getCanvas().style.cursor);
      await page.mouse.click(freeAt.x, freeAt.y);
      await page.waitForTimeout(300);
      free.opened = await page.evaluate(() => skiApp.state.route?.id ?? null);
      await page.mouse.move(5, 5);
      // by gradient, from closer in: piece by piece
      await page.evaluate(() => skiApp.setColouring('gradient'));
      await page.evaluate((at) => { skiApp.map.jumpTo({ center: at, zoom: 13 }); }, about.wider.at);
      await page.waitForFunction(async () => (await skiApp.map.getSource('trail-grades').getData()).features.length > 0, null, { timeout: 60_000 });
      await settle(page);
      const byPiece = await page.evaluate(async () => ({ grades: (await skiApp.map.getSource('trail-grades').getData()).features.length,
        rows: document.querySelectorAll('#stats tbody tr').length, of: document.getElementById('stats-of').textContent }));
      await shot(page, '4a-every-trail-by-gradient');
      await page.evaluate(() => skiApp.setColouring('trail'));
      await page.evaluate(() => { skiApp.map.jumpTo({ center: [8.225, 46.835], zoom: 7.35 }); });
      await settle(page);
      await page.waitForTimeout(400);
      const out = { of: await content(page, '#stats-of'), address: await address(page) };
      print('Every trail, close in', { closeIn, free, byPiece, out });
      // some were read on the way here, where a card took the map close in
      expect(closeIn.shown > 500 && closeIn.read.cells >= 1 && closeIn.read.cells * 5 < closeIn.regions && closeIn.files === closeIn.read.cells,
        `close in, the regions in view are read and drawn, and the rest of the country is not (${closeIn.read.cells} of ${closeIn.regions})`);
      expect(closeIn.categories.includes('1') && closeIn.categories.includes('2') && closeIn.of === 'Every signposted trail in view.'
        && closeIn.rows.some((row) => /^Mountain trail/.test(row)) && closeIn.grades === 0 && /regions read/.test(closeIn.fact),
        'the trails come with their category, the table adds up every trail in view, and the console says what was read');
      expect(free && /^(Hiking|Mountain|Alpine) trail/.test(free.tip) && /to the next junction/.test(free.tip) && free.opened === null && free.cursor === '',
        'a trail on no numbered route says how it is signposted; a click on it opens nothing, and the pointer does not promise that it would');
      expect(byPiece.grades > 1000 && byPiece.rows >= 4, 'by gradient the trails are drawn piece by piece from closer in');
      expect(/^The numbered routes in view/.test(out.of) && out.address === `mode=${id}&tab=network`, 'and far out again the table is of the numbered routes');
    }

    // ---- the pointer on the map: what a stretch is, and a click that opens its route
    const spot = await page.evaluate(() => {
      // a stretch in the middle of the map that two routes or more share
      const { clientWidth: w, clientHeight: h } = skiApp.map.getContainer();
      const hits = skiApp.map.queryRenderedFeatures([[w * 0.25, h * 0.25], [w * 0.75, h * 0.75]], { layers: ['net-hit'] });
      const shared = hits.find((f) => f.properties.routes.trim().split(' ').length >= 2 && f.geometry.type === 'LineString') ?? hits.find((f) => f.geometry.type === 'LineString');
      const line = shared.geometry.coordinates;
      return { at: line[Math.floor(line.length / 2)], routes: shared.properties.routes.trim().split(' ').map(Number).sort((a, b) => a - b) };
    });
    // close up, so that nothing else lies under the pointer
    await page.evaluate((at) => { skiApp.map.jumpTo({ center: at, zoom: 14 }); }, spot.at);
    await settle(page);
    const closeUp = await page.evaluate(() => location.hash.match(/map=[^&]*/)[0]);
    const point = await onScreen(page, spot.at);
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(300);
    const tip = await page.evaluate(() => ({ shown: !document.getElementById('tip').hidden, text: document.getElementById('tip').innerText.replace(/\s+/g, ' '),
      cursor: skiApp.map.getCanvas().style.cursor }));
    const opened = [];
    for (const [i] of spot.routes.slice(0, 2).entries()) {
      await page.mouse.click(point.x, point.y);
      await page.waitForFunction((earlier) => skiApp.state.route && skiApp.state.route.id !== earlier && !document.getElementById('card-gpx').hidden, opened[i - 1] ?? null);
      opened.push(await page.evaluate(() => skiApp.state.route.id));
    }
    const after = { view: await page.evaluate(() => skiApp.state.view), camera: await page.evaluate(() => location.hash.match(/map=[^&]*/)[0]) };
    await shot(page, '4b-clicked-on-the-map');
    await page.evaluate(() => skiApp.closeRoute());
    await page.evaluate(() => { skiApp.map.jumpTo({ center: [8.225, 46.835], zoom: 7.35 }); });
    await settle(page);
    print('The pointer', { spot, tip, opened, ...after });
    expect(tip.shown && /to the next junction/.test(tip.text) && tip.cursor === 'pointer', 'the tip says what the stretch under the pointer is, and the pointer that a click opens it');
    expect(opened[0] === spot.routes[0] && after.view === 'routes' && after.camera === closeUp, 'a click opens the route on it, on its tab, and the map stays where it is');
    expect(spot.routes.length < 2 || opened[1] === spot.routes[1], 'where routes share a stretch, the next click opens the next one');

    // ---- the search
    const searched = await page.evaluate(async ([routeId, town]) => {
      const results = () => [...document.querySelectorAll('#search-results li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
      const [route] = await skiApp.sql(`SELECT name FROM route WHERE id = ${routeId}`);
      const box = document.getElementById('search');
      box.value = route.name.slice(0, 6);
      await skiApp.search(box.value);
      const routes = results();
      document.querySelector('#search-results button').click();
      await new Promise((r) => setTimeout(r, 800));
      const picked = skiApp.state.route?.id;
      skiApp.closeRoute();
      box.value = town;
      await skiApp.search(town);
      const towns = results();
      box.value = String(routeId);
      await skiApp.search(box.value);
      const byNumber = results()[0];
      const shownForNumber = !document.getElementById('search-results').hidden;
      box.value = 'zzzz';
      await skiApp.search('zzzz');
      const none = results();
      box.value = '';
      await skiApp.search('');
      return { routes, picked, towns, byNumber, shownForNumber, none };
    }, [about.route, about.ride.from]);
    print('The search', searched);
    expect(searched.picked === about.route && searched.routes.length >= 1, 'a route is found by its name, and opens');
    expect(searched.towns.some((entry) => entry.startsWith(about.ride.from) && /stage/.test(entry)), 'a town is found');
    expect(searched.shownForNumber && searched.byNumber?.startsWith(`${about.route} `), 'and a route by its number, be it one digit');
    expect(searched.none.length === 1 && /^No .+ or place with that name\.$/.test(searched.none[0]), 'nothing found says so');

    // ---- a ride planned on the map
    const towns = await page.evaluate(async (names) => Object.fromEntries((await skiApp.sql(
      `SELECT name, lon, lat FROM place WHERE name IN (${names.map((n) => `'${n}'`).join()})`)).map((p) => [p.name, [p.lon, p.lat]])), Object.values(about.ride).filter((v) => typeof v === 'string'));
    await page.locator('#tab-plan').click();
    const picking = await page.evaluate(() => ({ on: skiApp.state.picking, button: document.getElementById('add-stop').textContent,
      intro: document.querySelector('#view-plan .note').textContent }));
    await page.evaluate(([a, b]) => { skiApp.map.fitBounds([[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]], { padding: 200, animate: false }); },
      [towns[about.ride.from], towns[about.ride.to]]);
    await settle(page);
    for (const town of [about.ride.from, about.ride.to]) {
      const at = await onScreen(page, towns[town]);
      await page.mouse.click(at.x, at.y);
      await page.waitForFunction((label) => skiApp.state.stops.some((stop) => stop.label === label), town);
    }
    await page.waitForFunction(() => !document.getElementById('route-gpx').hidden);
    await settle(page);
    const ride = await page.evaluate((trip) => ({
      stops: skiApp.state.stops.map((stop) => stop.label), result: document.getElementById('route-result').textContent,
      steps: [...document.querySelectorAll('#route-steps li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
      keys: [...document.querySelectorAll('#route-keys > span')].map((s) => s.textContent), chart: document.querySelector('#route-chart svg')?.getAttribute('aria-label'),
      badge: document.getElementById('tab-plan').dataset.count, pins: document.querySelectorAll('.pin').length, note: document.getElementById('route-note').textContent,
      graph: skiApp.state.graph, categories: [...document.querySelectorAll('#route-cat-keys > span')].map((s) => s.textContent),
      fact: document.getElementById('engine').textContent.split(' · ').find((f) => f.includes(`last ${trip}`)), picking: skiApp.state.picking,
      clear: document.getElementById('route-clear').textContent,
    }), about.trip);
    ride.drawn = await drawn(page, 'way');
    ride.gpx = gpxOf(await page.evaluate(() => skiApp.gpx()));
    ride.address = await address(page);
    await shot(page, '5-ride');
    // through a third place, and without it again
    const viaAt = towns[about.ride.via];
    const three = await page.evaluate(async ([lon, lat]) => {
      await skiApp.addStop(lon, lat, { fit: true });
      const seen = { stops: skiApp.state.stops.length, result: document.getElementById('route-result').textContent,
        parts: [...document.querySelectorAll('#route-steps .part > summary b, #route-steps div.part b')].map((b) => b.textContent), gpx: skiApp.gpx(),
        spans: [...document.querySelectorAll('#route-chart .spans text')].map((text) => text.textContent).join(' ') };
      // the third place in the middle instead (dragging and the arrow keys: tests/walk/smoke.mjs)
      const labels = () => skiApp.state.stops.map((stop) => stop.label);
      seen.order = labels();
      seen.grips = document.querySelectorAll('#stops .grip').length;
      await skiApp.moveStop(2, 1);
      seen.moved = { order: labels(), result: document.getElementById('route-result').textContent,
        parts: [...document.querySelectorAll('#route-steps .part > summary b, #route-steps div.part b')].map((b) => b.textContent),
        inAddress: decodeURIComponent(/stops=([^&]*)/.exec(location.hash)?.[1] ?? '').split(';').length };
      await skiApp.removeStop(1);
      seen.afterwards = { stops: skiApp.state.stops.length, result: document.getElementById('route-result').textContent };
      return seen;
    }, viaAt);
    three.gpx = gpxOf(three.gpx);
    print('A ride from A to B', { picking, ride, three });
    expect(picking.on && /the map to set the start$/.test(picking.button), 'on the plan tab the next click on the map sets the start');
    expect(ride.clear === `Clear the ${about.trip}` && (about.wider ? about.wider.over.test(picking.intro) && (about.tiers ? /over the trails you accept/ : about.wider.over).test(ride.note) : /along the routes as they are signposted/.test(picking.intro)),
      `the plan speaks of a ${about.trip}, and says what it runs over`);
    if (about.wider) {
      expect(ride.graph && ride.steps.some((step) => /^(Hiking|Mountain|Alpine) trail /.test(step)) && ride.steps.some((step) => /^\d+ /.test(step)),
        'the hike runs over numbered routes and over trails that are on none, each step by its name');
      expect(ride.categories.length >= 1 && ride.categories.every((key) => /^(Hiking|Mountain|Alpine) trail [\d.,]+ km$/.test(key)) && /reading the regions/.test(ride.fact),
        'with a bar of how it is signposted, and the console says what was read for it');
    }
    expect(ride.stops.join() === `${about.ride.from},${about.ride.to}` && ride.badge === '2' && ride.pins === 2 && !ride.picking, 'two clicks on the map are the two ends');
    const rideKm = Number(/^([\d,.]+) km/.exec(ride.result)?.[1].replace(/,/g, ''));
    expect(/^[\d,.]+ km, about .+: [\d,]+ m up, [\d,]+ m down\.$/.test(ride.result) && rideKm >= about.ride.km[0] && rideKm <= about.ride.km[1],
      `the ride is found, with its length, time and climb (${ride.result})`);
    expect(ride.steps.length >= 1 && ride.steps.every((step) => /\d (m|km), /.test(step)) && ride.keys.length >= 1 && ride.chart.startsWith(`Elevation along the ${about.trip}`) && ride.drawn > 0,
      'with its steps, its surfaces, its heights, and its line on the map');
    expect(ride.gpx.tracks === 1 && ride.gpx.waypoints === 2 && ride.gpx.points > 100 && ride.gpx.heights >= ride.gpx.points, 'its GPX file has the two stops and a track with heights');
    expect(/^mode=\w+&tab=plan&stops=[\d.]+%2C[\d.]+%3B[\d.]+%2C[\d.]+$/.test(ride.address) && /DuckPGQ ANY SHORTEST/.test(ride.fact), 'the stops are in the address, and the console says how the ride was found');
    expect(three.stops === 3 && three.parts.length === 2 && /in all/.test(three.result) && three.gpx.tracks === 2 && three.gpx.waypoints === 3, 'a third stop makes a ride of two parts');
    expect(three.spans === 'A–B B–C', 'which the chart tells apart, each under the letters of its ends');
    expect(three.grips === 3 && three.moved.order.join('|') === [three.order[0], three.order[2], three.order[1]].join('|') && three.moved.inAddress === 3
      && three.moved.parts.join('|') === `${three.order[0]} to ${three.order[2]}|${three.order[2]} to ${three.order[1]}` && three.moved.result !== three.result,
      'the third stop can be put between the two others, and the ride is found again through it');
    expect(three.afterwards.stops === 2 && three.afterwards.result === ride.result, 'and taking it out brings the first ride back');

    // ---- the ride kept on this device: listed in another mode too, and brought back from there
    const keeping = (where) => where.evaluate(() => {
      const button = document.getElementById('route-save'), box = document.getElementById('saved');
      return { button: button.hidden ? null : `${button.textContent}${button.disabled ? ', done' : ''}`, list: box.hidden ? null : box.querySelector('summary').textContent,
        rows: [...box.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()), current: box.querySelectorAll('li[aria-current]').length };
    });
    // in a browser of its own, so that what it keeps is seen by a second page of it, in another mode
    const browserOfItsOwn = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block' });
    const keeper = await open(`${url}#${ride.address}`, { context: browserOfItsOwn });
    await keeper.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
    const unkept = await keeping(keeper);
    await keeper.locator('#route-save').click();
    const kept = await keeping(keeper);
    const elsewhere = await open(`${url}#mode=${about.otherId}&tab=plan`, { context: browserOfItsOwn });
    const listed = await keeping(elsewhere);
    await Promise.all([elsewhere.waitForEvent('load'), elsewhere.locator('#saved li a').first().click()]);
    await started(elsewhere);
    await elsewhere.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
    const broughtBack = { ...(await keeping(elsewhere)), stops: await elsewhere.evaluate(() => skiApp.state.stops.map((stop) => stop.label)),
      result: await content(elsewhere, '#route-result'), address: await address(elsewhere) };
    await elsewhere.locator('#saved li .out').first().click();
    const forgotten = await keeping(elsewhere);
    await browserOfItsOwn.close();
    print('The ride kept on this device', { unkept, kept, listed, broughtBack, forgotten });
    expect(unkept.button === 'Save' && unkept.list === null, `a ${about.trip} that is found can be saved`);
    expect(kept.button === 'Saved, done' && kept.list === 'Saved on this device (1)' && kept.current === 1
      && kept.rows.join() === `${about.ride.from} to ${about.ride.to}${about.label.toLowerCase()} · ${/^([\d,.]+ k?m)/.exec(ride.result)[1]}, about ${/about ([^:]+):/.exec(ride.result)[1]} · ${
        new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date())}×`,
      `saved, it is listed under the plan with what it is (${kept.rows[0]})`);
    expect(listed.button === null && listed.rows.join() === kept.rows.join() && listed.current === 0, 'another mode lists it too');
    expect(broughtBack.stops.join() === ride.stops.join() && broughtBack.result === ride.result && broughtBack.address === ride.address && broughtBack.button === 'Saved, done' && broughtBack.current === 1,
      'and opens it: the mode it was made in, with its stops');
    expect(forgotten.button === 'Save' && forgotten.list === null, 'and it can be forgotten again');

    // ---- what a hiker accepts: a hike keeps to it where there is a way, and says so where it takes more
    if (about.tiers) {
      const look = () => page.evaluate(() => ({
        result: document.getElementById('route-result').textContent,
        km: Number(/([\d,.]+) km/.exec(document.getElementById('route-result').textContent)?.[1].replace(/,/g, '')),
        caution: document.getElementById('route-caution').hidden ? null : document.getElementById('route-caution').textContent,
        categories: [...document.querySelectorAll('#route-cat-keys > span')].map((key) => key.textContent),
        parts: [...document.querySelectorAll('#route-steps .part > summary small')].map((small) => small.textContent),
        chosen: document.getElementById('tier').selectedOptions[0].textContent,
        address: location.hash.slice(1).replace(/map=[^&]*&?/, ''),
        facts: document.getElementById('engine').textContent.split(' · ').filter((f) => /as a graph of their own/.test(f)).length,
      }));
      const accepted = { choices: await page.evaluate(() => [...document.querySelectorAll('#tier option')].map((option) => option.textContent)), first: await look() };
      // through a place beyond a pass: over mountain trails, or a long way round on hiking trails alone
      await page.evaluate(([lon, lat]) => skiApp.addStop(lon, lat), viaAt);
      accepted.overThePass = await look();
      await page.evaluate(() => skiApp.setTier('hiking'));
      accepted.roundIt = await look();
      // to a stop in the middle of an alpine trail there is no way without one
      const alpine = await page.evaluate(async () => {
        const [t] = await skiApp.sql(`
          SELECT s.lon, s.lat, a.lon AS lon0, a.lat AS lat0
          FROM trail t JOIN stop s ON s.id = 1000000 + t.id * 1000 + t.parts // 2 JOIN stop a ON a.id = t.a
          WHERE t.category = 3 AND t.parts >= 6 ORDER BY t.length_m DESC, t.id LIMIT 1`);
        await skiApp.clearPlan();
        await skiApp.setTier('mountain');
        await skiApp.addStop(t.lon0, t.lat0);
        await skiApp.addStop(t.lon, t.lat);
        return t;
      });
      accepted.forced = await look();
      // the choice by hand, as a visitor makes it
      await page.locator('#tab-plan').click();
      await page.selectOption('#tier', { label: about.tiers.choices.at(-1) });
      await page.waitForFunction((before) => document.getElementById('route-result').textContent !== before && !document.getElementById('route-gpx').hidden, accepted.forced.result);
      accepted.alpine = await look();
      await shot(page, '5-accepted');
      await page.evaluate(async () => { await skiApp.clearPlan(); await skiApp.setTier('mountain'); });
      accepted.afterwards = await look();
      print('What a hiker accepts', { alpine, accepted });
      expect(accepted.choices.join('|') === about.tiers.choices.join('|') && accepted.first.chosen === about.tiers.usual && !/tier=/.test(accepted.first.address),
        'the plan asks what the hiker accepts, and begins with the usual, which the address need not say');
      expect(accepted.first.caution === null && !/No way|no way/.test(accepted.overThePass.result) && accepted.overThePass.categories.some((key) => /^Mountain trail /.test(key))
        && !accepted.overThePass.categories.some((key) => /^Alpine trail /.test(key)), 'a hike over a pass takes mountain trails, and no alpine trail where there is a way without');
      expect(accepted.roundIt.chosen === about.tiers.choices[0] && /&tier=hiking$/.test(accepted.roundIt.address) && accepted.roundIt.km > accepted.overThePass.km * 1.2
        && accepted.roundIt.categories.join() === accepted.roundIt.categories.filter((key) => /^Hiking trail /.test(key)).join() && !/no way/i.test(accepted.roundIt.result),
        `on hiking trails only it goes round the mountain, and the address says the choice (${accepted.overThePass.km} km over, ${accepted.roundIt.km} km round)`);
      expect(/^No way on hiking and mountain trails\. The easiest way takes alpine trails\. [\d,.]+ km, about /.test(accepted.forced.result)
        && /^[\d.,]+ km of alpine trail\. .*experienced/.test(accepted.forced.caution ?? '') && accepted.forced.categories.some((key) => /^Alpine trail /.test(key)),
        'where there is no way within the choice the hike takes the easiest there is, says so, and says what an alpine trail asks for');
      expect(accepted.alpine.chosen === about.tiers.choices.at(-1) && /&tier=alpine$/.test(accepted.alpine.address) && !/no way/i.test(accepted.alpine.result)
        && accepted.alpine.km === accepted.forced.km && accepted.alpine.caution === accepted.forced.caution,
        'with alpine trails accepted it is the same hike without the remark, and the caution stays');
      expect(accepted.alpine.facts === 2 && accepted.afterwards.chosen === about.tiers.usual && !/tier=/.test(accepted.afterwards.address),
        'the console says of each narrower choice that it is a graph of its own');
    }

    // ---- round trips from a start: found, leafed through, and each a trip like any other
    let round = null;
    if (about.loops) {
      await page.evaluate(async ([lon, lat]) => { await skiApp.clearPlan(); await skiApp.addStop(lon, lat); }, towns[about.ride.from]);
      const offered = await page.evaluate(() => ({ shown: !document.getElementById('loop').hidden, label: document.getElementById('loop-label').textContent,
        hours: [...document.querySelectorAll('#loop-hours option')].map((option) => option.textContent), chosen: document.getElementById('loop-hours').selectedOptions[0].textContent,
        leafing: !document.getElementById('loop-nav').hidden, result: document.getElementById('route-result').textContent }));
      const look = () => page.evaluate(() => {
        const result = document.getElementById('route-result').textContent;
        const [, h, min] = /about (?:(\d+) h )?(\d+)/.exec(result) ?? [];
        return { which: document.getElementById('loop-which').textContent, result, hours: Number(h ?? 0) + Number(min ?? 0) / 60,
          stops: skiApp.state.stops.map((stop) => stop.id), labels: skiApp.state.stops.map((stop) => stop.label), pins: document.querySelectorAll('.pin').length,
          spans: [...document.querySelectorAll('#route-chart .spans text')].map((text) => text.textContent).join(' '),
          address: decodeURIComponent(location.hash.slice(1).replace(/map=[^&]*&?/, '')), leafing: !document.getElementById('loop-nav').hidden,
          offered: !document.getElementById('loop').hidden, label: document.getElementById('loop-label').textContent };
      });
      const turned = (before) => page.waitForFunction((was) => document.getElementById('loop-which').textContent.slice(0, 16) !== was.slice(0, 16)
        && !document.getElementById('route-gpx').hidden, before);
      await page.locator('#loop-find').click();
      await page.waitForFunction(() => !document.getElementById('loop-nav').hidden && !document.getElementById('route-gpx').hidden, null, { timeout: 60_000 });
      await settle(page);
      const first = await look();
      first.gpx = gpxOf(await page.evaluate(() => skiApp.gpx()));
      first.fact = await page.evaluate(() => document.getElementById('engine').textContent.split(' · ').find((f) => f.includes('last round trips')));
      // how much of its line the map shows
      first.inView = await page.evaluate(async () => {
        const corners = (await skiApp.map.getSource('way').getData()).features.flatMap((f) => f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.flat() : f.geometry.coordinates);
        const box = document.getElementById('map').getBoundingClientRect();
        const onScreen = corners.filter(([lon, lat]) => { const at = skiApp.map.project([lon, lat]); return at.x >= 0 && at.y >= 0 && at.x <= box.width && at.y <= box.height; }).length;
        // the middle of the map is held to the ground (core/map.js): the picture is then as large as the zoom says
        return { zoom: Number(skiApp.map.getZoom().toFixed(2)), share: onScreen / corners.length,
          aboveGround: Math.round(skiApp.map.getCenterElevation() - skiApp.map.queryTerrainElevation(skiApp.map.getCenter())) };
      });
      await shot(page, '5-round-trip');
      await page.locator('#loop-next').click();
      await turned(first.which);
      const second = await look();
      await page.locator('#loop-before').click();
      await turned(second.which);
      const back = await look();
      // a corner taken out by hand: still a round trip, and no longer one of those found
      await page.evaluate(() => skiApp.removeStop(1));
      const byHand = await look();
      // a length that nothing near comes to
      const none = await page.evaluate(async () => {
        await skiApp.clearPlan();
        // the end of a trail that leads nowhere else: the stop furthest along the longest dead end read so far
        const [t] = await skiApp.sql(`
          SELECT s.lon, s.lat FROM trail t JOIN stop s ON s.id = t.b
          WHERE (SELECT count(*) FROM trail_link l WHERE l.a = t.b OR l.b = t.b) = 1 ORDER BY t.length_m DESC, t.id LIMIT 1`);
        await skiApp.addStop(t.lon, t.lat);
        await skiApp.findRounds(1);
        return { result: document.getElementById('route-result').textContent, stops: skiApp.state.stops.length, leafing: !document.getElementById('loop-nav').hidden };
      });
      await page.evaluate(() => skiApp.clearPlan());
      round = first;
      print('Round trips', { offered, first, second, back, byHand, none });
      expect(offered.shown && /round trip from here/.test(offered.label) && offered.hours.join() === about.loops.hours.map((n) => `${n} ${n === 1 ? 'hour' : 'hours'}`).join()
        && offered.chosen === `${about.loops.usual} hours` && !offered.leafing && /or ask for a round trip/.test(offered.result), 'with a start set the plan offers a round trip from it, of a length to choose');
      expect(first.stops.length === 4 && first.stops[0] === first.stops[3] && new Set(first.stops).size === 3 && /^Round trip 1 of [2-5]/.test(first.which)
        && first.hours >= 0.6 * about.loops.usual && first.hours <= 1.5 * about.loops.usual && /in all, about /.test(first.result),
        `a round trip is found: out to two corners and back to the start, in about the time asked for (${first.result})`);
      expect(first.pins === 3 && first.spans === 'A–B B–C C–D' && first.gpx.tracks === 3 && first.gpx.waypoints === 4 && first.address.split('stops=')[1]?.split(';').length === 4
        && first.labels[0] === about.ride.from && first.labels[3] === about.ride.from && first.offered && /^A round trip from A/.test(first.label),
        'it is a trip through four stops like any other, in the address and as GPX; the stop back at the start has no pin of its own');
      expect(first.inView.share === 1 && Math.abs(first.inView.aboveGround) <= 5,
        `the map moves to show the whole of it (${Math.round(first.inView.share * 100)} % at zoom ${first.inView.zoom}, its middle ${first.inView.aboveGround} m off the ground)`);
      expect(/^Round trip 2 of/.test(second.which) && second.stops[0] === first.stops[0] && second.stops.join() !== first.stops.join() && second.result !== first.result
        && back.which === first.which && back.result === first.result, 'the round trips found are leafed through, forwards and back');
      expect(byHand.stops.length === 3 && !byHand.leafing && byHand.offered, 'changed by hand it is no longer one of those found, and another can be asked for');
      expect(/DuckPGQ ANY SHORTEST, four searches/.test(first.fact ?? ''), 'the console says how the round trips were found');
      expect(/^No round trip of about 1 hour from here on hiking and mountain trails\. Try another length, or accept more\.$/.test(none.result) && none.stops === 1 && !none.leafing,
        'where there is none of that length the plan says so, and what to try');
    }

    // ---- the same ride from its address; a card from its address
    // with what the hiker accepts in it too, where there is such a choice: this hike is the same at every tier
    const again = await open(`${url}#${ride.address}${about.tiers ? '&tier=hiking' : ''}`);
    await again.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 30_000 });
    const restored = { stops: await again.evaluate(() => skiApp.state.stops.map((stop) => stop.label)), result: await content(again, '#route-result'), tab: await again.evaluate(() => skiApp.state.view),
      chosen: await again.evaluate(() => document.getElementById('tier')?.selectedOptions[0].textContent ?? null), address: await address(again) };
    await again.close();
    const linked = await open(`${url}#mode=${id}&route=${about.route}&stage=2&way=back&colour=surface`);
    await linked.waitForFunction(() => !document.getElementById('card-shown').hidden, null, { timeout: 30_000 });
    const fromLink = { route: await linked.evaluate(() => skiApp.state.route?.id), way: await content(linked, '#card-way'), shown: await content(linked, '#card-shown'),
      colouring: await linked.evaluate(() => skiApp.state.colouring), address: await address(linked) };
    await shot(linked, '6-from-address');
    await linked.close();
    if (round) {
      const looped = await open(`${url}#${encodeURI(round.address)}`);
      await looped.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 30_000 });
      restored.round = { stops: await looped.evaluate(() => skiApp.state.stops.map((stop) => stop.id)), result: await content(looped, '#route-result'),
        pins: await looped.evaluate(() => document.querySelectorAll('.pin').length), offered: !(await hidden(looped, 'loop')), leafing: !(await hidden(looped, 'loop-nav')) };
      await looped.close();
      expect(restored.round.stops.join() === round.stops.join() && restored.round.result === round.result && restored.round.pins === 3 && restored.round.offered && !restored.round.leafing,
        'an address with a round trip brings it back, with the offer of another');
    }
    print('Opened from addresses', { restored, fromLink });
    expect(restored.stops.join() === ride.stops.join() && restored.result === ride.result && restored.tab === 'plan', 'an address with stops brings the ride back');
    if (about.tiers) expect(restored.chosen === about.tiers.choices[0] && restored.address === `${ride.address}&tier=hiking`, 'and what the hiker accepts with it');
    else expect(restored.chosen === null, 'a mode without a choice of what to accept shows none');
    expect(fromLink.route === about.route && fromLink.way === back.way && fromLink.shown === back.shown && fromLink.colouring === 'surface'
      && fromLink.address === `mode=${id}&route=${about.route}&stage=2&way=back&colour=surface`, 'an address with a route, a stage and a direction brings the card back');

    // ---- the SQL console's examples: each runs, and gives rows
    await page.evaluate(() => skiApp.clearPlan());
    const examples = await page.evaluate(async () => {
      const out = [];
      const select = document.getElementById('examples');
      for (const option of [...select.options].filter((o) => o.value !== '')) {
        select.value = option.value;
        select.dispatchEvent(new Event('change'));
        await new Promise((resolve) => {
          const look = () => /rows? in |failed/.test(document.getElementById('console-status').textContent) ? resolve() : setTimeout(look, 50);
          setTimeout(look, 50);          // after the example's text has been put in and "Running…" said
        });
        out.push({ example: option.textContent, said: document.getElementById('console-status').textContent,
          error: document.querySelector('#result .error')?.textContent ?? null });
        document.getElementById('console-status').textContent = '';
      }
      document.getElementById('console-clear').click();
      return out;
    });
    print('The console\'s examples', examples.map((e) => `${e.example}: ${e.error ?? e.said}`));
    expect(examples.length === about.examples && examples.every((e) => !e.error && /^[1-9][\d,]*\+? rows? in /.test(e.said)), 'every example runs and gives rows');
    expect(examples.filter((e) => /shapes? drawn on the map/.test(e.said)).length >= 5, 'and those with shapes draw them');
    await page.close();

    // ---- the forecast for a route: this one page asks Open-Meteo
    const weather = await open(`${url}#mode=${id}&route=${about.route}`, { forecast: true });
    await weather.waitForFunction(() => !/^$|Asking/.test(document.getElementById('outlook-note').textContent), null, { timeout: 30_000 });
    const outlook = { note: await content(weather, '#outlook-note'), heads: await rows(weather, '#outlook thead th'), days: await rows(weather, '#outlook tbody tr'),
      shown: !(await hidden(weather, 'outlook')) };
    await weather.locator('#view-routes').evaluate((view) => { view.scrollTop = view.scrollHeight; });
    await shot(weather, '7-forecast');
    await weather.close();
    print('The forecast for a route', outlook);
    expect(outlook.shown && outlook.days.length === 5 && /^The next five days at the start in .+ \([\d,]+ m\) and at the highest point\.$/.test(outlook.note),
      'the next five days where the route starts and at its highest point');
    expect(outlook.heads[3] === 'Start' && /^At [\d,]+ m$/.test(outlook.heads[4]) && outlook.days.every((day) => /°C/.test(day)), 'with the temperatures of both places');

    // ---- by public transport: the stop at each end of a route, of a stage and of a planned trip, SBB's timetable
    // between them, and the next connections back. The timetable service is not asked: these pages get their
    // answers here, which also counts the questions. Every other page is kept from it (open).
    {
      const asked = [];                     // [from, to, limit] of each question: the numbers of the two stops
      let answering = true, answered = null;
      /** A time as the timetable service writes it: Swiss time and how far that is from Greenwich, "2026-07-04T16:47:00+0200". */
      const swissStamp = (instant) => {
        const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(instant).map((p) => [p.type, p.value]));
        return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}${part.timeZoneName.replace('GMT', '').replace(':', '') || '+0000'}`;
      };
      /** A context whose pages are answered in the timetable service's place: one connection that has left, as an answer that was kept may hold, and four to come. */
      const travelling = async (options) => {
        const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
        await context.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
        await context.route(/transport\.opendata\.ch/, (route) => {
          const asks = new URL(route.request().url()).searchParams;
          asked.push([Number(asks.get('from')), Number(asks.get('to')), Number(asks.get('limit'))]);
          if (!answering) return route.abort('aborted');
          answered = { connections: [-5, 12, 42, 72, 102].map((minutes, n) => ({
            from: { departure: swissStamp(Date.now() + minutes * 60_000) }, to: { arrival: swissStamp(Date.now() + (minutes + 39) * 60_000) },
            duration: '00d00:39:00', transfers: n % 2 })) };
          return route.fulfill({ json: answered, headers: { 'access-control-allow-origin': '*' } });
        });
        return context;
      };
      /** What the block says: its rows by their heads, the stop each one names if it names one, its links to SBB, the connections under them. */
      const transit = (p, box) => p.evaluate((name) => {
        const el = document.getElementById(name), text = (node) => node.textContent.replace(/\s+/g, ' ').trim();
        return { hidden: el.hidden, title: el.querySelector('h3')?.textContent ?? null, heads: [...el.querySelectorAll('dt')].map(text), rows: [...el.querySelectorAll('dd')].map(text),
          stops: [...el.querySelectorAll('dd')].map((dd) => dd.querySelector(':scope > b')?.textContent ?? null), links: [...el.querySelectorAll('dd > a')].map((a) => decodeURIComponent(a.href)),
          next: [...el.querySelectorAll('.next:not([hidden]) li')].map(text), credit: el.querySelector('.next:not([hidden]) > small')?.textContent ?? null,
          note: el.querySelector('.note')?.textContent ?? null,
          outOfSight: el.hidden || el.getBoundingClientRect().top >= el.closest('.view').getBoundingClientRect().bottom };
      }, box);
      /** Waits until the block shows a row under `head`, and something else than `before`. */
      const transitShown = (p, box, head, before = '') => p.waitForFunction(([name, wanted, old]) => {
        const el = document.getElementById(name);
        return !el.hidden && el.textContent !== old && [...el.querySelectorAll('dt')].some((dt) => dt.textContent === wanted);
      }, [box, head, before], { timeout: 60_000 });
      const said = (p, box) => p.evaluate((name) => document.getElementById(name).textContent, box);
      const lookAt = (p, box) => p.locator(`#${box}`).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const nextShown = (p, box) => p.waitForFunction((name) => document.querySelector(`#${name} .next:not([hidden]) li`), box, { timeout: 15_000 });
      /** The two ends of what a GPX file holds: its first and its last waypoint, as [lon, lat]. */
      const endsOfGpx = (text) => { const all = [...text.matchAll(/<wpt lat="([\d.]+)" lon="([\d.]+)"/g)].map((m) => [Number(m[2]), Number(m[1])]); return [all[0], all.at(-1)]; };
      /**
       * The stops the block may name for a place, worked out another way than the page does: over a sphere, here. The
       * nearest, a railway station counting as 150 m nearer than it is; and whatever is within 5 m of being that.
       */
      const stopsFor = async (p, [lon, lat]) => {
        const near = await p.evaluate(([x, y]) => skiApp.sql(`SELECT number, name, means, lon, lat FROM transit_stop
          WHERE lon BETWEEN ${x - 0.08} AND ${x + 0.08} AND lat BETWEEN ${y - 0.05} AND ${y + 0.05}`), [lon, lat]);
        const rad = Math.PI / 180;
        const ranked = near.map((stop) => {
          const a = Math.sin((stop.lat - lat) * rad / 2) ** 2 + Math.cos(lat * rad) * Math.cos(stop.lat * rad) * Math.sin((stop.lon - lon) * rad / 2) ** 2;
          const away = 2 * 6371008.8 * Math.asin(Math.sqrt(a));
          return { number: stop.number, name: stop.name, away, counts: away - (stop.means.includes('B') ? 150 : 0) };
        }).sort((a, b) => a.counts - b.counts);
        return ranked.filter((stop) => stop.counts - ranked[0].counts < 5);
      };
      const MEANS = /\((bus|train|tram|metro|rack railway|funicular|cable car|chairlift|boat|lift)(, | and |\))/;
      /** Whether a row of the block names one of `stops`, says what stops there, and how far it is from that end, to the 10 m it is rounded to. */
      const names = (row, name, stops, end) => {
        const stop = stops.find((s) => s.name === name);
        const [, number, unit] = new RegExp(`, ([\\d,.]+) (m|km) from the ${end}\\.`).exec(row) ?? [];
        return Boolean(stop) && number != null && MEANS.test(row.slice(name.length))
          && Math.abs(Number(number.replaceAll(',', '')) * (unit === 'km' ? 1000 : 1) - stop.away) <= (unit === 'km' ? 60 : 10) + 0.006 * stop.away;
      };
      /** Whether a row is right for an end: it names a stop that may be named there; or, where there is none within 5 km, it says so. */
      const rowFits = (row, name, stops, end) => stops.length && stops[0].away <= 5000 ? names(row, name, stops, end) : row === `No stop within 5 km of the ${end}.`;
      const SBB = 'https://www.sbb.ch/en/buying/pages/fahrplan/fahrplan.xhtml';

      const travelContext = await travelling({ viewport: VIEWPORT });
      const travel = await travelContext.newPage();
      watch(travel);
      await travel.goto(`${url}#mode=${id}&route=${about.route}`);
      await started(travel);
      // the whole route: from where its first stage begins, back from where its last one ends
      await transitShown(travel, 'card-transit', 'Back to the start');
      const whole = await transit(travel, 'card-transit');
      const wholeEnds = endsOfGpx(await travel.evaluate(() => skiApp.cardGpx()));
      const [startStops, endStops] = [await stopsFor(travel, wholeEnds[0]), await stopsFor(travel, wholeEnds[1])];
      const unseen = { outOfSight: whole.outOfSight, asked: asked.length };
      await lookAt(travel, 'card-transit');
      await nextShown(travel, 'card-transit');
      const seen = await transit(travel, 'card-transit');
      const first = { asked: asked.map((ask) => ask.join(' ')), leaves: answered.connections.slice(1, 4).map((c) => c.from.departure.slice(11, 16)) };
      await shot(travel, '7b-transit');
      // the way back: the two stops change places
      let before = await said(travel, 'card-transit');
      await travel.evaluate(() => skiApp.setWay(true));
      await transitShown(travel, 'card-transit', 'Back to the start', before);
      await lookAt(travel, 'card-transit');
      await nextShown(travel, 'card-transit');
      const wayBack = { ...(await transit(travel, 'card-transit')), asked: asked.map((ask) => ask.join(' ')) };
      // the way out again: its answer was kept
      before = await said(travel, 'card-transit');
      await travel.evaluate(() => skiApp.setWay(false));
      await transitShown(travel, 'card-transit', 'Back to the start', before);
      await lookAt(travel, 'card-transit');
      await nextShown(travel, 'card-transit');
      const again = { next: (await transit(travel, 'card-transit')).next.length, asked: asked.length };
      // a stage, while the timetable service does not answer: the stops and the links, and no word about it.
      // (Not every stage has a stop at both ends: the mountain bike route's second ends in Livigno, across the border.)
      answering = false;
      before = await said(travel, 'card-transit');
      await travel.evaluate(() => skiApp.pickStage(2));
      await transitShown(travel, 'card-transit', 'Back to the start', before);
      await lookAt(travel, 'card-transit');
      await travel.waitForTimeout(2500);
      const stageEnds = endsOfGpx(await travel.evaluate(() => skiApp.cardGpx()));
      const unanswered = { ...(await transit(travel, 'card-transit')), asked: asked.length,
        expected: [await stopsFor(travel, stageEnds[0]), await stopsFor(travel, stageEnds[1])], status: await content(travel, '#status') };
      answering = true;
      // a round trip ends where it starts: one stop, one link, and nothing to ask
      const loopId = await travel.evaluate(async () => (await skiApp.sql(`SELECT r.id FROM route r JOIN stage s ON s.route_id = r.id
        WHERE r.stages = 1 AND s.start IS NULL ORDER BY r.id LIMIT 1`))[0].id);
      await travel.evaluate((route) => skiApp.showRoute(route), loopId);
      await transitShown(travel, 'card-transit', 'Getting there and back');
      await lookAt(travel, 'card-transit');
      await travel.waitForTimeout(1500);
      const round = { ...(await transit(travel, 'card-transit')), asked: asked.length,
        expected: await stopsFor(travel, endsOfGpx(await travel.evaluate(() => skiApp.cardGpx()))[0]) };
      // what is planned: to its first stop, and back from its last
      await travel.evaluate(() => skiApp.closeRoute());
      await travel.locator('#tab-plan').click();
      await travel.waitForFunction(() => skiApp.state.graph, null, { timeout: 180_000 });
      const between = await travel.evaluate(async ([from, to]) => {
        const at = Object.fromEntries((await skiApp.sql(`SELECT name, lon, lat FROM place WHERE name IN ('${from}', '${to}')`)).map((p) => [p.name, [p.lon, p.lat]]));
        await skiApp.addStop(...at[from]);
        await skiApp.addStop(...at[to], { fit: true });
        return skiApp.state.stops.map((stop) => [stop.lon, stop.lat]);
      }, [about.ride.from, about.ride.to]);
      await transitShown(travel, 'route-transit', 'Back to the start');
      await lookAt(travel, 'route-transit');
      await nextShown(travel, 'route-transit');
      const planned = { ...(await transit(travel, 'route-transit')), asked: asked.at(-1).join(' '),
        expected: [await stopsFor(travel, between[0]), await stopsFor(travel, between.at(-1))] };
      await shot(travel, '7c-transit-plan');
      await travel.evaluate(() => skiApp.clearPlan());
      const cleared = await transit(travel, 'route-transit');
      const stopsRead = await one(travel, 'SELECT count(*) AS stops, count(DISTINCT number) AS numbers FROM transit_stop');
      await travelContext.close();
      // on a phone: nothing wider than the screen
      const pocket = await travelling(devices['iPhone 14']);
      const handheld = await pocket.newPage();
      watch(handheld);
      await handheld.goto(`${url}#mode=${id}&route=${about.route}`);
      await started(handheld);
      await transitShown(handheld, 'card-transit', 'Back to the start');
      await handheld.locator('#card-transit').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await nextShown(handheld, 'card-transit');
      await handheld.locator('#card-transit').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      const inHand = await handheld.evaluate(() => {
        const view = document.getElementById('view-routes'), box = document.getElementById('card-transit');
        return { wider: document.documentElement.scrollWidth > innerWidth || view.scrollWidth > view.clientWidth || box.scrollWidth > box.clientWidth,
          next: box.querySelectorAll('.next:not([hidden]) li').length };
      });
      await handheld.screenshot({ path: join(shots, `${mode}-7d-transit-phone.png`) });
      await pocket.close();

      print('By public transport', { stopsRead, whole: { heads: whole.heads, rows: whole.rows, links: whole.links, note: whole.note }, unseen, first, next: seen.next, credit: seen.credit,
        wayBack: { stops: wayBack.stops, asked: wayBack.asked }, again, unanswered: { rows: unanswered.rows, next: unanswered.next, asked: unanswered.asked, status: unanswered.status },
        round: { heads: round.heads, rows: round.rows, links: round.links, asked: round.asked }, planned: { rows: planned.rows, links: planned.links, next: planned.next, asked: planned.asked },
        cleared: cleared.hidden, inHand });
      expect(stopsRead.stops > 20000 && stopsRead.numbers === stopsRead.stops, 'the stops of public transport are read when a card asks for them');
      expect(whole.title === 'By public transport' && whole.heads.join() === 'Getting there,Back to the start' && whole.stops.length === 2
        && names(whole.rows[0], whole.stops[0], startStops, 'start') && names(whole.rows[1], whole.stops[1], endStops, 'end'),
        `a route's card names the stop nearest to its start and the one nearest to its end, with what stops there and how far it is (${whole.stops.join(' / ')})`);
      expect(whole.links.join(' ') === `${SBB}?nach=${whole.stops[0]} ${SBB}?von=${whole.stops[1]}&nach=${whole.stops[0]}&suche=true`,
        'with SBB\'s timetable to the first, and from the second back to the first');
      expect(/crow flies/.test(whole.note) && /Federal Office of Transport/.test(whole.note), 'it says that the distances are as the crow flies, and whose the stops are');
      expect(!unseen.outOfSight || unseen.asked === 0, 'the timetable is not asked before the block is looked at');
      expect(first.asked.length === 1 && first.asked[0] === `${endStops.find((s) => s.name === whole.stops[1])?.number} ${startStops.find((s) => s.name === whole.stops[0])?.number} 4`,
        'once it is, the next connections from the stop at the end to the one at the start are asked for, once');
      expect(seen.next.length === 3 && seen.next.every((line, n) => new RegExp(`^(\\w{3} )?${first.leaves[n]} – \\d\\d:\\d\\d 39 min, (direct|1 change)$`).test(line)),
        `the next three that have not left are listed: when they leave and arrive, how long they take, how often one changes (${seen.next[0]})`);
      expect(/Timetable data: opentransportdata\.swiss/.test(seen.credit ?? ''), 'and the source of the timetable is named');
      expect(wayBack.stops.join('|') === [...whole.stops].reverse().join('|') && wayBack.asked.length === 2
        && wayBack.asked[1] === first.asked[0].split(' ').slice(0, 2).reverse().concat('4').join(' '), 'the way back gets there by the other stop, and back from the first');
      expect(again.next === 3 && again.asked === 2, 'an answer is kept: the way out again shows its connections without asking');
      const both = unanswered.stops.every(Boolean);
      expect(unanswered.heads.join() === 'Getting there,Back to the start' && rowFits(unanswered.rows[0], unanswered.stops[0], unanswered.expected[0], 'start')
        && rowFits(unanswered.rows[1], unanswered.stops[1], unanswered.expected[1], 'end') && unanswered.asked === (both ? 3 : 2),
        `a stage has the stops at its own two ends, or says where there is none, and asks about a way back that there is (${unanswered.rows.join(' / ')})`);
      expect(unanswered.next.length === 0 && unanswered.credit === null && unanswered.links.length === unanswered.stops.filter(Boolean).length && unanswered.status === '',
        'and without an answer the stops and the links stand alone, with no word about it');
      expect(round.heads.join() === 'Getting there and back' && round.stops.length === 1 && names(round.rows[0], round.stops[0], round.expected, 'start')
        && round.links.join() === `${SBB}?nach=${round.stops[0]}` && round.asked === unanswered.asked,
        `a round trip has one stop, to get there and back by, and asks for no connections (${round.stops[0]})`);
      expect(planned.heads.join() === 'Getting there,Back to the start' && names(planned.rows[0], planned.stops[0], planned.expected[0], 'start')
        && names(planned.rows[1], planned.stops[1], planned.expected[1], 'end')
        && planned.links.join(' ') === `${SBB}?nach=${planned.stops[0]} ${SBB}?von=${planned.stops[1]}&nach=${planned.stops[0]}&suche=true`,
        `a planned ${about.trip} has the same: to the stop nearest to where it starts, and back from the one nearest to where it ends (${planned.stops.join(' / ')})`);
      expect(planned.next.length === 3 && planned.asked === `${planned.expected[1].find((s) => s.name === planned.stops[1])?.number} ${planned.expected[0].find((s) => s.name === planned.stops[0])?.number} 4`,
        'with the next connections back');
      expect(cleared.hidden, 'and it goes when the plan is cleared');
      expect(!inHand.wider && inHand.next === 3, 'on a phone it is no wider than the screen');
    }

    // ---- the switch between modes: the other one opens on the same part of the map, with nothing carried over
    const two = await open(`${url}#map=10.5/46.62/8.42&mode=${id}&route=${about.route}`);
    const camera = (p) => p.evaluate(() => /map=[^&]*/.exec(location.hash)?.[0]);
    const before = await camera(two);
    await two.locator('#mode-switch button', { hasText: about.other }).click();
    await two.waitForFunction((wanted) => window.skiApp?.mode === wanted && skiApp.settled, about.otherId, { timeout: 120_000 });
    const switched = { mode: await two.evaluate(() => skiApp.mode), title: await two.evaluate(() => document.title), camera: await camera(two), address: await address(two),
      route: await two.evaluate(() => skiApp.state.route), routes: await two.locator('#routes tbody tr').count() };
    await two.close();
    print('The switch', { before, switched });
    expect(switched.mode === about.otherId && switched.title === MODES[about.otherId].title && switched.address === `mode=${about.otherId}`, 'the switch opens the other mode, and the address names it alone');
    expect(switched.camera === before && switched.route === null && switched.routes > 100, 'on the same part of the map, with its own list and no card');

    // ---- a second visit takes the files from the browser's own store
    const visitor = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block' });
    await visitor.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
    const firstVisit = await open(`${url}#mode=${id}`, { context: visitor, forecast: true });
    const fetchedFirst = await firstVisit.evaluate(() => Object.values(skiApp.arrived).filter((f) => !f.kept).length);
    await firstVisit.close();
    const secondVisit = await open(`${url}#mode=${id}`, { context: visitor, forecast: true });
    const second = await secondVisit.evaluate(async () => ({ kept: Object.values(skiApp.arrived).filter((f) => f.kept).length,
      held: (await (await caches.open('ski-data')).keys()).map((request) => new URL(request.url).pathname.split('/').at(-2)),
      routes: document.querySelectorAll('#routes tbody tr').length }));
    await secondVisit.close();
    await visitor.close();
    print('A second visit', { fetchedOnTheFirst: fetchedFirst, kept: second.kept, held: second.held.length, routes: second.routes });
    const files = about.wider ? 10 : 8;         // with the list of a wider network's regions and its edges, in a folder of their own
    expect(fetchedFirst === files && second.kept === files && second.held.length === files && second.held.every((folder) => folder === id || (about.wider && folder === 'trails'))
      && second.routes === counts.routes, 'a second visit takes every file from the browser, kept under the mode\'s folder');

    // ---- a phone held upright
    const phoneContext = await browser.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' });
    await phoneContext.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
    const phone = await phoneContext.newPage();
    watch(phone);
    await phone.goto(`${url}#mode=${id}`);
    await started(phone);
    const fits = () => phone.evaluate(() => {
      const view = document.querySelector('.view:not([hidden])'), panel = document.getElementById('panel');
      return { window: [innerWidth, innerHeight], view: [view.clientWidth, view.clientHeight],
        wider: document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth || view.scrollWidth > view.clientWidth,
        switch: [...document.querySelectorAll('#mode-switch button')].map((b) => Math.round(b.getBoundingClientRect().height)) };
    });
    const small = { list: await fits() };
    await phone.locator('#routes tbody tr').nth(1).tap();
    await phone.waitForFunction(() => document.querySelector('#card-chart svg') && !document.getElementById('card-gpx').hidden);
    small.card = await fits();
    small.name = await content(phone, '#card-name');
    await phone.screenshot({ path: join(shots, `${mode}-8-phone-card.png`) });
    await phone.locator('#tab-plan').tap();
    small.plan = { ...(await fits()), button: await content(phone, '#add-stop') };
    await phoneContext.close();
    print('A phone', small);
    expect(!small.list.wider && !small.card.wider && !small.plan.wider, 'on a phone nothing is wider than the screen: the list, a card, the plan');
    expect(small.list.view[1] >= 150 && small.list.switch.every((height) => height >= 34), 'the panel has room, and the switch is big enough for a finger');
    expect(/^Tap the map to set the start$/.test(small.plan.button.slice(1)), 'and the plan asks for a tap');
  }

  mode = 'all';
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
console.log(failed ? '\nRoutes walk-through FAILED' : '\nRoutes walk-through passed');
process.exit(failed ? 1 : 0);
