// Opens the three modes of signposted routes in headless Chrome, cycling, mountain bike
// and hiking, and walks through what they offer: the list of routes and its filter, a route's
// card with its stages, its heights and its GPX file, the way back, the colourings of the
// network, what the pointer finds on the map, the search, a ride or hike planned from A to B, the
// SQL console's examples, addresses that bring a card or a ride back, the forecast for a
// route, the switch between modes, a second visit, and a phone. In the hiking mode also
// the wider network of every trail: read by region as the map comes close, and hiked over.
// Prints what it saw, with how long the graph queries took, and saves screenshots.
//   node tests/walk/routes.mjs [screenshot folder] [mode ...]     all three modes, unless some are named
// The forecast is asked for once per mode; every other page is kept from Open-Meteo.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';

const shots = process.argv[2] ?? 'out';
const only = process.argv.slice(3);
await mkdir(shots, { recursive: true });

// What is particular to each mode. `route` is a national route with several stages, signposted both ways;
// `chips` the classes of route it can show; `timed`: the file says how long a stage takes;
// `colouring`: how the network is coloured to begin with; `examples`: how many the SQL console offers;
// `wider`: trips are planned over a wider network than the routes' own, read by region, of
// which `wider.one` is one way, `wider.over` what the plan says it runs over, `wider.at` a
// place with trails that no numbered route runs over.
const MODES = {
  cycling: { title: 'Swiss cycling routes', label: 'Cycling', other: 'Mountain bike', otherId: 'mtb', route: 1, technique: false,
    chips: 'All,National,Regional,Local', trip: 'ride', moving: 'riding', timed: false, colouring: 'class', examples: 7, wider: null,
    ride: { from: 'Andermatt', to: 'Brig', via: 'Sierre', km: [80, 95] } },
  mtb: { title: 'Swiss mountain bike routes', label: 'Mountain bike', other: 'Cycling', otherId: 'cycling', route: 1, technique: true,
    chips: 'All,National,Regional,Local', trip: 'ride', moving: 'riding', timed: false, colouring: 'class', examples: 7, wider: null,
    ride: { from: 'Davos', to: 'Arosa', via: 'Lenzerheide', km: [15, 40] } },
  hiking: { title: 'Swiss hiking routes', label: 'Hiking', other: 'Cycling', otherId: 'cycling', route: 1, technique: true,
    chips: 'All,National,Regional,Local,Barrier-free', trip: 'hike', moving: 'walking', timed: true, colouring: 'trail', examples: 8,
    wider: { one: 'signposted trail', over: /over every signposted hiking trail/, at: [8.04, 46.62] },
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
/** A page of its own, kept from Open-Meteo unless `forecast` is set; with `context`, one that shares that context's storage. */
async function open(address, { context = null, forecast = false } = {}) {
  const page = context ? await context.newPage() : await browser.newPage({ viewport: VIEWPORT, serviceWorkers: 'block' });
  if (!forecast) await page.route(/api\.open-meteo\.com/, (route) => route.abort('aborted'));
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
    expect(ride.clear === `Clear the ${about.trip}` && (about.wider ? about.wider.over.test(picking.intro) && about.wider.over.test(ride.note) : /along the routes as they are signposted/.test(picking.intro)),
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

    // ---- a hike over an alpine trail says what such a trail asks of whoever goes there
    if (about.wider) {
      const alpine = await page.evaluate(async () => {
        // one that runs nearly straight, so that no other way between its ends is shorter
        const [t] = await skiApp.sql(`
          SELECT ST_X(ST_StartPoint(geometry)) AS x0, ST_Y(ST_StartPoint(geometry)) AS y0, ST_X(ST_EndPoint(geometry)) AS x1, ST_Y(ST_EndPoint(geometry)) AS y1, round(length_m) AS length_m
          FROM trail WHERE category = 3 AND length_m > 500
          ORDER BY length_m / ST_Distance_Spheroid(ST_StartPoint(geometry), ST_EndPoint(geometry)) LIMIT 1`);
        const caution = () => document.getElementById('route-caution').hidden ? null : document.getElementById('route-caution').textContent;
        const seen = { length_m: t.length_m, onTheFirstHike: caution() };
        await skiApp.clearPlan();
        await skiApp.addStop(t.x0, t.y0);
        await skiApp.addStop(t.x1, t.y1);
        return { ...seen, result: document.getElementById('route-result').textContent, caution: caution(),
          categories: [...document.querySelectorAll('#route-cat-keys > span')].map((key) => key.textContent) };
      });
      print('A hike over an alpine trail', alpine);
      expect(alpine.onTheFirstHike === null && /^[\d.,]+ km of alpine trail\. .*experienced/.test(alpine.caution ?? '') && alpine.categories.some((key) => /^Alpine trail /.test(key)),
        'a hike over an alpine trail says what such a trail asks for; one over none says nothing');
    }

    // ---- the same ride from its address; a card from its address
    const again = await open(`${url}#${ride.address}`);
    await again.waitForFunction(() => !document.getElementById('route-gpx').hidden, null, { timeout: 30_000 });
    const restored = { stops: await again.evaluate(() => skiApp.state.stops.map((stop) => stop.label)), result: await content(again, '#route-result'), tab: await again.evaluate(() => skiApp.state.view) };
    await again.close();
    const linked = await open(`${url}#mode=${id}&route=${about.route}&stage=2&way=back&colour=surface`);
    await linked.waitForFunction(() => !document.getElementById('card-shown').hidden, null, { timeout: 30_000 });
    const fromLink = { route: await linked.evaluate(() => skiApp.state.route?.id), way: await content(linked, '#card-way'), shown: await content(linked, '#card-shown'),
      colouring: await linked.evaluate(() => skiApp.state.colouring), address: await address(linked) };
    await shot(linked, '6-from-address');
    await linked.close();
    print('Opened from addresses', { restored, fromLink });
    expect(restored.stops.join() === ride.stops.join() && restored.result === ride.result && restored.tab === 'plan', 'an address with stops brings the ride back');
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
