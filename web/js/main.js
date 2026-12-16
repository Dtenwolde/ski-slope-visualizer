// Swiss ski runs: the page. Every number and every shape on it comes out of a SQL query
// that DuckDB-WASM runs in this tab.
import { $, h, fmt, metres, degrees, debounce, collection, bounds, runTitle, locator, lit } from './util.js';
import { startDuckDB, sql, check, withFile } from './db.js';
import { ahead, file, arrived } from './files.js';
import { createMap, addLayers, applyMode, paintSun, setData, setVisible, pin, ink, MODES, DANGER, TOUCH, ACCENT } from './map.js';
import { sunPosition, swissClock, swissInstant, daylight, clock, sunShare, sunShareSql, sunClass, SUN_STEPS } from './sun.js';
import { lineChart } from './chart.js';
import { loadOverview, loadForecast, loadBulletin, createEmptyTables, markFrost, markDanger, dangerOn, sky } from './weather.js';
import { buildGraph, nearestNode, findRoute, findReach, heightsAlong, TIERS } from './route.js';
import { initConsole } from './console.js';
import { readState, writeState, hasCamera } from './url.js';
import { takeControl, keepLoaded, watchConnection } from './offline.js';

const PRESETS = [
  ['All downhill', 'downhill'],
  ['Black runs', "downhill AND colour = 'black'"],
  ['Steeper than 60 %', 'downhill AND steepest_100m_pct > 60'],
  ['Longer than 5 km', 'downhill AND length_m > 5000'],
  ['North-facing, above 2,500 m', "downhill AND facing = 'north' AND bottom_m >= 2500"],
  ['Lit at night', 'downhill AND lit'],
  ['Snowmaking', 'downhill AND snowmaking'],
  ['Cross-country', "list_contains(uses, 'nordic')"],
];
const STATS_HEAD = {
  difficulty: ['Difficulty', 'Runs', 'km', ['Steepest', 'Median over the runs of their steepest 100 m stretch']],
  steepness: ['Gradient', ['Runs', 'Runs with a stretch this steep'], 'km', 'Share'],
  facing: ['Runs face', 'Runs', 'km', 'Share'],
  sun: ['Sun', ['Runs', 'Runs with a stretch like this'], 'km', 'Share'],
};
const COMPASS = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
const DEFAULT_LAYERS = { lifts: true, snow: true, danger: false };
const VIEWS = ['areas', 'runs', 'route'];       // the panel shows one at a time

const state = {
  view: 'areas', where: 'downhill', mode: 'difficulty', area: null, run: null,
  stops: [], tier: 0, picking: false, graph: false,
  sun: null,                                   // { date, minutes }: the day and the Swiss time the sun colouring is for
  layers: { ...DEFAULT_LAYERS }, sort: { by: 'km', descending: true }, query: null,
};
const initial = readState();
const cameraGiven = hasCamera();

const map = createMap();
const mapLoaded = new Promise((resolve) => map.on('load', resolve));
const firstLine = (error) => String(error.message ?? error).split('\n')[0];
const CLICK = TOUCH ? 'Tap' : 'Click';

/** Moves the camera to a box, with room around it: less room on a small map, where fixed margins would not fit. */
function fitTo(box, { padding, ...options }) {
  const { clientWidth, clientHeight } = map.getContainer();
  map.fitBounds(box, { padding: Math.min(padding, Math.floor(Math.min(clientWidth, clientHeight) / 6)), ...options });
}

// ---------------------------------------------------------------- status and address
// The line under the search says what is being loaded and what went wrong, and is gone
// otherwise. How the engine did is told in the SQL console, for those who open it.
const messages = new Map();
function say(key, text, isError = false) {
  if (text) messages.set(key, { text, isError }); else messages.delete(key);
  const all = [...messages.values()];
  $('status').textContent = all.map((message) => message.text).join('\n');
  $('status').classList.toggle('error', all.some((message) => message.isError));
  $('status').hidden = !all.length;
}
const status = (text, isError = false) => say('main', text, isError);

const engineFacts = new Map();
function fact(key, text) {
  engineFacts.set(key, text);
  $('engine').textContent = `${[...engineFacts.values()].join(' · ')}.`;
}

/** Shows one of the panel's views. */
function showView(key) {
  if (!VIEWS.includes(key)) return;
  state.view = key;
  for (const name of VIEWS) {
    $(`view-${name}`).hidden = name !== key;
    $(`tab-${name}`).setAttribute('aria-selected', String(name === key));
  }
  if (key !== 'route' && state.picking) setPicking(false);   // a click on the map means a run again
  sync();
}

// What the panel points at on the map: a leg of the route, a ski area, a point along a run.
const hover = (features) => setData(map, 'hover', features && { type: 'FeatureCollection', features });
const mark = (kind, [lon, lat]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { kind } });

/** Kilometres by piste colour as one bar: [[colour, km]]. */
function pisteBar(box, parts) {
  box.replaceChildren(...parts.map(([colour, km]) => h('span', { style: `flex: ${km}; background: ${ink(colour)}` })));
  box.setAttribute('aria-label', parts.map(([colour, km]) => `${fmt(km, km < 10 ? 1 : 0)} km ${colour}`).join(', '));
  box.title = box.getAttribute('aria-label');
  box.hidden = !parts.length;
}

const place = (node) => `${node.lon.toFixed(5)},${node.lat.toFixed(5)}`;
function sync() {
  const layers = Object.keys(state.layers).filter((k) => state.layers[k]).join(',');
  writeState({
    // which tab, unless it is the one the rest of the address leads to anyway
    tab: state.view === 'areas' && !state.run && !state.stops.length ? null : state.view,
    area: state.area?.id,
    where: state.where === 'downhill' ? null : state.where,
    mode: state.mode === 'difficulty' ? null : state.mode,
    sun: state.mode === 'sun' ? `${state.sun.date}T${clock(state.sun.minutes)}` : null,
    run: state.run,
    stops: state.stops.map(place).join(';'),
    tier: state.stops.length ? TIERS[state.tier].key : null,
    layers: layers === 'lifts,snow' ? null : layers || 'none',
    sql: state.query,
  });
}

// ---------------------------------------------------------------- tables
// The first picture needs the downhill runs, the lifts and the ski areas, and those are
// read before it. Everything else is read behind it; what cannot go on without a table
// that is not there yet waits for it with `await late.stretches.need()`.
const FIRST_FILES = ['runs', 'lifts', 'ski_areas', 'snow_stations'];
const LATER_FILES = ['runs_other', 'run_segments', 'run_profile', 'nodes', 'hops'];
FIRST_FILES.forEach(ahead);                // on their way while the engine starts

/** Runs a statement on one of the data files: `statement` is given what to put after FROM. */
const read = async (name, statement) =>
  withFile(`${name}.parquet`, await file(name), (path) => sql(statement(`read_parquet('${path}')`)));

// What the forecast and the avalanche bulletin say about a run, once they have come in.
const WEATHER_COLUMNS = "'unknown' AS frost, NULL::INTEGER AS avalanche_level";
async function loadTables() {
  await read('runs', (from) => `CREATE TABLE runs AS SELECT *, ${WEATHER_COLUMNS} FROM ${from}`);
  await read('lifts', (from) => `CREATE TABLE lifts AS FROM ${from}`);
  await read('ski_areas', (from) => `CREATE TABLE ski_areas AS FROM ${from}`);
  await read('snow_stations', (from) => `CREATE TABLE snow_station AS FROM ${from}`);
  await createEmptyTables();
}

/**
 * A table read behind the first picture. `start` begins reading it, once (again after a
 * failure); `need` waits for it, and says what is being waited for if it is not there yet.
 */
function later(what, load) {
  let reading = null, there = false;
  const start = () => (reading ??= load().then(() => { there = true; }, (error) => { reading = null; throw error; }));
  const need = async () => {
    if (there) return;
    status(`Reading ${what}…`);
    try {
      await start();
    } finally {
      status('');
    }
  };
  return { start, need };
}

// The files carry no shape for a stretch of a run or for a hop along one, only where it
// begins and ends in millionths of the run's or the lift's line (scripts/derive.sql), and
// the shape is cut out of that line here. That takes two thirds off what is fetched.
const cut = (line, from, to) => `ST_LineSubstring(${line}, ${from} / 1e6, ${to} / 1e6)`;
const late = {
  // cross-country trails, sledging runs and the rest, into the table the downhill runs are in
  otherRuns: later('the trails and other runs', async () => {
    await read('runs_other', (from) => `INSERT INTO runs BY NAME SELECT *, ${WEATHER_COLUMNS} FROM ${from}`);
    await markFrost();
    await markDanger();
  }),
  stretches: later('the runs stretch by stretch', async () => {
    await late.otherRuns.start();          // stretches of every kind of run
    await read('run_segments', (from) => `
      CREATE TABLE run_segments AS
      SELECT s.* EXCLUDE (f0, f1), ${cut('r.geometry', 's.f0', 's.f1')} AS geometry
      FROM ${from} s JOIN runs r ON r.id = s.run_id`);
  }),
  // one row per height along a run, out of one list per run
  profiles: later('the heights along the runs', () => read('run_profile', (from) => `
    CREATE TABLE run_profile AS
    SELECT run_id, seq, round((seq - 1) * step_m, 1) AS distance_m, heights[seq] AS elevation_m
    FROM (SELECT run_id, step_m, heights, unnest(range(1, len(heights) + 1)) AS seq FROM ${from})`)),
  // where lifts and runs meet, and the hops between those places; a few steps on foot go straight
  places: later('where the lifts and runs meet', async () => {
    await read('nodes', (from) => `CREATE TABLE node AS FROM ${from}`);
    await read('hops', (from) => `
      CREATE TABLE hop AS
      SELECT h.* EXCLUDE (g0, g1),
             coalesce(CASE WHEN h.backwards THEN ST_Reverse(${cut('f.geometry', 'h.g0', 'h.g1')})
                           ELSE ${cut('f.geometry', 'h.g0', 'h.g1')} END,
                      ST_MakeLine(ST_Point(a.lon, a.lat), ST_Point(b.lon, b.lat))) AS geometry
      FROM ${from} h
      JOIN node a ON a.id = h.src
      JOIN node b ON b.id = h.dst
      LEFT JOIN (SELECT id, true AS run, geometry FROM runs WHERE downhill
                 UNION ALL SELECT id, false, geometry FROM lifts) f
             ON f.id = h.feature_id AND f.run = (h.kind = 'run') AND h.g0 IS NOT NULL
      ORDER BY h.id`);
  }),
  everything: later('the rest of the data', async () => {
    for (const key of ['otherRuns', 'stretches', 'profiles', 'places']) await late[key].start();
  }),
};
/**
 * The chips that show downhill runs only can be answered from the start. Any other
 * condition may be about any run, or about another table, and waits for all of them.
 */
const answerable = (where) => PRESETS.some(([, condition]) => condition === where && /^downhill\b/.test(condition));

// ---------------------------------------------------------------- runs on the map
const RUN_COLUMNS = `id, name, ref, described, colour, coalesce(facing, 'unknown') AS facing, faces, frost, ski_area, canton,
  length_m, top_m, bottom_m, vertical_m, avg_slope_pct, steepest_100m_pct, lit, snowmaking`;
const filtered = () => `(${state.where}\n)`;

async function drawRuns() {
  const started = performance.now();
  const rows = await sql(`SELECT ${RUN_COLUMNS}, ST_AsGeoJSON(geometry) AS shape FROM runs WHERE ${filtered()}`);
  setData(map, 'runs', collection(rows));
  return { count: rows.length, ms: performance.now() - started };
}

let segmentsDrawnFor = null;
/** The runs cut into stretches of one steepness class: read only when a colouring that goes by stretch is on. */
async function drawSegments() {
  if (segmentsDrawnFor === state.where) return;
  await late.stretches.need();
  status('Drawing the runs stretch by stretch…');
  const rows = await sql(`
    SELECT run_id, steepness, slope_pct, aspect_deg, to_m - from_m AS length_m, ST_AsGeoJSON(geometry) AS shape
    FROM run_segments
    WHERE run_id IN (SELECT id FROM runs WHERE ${filtered()})`);
  setData(map, 'segments', collection(rows));
  segmentsDrawnFor = state.where;
}

async function drawLifts() {
  setData(map, 'lifts', collection(await sql(`
    SELECT name, lift_type, ST_AsGeoJSON(geometry) AS shape
    FROM lifts
    -- most funiculars and railways in the data serve towns; keep those that belong to a ski area
    WHERE status = 'operating' AND (lift_type NOT IN ('funicular', 'railway') OR ski_area_id IS NOT NULL)`)));
}

/** The table under "Runs in view": DuckDB aggregates what the map's box holds. It is the map's legend too. */
async function drawStats() {
  const b = map.getBounds();
  const box = `ST_MakeEnvelope(${b.getWest()}, ${b.getSouth()}, ${b.getEast()}, ${b.getNorth()})`;
  const mode = MODES[state.mode];
  const started = performance.now();
  // By stretch: its steepness class, or the class of how the sun strikes it at the chosen time.
  const share = state.mode === 'sun' ? sunShareSql(sunAt()) : null;
  const key = share ? SUN_STEPS.map((step) => `(${share} >= ${step})::INTEGER`).join(' + ') : 'steepness';
  if (mode.bySegment) await late.stretches.need();
  const rows = mode.bySegment
    ? await sql(`
        SELECT ${key} AS key, count(DISTINCT run_id) AS runs, sum(to_m - from_m) / 1000 AS km, NULL AS steepest
        FROM run_segments
        WHERE run_id IN (SELECT id FROM runs WHERE ${filtered()}) AND ST_Intersects(geometry, ${box})
        GROUP BY 1`)
    : await sql(`
        SELECT ${state.mode === 'facing' ? "coalesce(facing, 'unknown')" : mode.property} AS key,
               count(*) AS runs, coalesce(sum(length_m), 0) / 1000 AS km, median(steepest_100m_pct) AS steepest
        FROM runs
        WHERE ${filtered()} AND ST_Intersects(geometry, ${box})
        GROUP BY 1`);
  const ms = performance.now() - started;

  const table = $('stats');
  table.tHead.rows[0].replaceChildren(...STATS_HEAD[state.mode].map((head) =>
    Array.isArray(head) ? h('th', { title: head[1] }, head[0]) : h('th', {}, head)));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const totalKm = rows.reduce((total, r) => total + r.km, 0);
  const body = table.tBodies[0];
  body.replaceChildren();
  let runs = 0;
  for (const klass of mode.classes) {
    const r = byKey.get(klass.key);
    if (!r) continue;
    runs += r.runs;
    const key = h('span', { class: klass.dashed ? 'key dashed' : 'key', style: `border-top-color: ${klass.colour}` });
    body.append(h('tr', {},
      h('td', {}, key, klass.label),
      h('td', {}, fmt(r.runs)),
      h('td', {}, fmt(r.km, 1)),
      h('td', {}, state.mode === 'difficulty'
        ? (r.steepest == null ? '–' : `${fmt(r.steepest)} %`)
        : `${fmt(100 * r.km / totalKm)} %`)));
  }
  table.tFoot.replaceChildren(h('tr', {},
    h('td', {}, rows.length ? 'All' : 'No runs in view'),
    h('td', {}, rows.length && !mode.bySegment ? fmt(runs) : ''),
    h('td', {}, rows.length ? fmt(totalKm, 1) : ''),
    h('td', {})));
  return ms;
}

async function refresh() {
  try {
    if (!answerable(state.where)) await late.everything.need();
    const { count, ms } = await drawRuns();
    if (MODES[state.mode].bySegment) await drawSegments();
    const statsMs = await drawStats();
    fact('runs', `${fmt(count)} runs drawn in ${fmt(ms)} ms, runs in view counted in ${fmt(statsMs)} ms`);
    status('');
  } catch (error) {
    status(firstLine(error), true);
  }
}

/**
 * The chips under "Show"; the one in force is pressed. A condition that is none of them
 * (from a link, or from skiApp.applyWhere) gets a chip of its own.
 */
function drawPresets() {
  const chip = (label, condition, title) => h('button', { type: 'button', title, 'aria-pressed': String(condition === state.where),
    onclick: () => applyWhere(condition) }, label);
  const chips = PRESETS.map(([label, condition]) => chip(label, condition));
  if (!PRESETS.some(([, condition]) => condition === state.where)) chips.push(chip('Custom filter', state.where, state.where));
  $('presets').replaceChildren(...chips);
}

/** Shows the runs that meet a condition: any SQL condition on the runs table. */
async function applyWhere(condition) {
  const text = String(condition ?? '').trim() || 'true';
  try {
    if (!answerable(text)) await late.everything.need();
    await check(`SELECT 1 FROM runs WHERE (${text}\n)`);   // one statement, and a valid condition
  } catch (error) {
    status(firstLine(error), true);
    return false;
  }
  state.where = text;
  drawPresets();
  await refresh();
  sync();
  return true;
}

function drawModeNote() {
  $('mode-note').textContent = MODES[state.mode].note;
  $('mode-note').hidden = !MODES[state.mode].note;
}

async function setMode(key) {
  if (!MODES[key]) return;
  state.mode = key;
  for (const button of $('modes').children) button.setAttribute('aria-checked', String(button.dataset.mode === key));
  drawModeNote();
  $('sun-controls').hidden = key !== 'sun';
  try {
    if (MODES[key].bySegment) await drawSegments();
    if (key === 'sun') state.sun ??= sunNow();
    applyMode(map, key, key === 'sun' ? drawSun() : null);
    const ms = await drawStats();
    fact('runs', `runs in view counted by ${MODES[key].label.toLowerCase()} in ${fmt(ms)} ms`);
    status('');
  } catch (error) {
    status(firstLine(error), true);
  }
  sync();
}

// ---------------------------------------------------------------- the sun
const compass = (degrees) => Object.values(COMPASS)[Math.round(degrees / 45) % 8];
/** Where the sun stands at the chosen time, seen from the middle of the map. */
function sunAt() {
  const centre = map.getCenter();
  return sunPosition(swissInstant(state.sun.date, state.sun.minutes), centre.lat, centre.lng);
}
/** Today at the time it is in Switzerland, to the quarter of an hour. In the dark: the middle of the day. */
function sunNow() {
  const now = swissClock(), centre = map.getCenter();
  const day = daylight(now.date, centre.lat, centre.lng);
  const minutes = Math.round(now.minutes / 15) * 15;
  const dark = day && (minutes < day.rise || minutes > day.set);
  return { date: now.date, minutes: dark ? Math.round((day.rise + day.set) / 30) * 15 : minutes };
}
/** The day, the slider from sunrise to sunset, and the line that says where the sun stands. */
function drawSun() {
  const centre = map.getCenter();
  const day = daylight(state.sun.date, centre.lat, centre.lng) ?? { rise: 0, set: 1425 };
  state.sun.minutes = Math.max(day.rise, Math.min(state.sun.minutes, day.set));
  const slider = $('sun-time');
  slider.min = day.rise; slider.max = day.set; slider.value = state.sun.minutes;
  $('sun-date').value = state.sun.date;
  const sun = sunAt();
  $('sun-said').textContent = `${clock(state.sun.minutes)}: the sun stands ${fmt(sun.elevation)}° above the horizon, in the ${compass(sun.azimuth)}.`;
  return sun;
}
/** Moves the sun colouring to another day or time of day (minutes of the Swiss day). */
async function setSun({ date = state.sun?.date, minutes = state.sun?.minutes } = {}) {
  const fallback = sunNow();
  state.sun = { date: date ?? fallback.date, minutes: Math.round((minutes ?? fallback.minutes) / 15) * 15 };
  const sun = drawSun();
  if (state.mode === 'sun') {
    paintSun(map, sun);
    await drawStats().catch((error) => status(firstLine(error), true));
  }
  sync();
}

// ---------------------------------------------------------------- one run
const classOf = (mode, key) => MODES[mode].classes.find((c) => c.key === key) ?? MODES[mode].classes.at(-1);

async function showRun(p) {
  state.run = p.id;
  $('run').hidden = false;
  $('run-hint').hidden = true;
  $('run-name').textContent = runTitle(p);
  showView('runs');
  $('view-runs').scrollTop = 0;
  const piste = classOf('difficulty', p.colour);
  const frost = { above: 'above the freezing level right now', below: 'below the freezing level right now', crossing: 'crosses the freezing level right now' }[p.frost];
  const facts = [
    ['Difficulty', piste.label],
    ['Ski area', p.ski_area ? `${p.ski_area} (${p.canton})` : p.canton],
    ['Length', p.length_m == null ? null : metres(p.length_m)],
    ['Vertical', p.vertical_m == null ? null : `${fmt(p.vertical_m)} m, from ${fmt(p.top_m)} m to ${fmt(p.bottom_m)} m`],
    ['Gradient', p.avg_slope_pct == null ? null : `${fmt(p.avg_slope_pct)} % on average, ${fmt(p.steepest_100m_pct)} % over the steepest 100 m`],
    ['Faces', COMPASS[p.faces] ?? null],
    ['Air', frost ?? null],
    ['Also', [p.lit && 'lit at night', p.snowmaking && 'snowmaking'].filter(Boolean).join(', ') || null],
  ];
  $('run-facts').replaceChildren(...facts.filter(([, value]) => value)
    .flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]));
  map.setFilter('run-selected', ['==', ['get', 'id'], p.id]);
  sync();
  drawRunDanger().catch(() => {});

  try {
    await late.profiles.need();
  } catch (error) {
    status(firstLine(error), true);       // the card stays, without the chart
    return;
  }
  const [profile, [line]] = await Promise.all([
    sql('SELECT distance_m AS x, elevation_m AS y FROM run_profile WHERE run_id = ? ORDER BY seq', [p.id]),
    sql('SELECT ST_AsGeoJSON(geometry) AS shape FROM runs WHERE id = ?', [p.id]),
  ]);
  if (state.run !== p.id) return;
  const points = profile.map((point, i) => {
    const a = profile[Math.max(i - 1, 0)], b = profile[Math.min(i + 1, profile.length - 1)];
    return { ...point, slope: b.x > a.x ? 100 * Math.abs(a.y - b.y) / (b.x - a.x) : 0 };
  });
  const total = points.at(-1)?.x ?? 0;
  // The profile follows the run's line, so a distance on the chart is a place on the map.
  const shape = line?.shape ? JSON.parse(line.shape) : null;
  const along = shape?.type === 'LineString' && total > 0 ? locator(shape.coordinates) : null;
  lineChart($('chart'), {
    points, colour: piste.colour, wash: true, height: 160,
    onPoint: along && ((point) => hover(point && [mark('dot', along(point.x / total))])),
    xTicks: [{ x: 0, label: '0', anchor: 'start' }, { x: total, label: metres(total), anchor: 'end' }],
    read: (point) => [`${fmt(point.y)} m`, `${metres(point.x)} along the run, ${fmt(point.slope)} % here`],
    aria: points.length ? `Elevation along the run, from ${fmt(points[0].y)} m to ${fmt(points.at(-1).y)} m over ${metres(total)}.` : '',
  });
  $('profile-table').tBodies[0].replaceChildren(...points.map((point) =>
    h('tr', {}, h('td', {}, `${fmt(point.x)} m`), h('td', {}, `${fmt(point.y)} m`), h('td', {}, `${fmt(point.slope)} %`))));
}

const DANGER_SOURCE = () => h('a', { href: 'https://www.slf.ch', target: '_blank', rel: 'noopener' }, 'SLF bulletin');
const UNPATROLLED = 'An itinerary is neither groomed nor patrolled: check that it is open before you set off.';
/**
 * On an itinerary's card: what today's avalanche bulletin says for where it lies. From
 * level 3 it comes with a warning, if the run reaches the heights the level is given for.
 */
async function drawRunDanger() {
  const box = $('run-danger'), id = state.run;
  const [run] = id ? await sql('SELECT colour FROM runs WHERE id = ?', [id]) : [];
  const found = run?.colour === 'yellow' ? await dangerOn(id) : null;
  if (state.run !== id) return;
  const danger = found && DANGER.find((d) => d.level === found.level);
  box.hidden = !danger;
  if (!danger) { box.replaceChildren(); return; }
  const warned = found.reaches && found.level >= 3;
  box.classList.toggle('warned', warned);
  box.replaceChildren(
    h('span', { class: 'swatch', style: `background: ${danger.colour}` }),
    h('b', {}, `Avalanche danger level ${danger.level} of 5, ${danger.name},`),
    ` in ${found.region}${found.valid_until ? ` until ${swissTime(found.valid_until, { hour: '2-digit', minute: '2-digit' })}` : ''}. `,
    found.core ? `${found.core} ` : '',
    found.reaches ? '' : 'This run does not reach those heights. ',
    warned ? `${UNPATROLLED} ` : '',
    DANGER_SOURCE());
}

function closeRun() {
  state.run = null;
  $('run-danger').hidden = true;
  $('run').hidden = true;
  $('run-hint').hidden = false;
  map.setFilter('run-selected', ['==', ['get', 'id'], '']);
  hover();
  sync();
}

async function showRunById(id, { fit = true } = {}) {
  const find = () => sql(`
    SELECT ${RUN_COLUMNS}, ST_XMin(geometry) AS w, ST_YMin(geometry) AS s, ST_XMax(geometry) AS e, ST_YMax(geometry) AS n
    FROM runs WHERE id = ?`, [id]);
  let [run] = await find();
  if (!run) {                              // not a downhill run: a trail, perhaps, which may still be on its way
    await late.otherRuns.need().catch(() => {});
    [run] = await find();
  }
  if (!run) return false;
  if (fit) fitTo([[run.w, run.s], [run.e, run.n]], { padding: 120, maxZoom: 14.5, pitch: 50 });
  await showRun(run);
  return true;
}

// ---------------------------------------------------------------- ski areas
const SORTS = { name: 'a.name', km: 'a.downhill_km', snow_next_cm: 'w.snow_next_cm', snow_depth_cm: 'a.snow_depth_cm' };

async function drawAreas() {
  const { by, descending } = state.sort;
  const rows = await sql(`
    SELECT a.id, a.name, a.canton, a.also_in, a.lon, a.lat, a.downhill_km AS km, a.snow_depth_cm, w.snow_next_cm
    FROM ski_areas a
    LEFT JOIN area_weather w ON w.ski_area_id = a.id
    WHERE a.downhill_km >= 10 AND a.name IS NOT NULL
    ORDER BY ${SORTS[by]} ${descending ? 'DESC' : 'ASC'} NULLS LAST, a.downhill_km DESC`);
  for (const th of $('areas').tHead.rows[0].cells) {
    if (th.dataset.sort === by) th.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
  }
  const cm = (value) => value == null ? '' : fmt(value);
  $('areas').tBodies[0].replaceChildren(...rows.map((r) => {
    const open = () => selectArea(r.id);
    const point = () => hover([mark('ring', [r.lon, r.lat])]);     // where it is, on the map
    return h('tr', { tabindex: 0, onclick: open, onkeydown: (event) => { if (event.key === 'Enter') open(); },
                     onmouseenter: point, onmouseleave: () => hover(), onfocus: point, onblur: () => hover() },
      h('td', { title: r.name }, r.name, ' ', h('small', {}, [r.canton, r.also_in].filter(Boolean).join(' · '))),
      h('td', {}, fmt(r.km)),
      h('td', {}, cm(r.snow_next_cm)),
      h('td', {}, cm(r.snow_depth_cm)));
  }));
}

async function drawSnowCircles() {
  const rows = await sql(`
    SELECT a.id, a.name, w.snow_next_cm, w.snow_past_cm,
           ST_AsGeoJSON(ST_Point(a.lon, a.lat)) AS shape
    FROM ski_areas a JOIN area_weather w ON w.ski_area_id = a.id`);
  setData(map, 'snow', collection(rows));
}

/** A wall-clock time as the forecast gives it (Swiss time, no zone), and a true instant in Swiss time. */
const when = (time, options) => new Date(`${time}Z`).toLocaleString('en-GB', { timeZone: 'UTC', ...options });
const swissTime = (instant, options) => new Date(instant).toLocaleString('en-GB', { timeZone: 'Europe/Zurich', ...options });
const range = (lo, hi) => lo == null ? '–' : `${fmt(lo)} to ${fmt(hi)}`.replaceAll('-', '−');

async function selectArea(id, { fly = true } = {}) {
  const [area] = await sql(`
    SELECT a.id, a.name, a.canton, a.also_in, a.downhill_km_swiss, a.lon, a.lat, a.top_m, a.bottom_m, a.lifts, a.downhill_km,
           a.blue_km, a.red_km, a.black_km, a.yellow_km, a.website,
           a.snow_station, a.snow_station_m, a.snow_station_km, a.snow_depth_cm, a.new_snow_cm,
           strftime(a.snow_measured_on, '%-d %B') AS snow_on,
           w.snow_past_cm, w.snow_next_cm,
           d.level AS danger_level, d.danger, d.region AS danger_region, d.valid_until AS danger_until
    FROM ski_areas a
    LEFT JOIN area_weather w ON w.ski_area_id = a.id
    LEFT JOIN area_danger d ON d.ski_area_id = a.id
    WHERE a.id = ?`, [id]);
  if (!area) return false;
  state.area = area;
  hover();
  $('area-list').hidden = true;
  $('area-card').hidden = false;
  showView('areas');
  $('view-areas').scrollTop = 0;
  const where = [area.canton, area.also_in].filter(Boolean).join(', ');      // its canton, and the country across the border
  $('area-name').textContent = where ? `${area.name} (${where})` : area.name;
  if (fly) map.flyTo({ center: [area.lon, area.lat], zoom: 12.3, pitch: 55 });
  sync();

  const pistes = [['blue', area.blue_km], ['red', area.red_km], ['black', area.black_km], ['yellow', area.yellow_km]]
    .filter(([, km]) => km > 0);
  pisteBar($('area-bar'), pistes);

  const facts = [
    ['Runs', `${fmt(area.downhill_km)} km downhill: ${pistes.map(([colour, km]) => `${fmt(km)} ${colour}`).join(', ')}`
      + (area.also_in ? `; ${fmt(area.downhill_km_swiss)} km of them in Switzerland` : '')],
    ['Lifts', area.lifts ? `${fmt(area.lifts)}, between ${fmt(area.bottom_m)} m and ${fmt(area.top_m)} m` : null],
    ['Snow depth', area.snow_depth_cm == null
      ? 'No SLF station within 15 km'
      : `${fmt(area.snow_depth_cm)} cm at ${area.snow_station} (${fmt(area.snow_station_m)} m, ${fmt(area.snow_station_km, 1)} km away), measured on ${area.snow_on}`
        + (area.new_snow_cm > 0 ? `; ${fmt(area.new_snow_cm)} cm of it new that day` : '')],
  ];
  const list = $('area-facts');
  list.replaceChildren(...facts.filter(([, value]) => value).flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]));
  const danger = DANGER.find((d) => d.level === area.danger_level);
  if (danger) {
    list.append(h('dt', {}, 'Avalanches'), h('dd', {},
      h('span', { class: 'swatch', style: `background: ${danger.colour}` }),
      `Level ${danger.level} of 5, ${danger.name}, in ${area.danger_region}`
        + (area.danger_until ? `, until ${swissTime(area.danger_until, { hour: '2-digit', minute: '2-digit' })}. ` : '. '),
      h('a', { href: 'https://www.slf.ch', target: '_blank', rel: 'noopener' }, 'SLF bulletin')));
  }
  let site = null;
  try { site = new URL(area.website); } catch { /* none, or not an address */ }
  if (site && /^https?:$/.test(site.protocol)) {
    list.append(h('dt', {}, 'Website'), h('dd', {}, h('a', { href: site.href, target: '_blank', rel: 'noopener' }, site.hostname)));
  }
  $('frost-chart').replaceChildren();
  $('forecast').tBodies[0].replaceChildren();
  $('frost-table').tBodies[0].replaceChildren();

  const waiting = (text) => { $('forecast-note').textContent = text; $('forecast-note').hidden = !text; };
  if (area.top_m == null) { waiting('No forecast: no height is known for this area.'); return true; }
  waiting('Asking Open-Meteo…');
  try {
    const forecast = await loadForecast(area);
    if (state.area?.id !== area.id) return true;
    drawForecast(area, forecast);
    waiting('');
  } catch (error) {
    waiting(`No forecast: ${firstLine(error)}`);
  }
  return true;
}

function drawForecast(area, forecast) {
  const { hours, days, top, base } = forecast;

  const refs = [{ y: top, label: `top, ${fmt(top)} m` }];
  if (base < top) refs.push({ y: base, label: `base, ${fmt(base)} m` });
  const midnights = hours.filter((hour) => hour.time.endsWith('T00:00'));
  lineChart($('frost-chart'), {
    points: hours.map((hour) => ({ ...hour, y: hour.level })),
    colour: '#257de0', refs,
    xTicks: [{ x: hours[0]?.x, label: 'now', anchor: 'start' },
      // a day's name sits at its midnight; one too close to "now" would run into it
      ...midnights.filter((hour) => hour.x - hours[0].x >= 16).map((hour) => ({ x: hour.x, label: when(hour.time, { weekday: 'short' }) }))],
    read: (hour) => [`${fmt(hour.level)} m`,
      `${when(hour.time, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · top ${degrees(hour.top)}, base ${degrees(hour.base)}`],
    aria: `Height of the freezing level at ${area.name} over the next five days, against the top at ${fmt(top)} m and the base at ${fmt(base)} m.`,
  });
  $('forecast').tBodies[0].replaceChildren(...days.map((day) => h('tr', {},
    h('td', {}, when(`${day.date}T00:00`, { weekday: 'short', day: 'numeric' })),
    h('td', {}, sky(day.code)),
    h('td', {}, day.snow ? fmt(day.snow, day.snow < 10 ? 1 : 0) : '–'),
    h('td', {}, range(day.topMin, day.topMax)),
    h('td', {}, range(day.baseMin, day.baseMax)),
    h('td', {}, fmt(day.gusts)))));
  $('frost-table').tBodies[0].replaceChildren(...hours.map((hour) => h('tr', {},
    h('td', {}, when(hour.time, { weekday: 'short', hour: '2-digit', minute: '2-digit' })),
    h('td', {}, `${fmt(hour.level)} m`), h('td', {}, degrees(hour.top)), h('td', {}, degrees(hour.base)))));
}

function closeArea() {
  state.area = null;
  $('area-card').hidden = true;
  $('area-list').hidden = false;
  sync();
}

// ---------------------------------------------------------------- weather
async function startWeather() {
  try {
    const overview = await loadOverview();
    fact('weather', `forecast for ${overview.areas} ski areas as of ${when(overview.at, { hour: '2-digit', minute: '2-digit' })}`);
    await Promise.all([drawAreas(), drawSnowCircles()]);
    await refresh();                       // the runs now know where they lie against 0 °C
    // Without a connection the forecast is the last one this device was given: say how old it is.
    const now = swissClock(), age = (Date.parse(`${now.date}T00:00Z`) - Date.parse(`${overview.at}Z`)) / 60_000 + now.minutes;
    say('weather', age > 180
      ? `The forecast is from ${when(overview.at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: no newer one could be fetched.`
      : '');
  } catch (error) {
    say('weather', `No forecast: ${firstLine(error)}`, true);
  }
  try {
    const bulletin = await loadBulletin();
    setData(map, 'danger', bulletin.collection);
    // the itineraries now know their danger level: on the card that is open, on the route that is shown
    await drawRunDanger();
    if (routed?.parts.some((part) => part.found && part.hops.some((hop) => hop.colour === 'yellow'))) await updateRoute();
    $('layers-note').textContent = bulletin.until
      ? `SLF bulletin, valid until ${swissTime(bulletin.until, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.`
      : 'SLF bulletin.';
    fact('bulletin', `avalanche bulletin for ${bulletin.regions} regions`);
  } catch (error) {
    $('layers-note').textContent = `No avalanche bulletin: ${firstLine(error)}`;
  }
}

// ---------------------------------------------------------------- route
const MAX_STOPS = 8;
const letter = (i) => String.fromCharCode(65 + i);
const pins = [];
let stationsLoaded = false;

/** The button under the stops: what the next click on it, or on the map, does. */
function drawAddStop() {
  const count = state.stops.length;
  const button = $('add-stop');
  button.firstElementChild.textContent = letter(count);
  button.lastElementChild.textContent = state.picking
    ? `${CLICK} the map to set ${['the start', 'the end'][count] ?? 'the next stop'}`
    : ['Add a start', 'Add an end'][count] ?? 'Add another stop';
  button.classList.toggle('active', state.picking);
  button.hidden = count >= MAX_STOPS;
  $('from-here').hidden = count > 0 || !('geolocation' in navigator);
}

/** While picking, a click on the map adds a stop. */
async function setPicking(on) {
  state.picking = on;
  $('map').classList.toggle('picking', on);
  drawAddStop();
  if (on && !stationsLoaded) {
    try {
      await late.places.need();
      setData(map, 'stations', collection(await sql(`
        SELECT label, ST_AsGeoJSON(ST_Point(lon, lat)) AS shape FROM node WHERE label LIKE '%station)'`)));
      stationsLoaded = true;
    } catch (error) {
      status(firstLine(error), true);
    }
  }
  setVisible(map, 'stations', on);
}

function drawStops() {
  const count = state.stops.length;
  $('stops').replaceChildren(...state.stops.map((node, i) => h('li', {},
    h('b', {}, letter(i)), h('span', {}, node.label),
    h('button', { type: 'button', title: 'Take this stop out', 'aria-label': `Take stop ${letter(i)} out`, onclick: () => removeStop(i) }, '×'))));
  state.stops.forEach((node, i) => {
    pins[i] ??= pin(map, letter(i), (lon, lat) => placeStop(i, lon, lat));
    pins[i].show(node.lon, node.lat);
  });
  pins.slice(count).forEach((marker) => marker.hide());
  drawAddStop();
  $('route-clear').hidden = count === 0;
  if (count) $('tab-route').dataset.count = count; else delete $('tab-route').dataset.count;
}

/** Puts stop `index` at the place nearest to a point. An index one past the last stop adds one. */
async function placeStop(index, lon, lat, { fit = false, far = 'No lift or run within 400 m of that point.' } = {}) {
  showView('route');
  let node;
  try {
    await late.places.need();
    node = await nearestNode(lon, lat);
  } catch (error) {
    $('route-result').textContent = firstLine(error);
    return;
  }
  if (!node) {
    $('route-result').textContent = far;
    drawStops();                           // a dragged pin goes back to where it was
    return;
  }
  state.stops[index] = node;
  drawStops();
  await setPicking(state.picking && state.stops.length === 1);   // after the start, the next click is the end
  await updateRoute({ fit });
}
const addStop = (lon, lat, options) => placeStop(state.stops.length, lon, lat, options);

/** The start at the lift or run nearest to the device. The position goes no further than this tab. */
function startFromHere() {
  const result = $('route-result');
  result.textContent = 'Asking your device where you are…';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    result.textContent = '';
    await setPicking(true);                                // the next click on the map sets the end
    await placeStop(0, coords.longitude, coords.latitude, { far: 'You are not within 400 m of a lift or a run on this map.' });
    const [start] = state.stops;
    if (start) map.easeTo({ center: [start.lon, start.lat], zoom: Math.max(map.getZoom(), 13) });
  }, (error) => {
    result.textContent = error.code === 1                  // PERMISSION_DENIED
      ? 'This page may not see where you are. Allow it in the browser to start from there.'
      : 'Your device could not tell where it is.';
  }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 });
}

function removeStop(index) {
  state.stops.splice(index, 1);
  drawStops();
  updateRoute();
}

function clearRoute() {
  state.stops = [];
  drawStops();
  setPicking(false);
  updateRoute();
}

const liftKind = (leg) => (leg.lift_type ?? 'lift').replaceAll('_', ' ');
const liftName = (leg) => leg.name ?? (leg.lift_type === 'railway' ? 'Train' : 'Lift');
// How far a leg rises or falls, when that is more than a few metres.
const rise = (leg) => leg.up_m >= 10 ? `, ${fmt(leg.up_m)} m up` : '';
const fall = (leg) => leg.down_m >= 10 ? `, ${fmt(leg.down_m)} m down` : '';
const LEG = {
  lift: (leg) => [`↑ ${liftName(leg)}`, `${liftKind(leg)}, ${metres(leg.length_m)}${rise(leg)}`],
  'ride down': (leg) => [`↓ ${liftName(leg)}`, `ride the ${liftKind(leg)} down, ${metres(leg.length_m)}${fall(leg)}`],
  run: (leg) => [runTitle(leg), `${classOf('difficulty', leg.colour).label.split(' · ')[0].toLowerCase()} run, ${metres(leg.length_m)}${fall(leg)}`],
  walk: (leg) => ['On foot', metres(leg.length_m)],
};
/** One step of the route. Pointing at it shows its stretch on the map. */
const legItem = (leg) => {
  const [title, detail] = LEG[leg.kind](leg);
  const key = leg.kind === 'run'
    ? h('span', { class: leg.colour === 'yellow' ? 'key dashed' : 'key', style: `border-top-color: ${classOf('difficulty', leg.colour).colour}` })
    : null;
  const point = () => hover(leg.shapes.filter(Boolean).map((shape) => ({ type: 'Feature', geometry: JSON.parse(shape), properties: { kind: 'leg' } })));
  return h('li', { tabindex: 0, onmouseenter: point, onmouseleave: () => hover(), onfocus: point, onblur: () => hover() },
    key, title, ' ', h('small', {}, `${detail}, ${spell(leg.seconds)}${leg.danger ? `, avalanche danger level ${leg.danger}` : ''}`));
};
const isRun = (leg) => leg.kind === 'run';
const isLift = (leg) => leg.kind === 'lift' || leg.kind === 'ride down';
const length = (legs, keep = () => true) => legs.filter(keep).reduce((sum, leg) => sum + leg.length_m, 0);
const seconds = (legs) => legs.reduce((sum, leg) => sum + leg.seconds, 0);
const skiedDown = (legs) => legs.filter(isRun).reduce((sum, leg) => sum + leg.down_m, 0);
// What a route has of skiing, for its one line: nothing where it is lifts only.
const skiing = (legs) => legs.some(isRun)
  ? `${metres(length(legs, isRun))} and ${fmt(skiedDown(legs))} m down on skis, ` : 'no skiing, ';
/** A rough time in words: "25 min", "1 h 05". */
const spell = (s) => {
  const minutes = Math.max(1, Math.round(s / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
};

let routed = null;        // the route on the map, { stops, parts }, for the GPX file
const xml = (text) => String(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The height at `m` metres along a hop, from its list of [metres, height]. */
function heightAt(points, m) {
  let i = 1;
  while (i < points.length - 1 && points[i][0] < m) i++;
  const [m0, z0] = points[i - 1], [m1, z1] = points[i];
  if (z0 == null || z1 == null) return null;
  return z0 + (z1 - z0) * Math.max(0, Math.min(1, (m - m0) / ((m1 - m0) || 1)));
}
/** How far along its line each corner of a line lies, from 0 to 1. */
function shares(coordinates) {
  const squeeze = Math.cos(coordinates[0][1] * Math.PI / 180);
  const run = [0];
  for (let i = 1; i < coordinates.length; i++) {
    run.push(run[i - 1] + Math.hypot((coordinates[i][0] - coordinates[i - 1][0]) * squeeze, coordinates[i][1] - coordinates[i - 1][1]));
  }
  return run.map((d) => d / (run.at(-1) || 1));
}

/**
 * The route on the map as GPX: a waypoint per stop and a track per part, for a watch or a
 * map app. Every point has its height, where the page knows the heights.
 */
function gpx() {
  if (!routed) return null;
  const { stops, parts } = routed;
  const ele = (z) => z == null ? '' : `<ele>${z.toFixed(0)}</ele>`;
  const at = ([lon, lat]) => `lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"`;
  const tracks = parts.map((part, i) => {
    if (!part.found) return null;
    const points = [];
    part.hops.forEach((hop, h) => {
      const line = hop.shape ? JSON.parse(hop.shape) : null;
      if (line?.type !== 'LineString') return;
      const along = shares(line.coordinates);
      line.coordinates.forEach(([lon, lat], c) => {
        const last = points.at(-1);
        if (last && last[0] === lon && last[1] === lat) return;                           // hops share their ends
        points.push([lon, lat, part.heights ? heightAt(part.heights[h], along[c] * hop.length_m) : null]);
      });
    });
    return [`  <trk><name>${xml(`${stops[i].label} to ${stops[i + 1].label}`)}</name><trkseg>`,
      ...points.map((point) => `    <trkpt ${at(point)}>${ele(point[2])}</trkpt>`), '  </trkseg></trk>'].join('\n');
  });
  // a stop is as high as the part that leaves it starts, or as the part that reaches it ends
  const stopHeight = (i) => parts[i]?.heights?.[0]?.[0]?.[1] ?? parts[i - 1]?.heights?.at(-1)?.at(-1)?.[1] ?? null;
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Swiss ski runs" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${xml(`${stops[0].label} to ${stops.at(-1).label}`)}</name></metadata>`,
    ...stops.map((stop, i) => `  <wpt ${at([stop.lon, stop.lat])}>${ele(stopHeight(i))}<name>${xml(stop.label)}</name></wpt>`),
    ...tracks.filter(Boolean), '</gpx>', ''].join('\n');
}

/** Under a route: the itineraries on it for which the bulletin's level is 3 or more. */
async function drawRouteDanger(parts) {
  const box = $('route-danger');
  const ids = [...new Set(parts.filter((part) => part.found).flatMap((part) => part.hops)
    .filter((hop) => hop.kind === 'run' && hop.colour === 'yellow').map((hop) => hop.feature_id))];
  const rows = ids.length
    ? await sql(`SELECT id, avalanche_level AS level FROM runs WHERE id IN (${ids.map(lit).join()}) AND avalanche_level >= 3`)
    : [];
  const danger = DANGER.find((d) => d.level === Math.max(...rows.map((row) => row.level)));
  box.hidden = !danger;
  if (!danger) { box.replaceChildren(); return new Map(); }
  const one = rows.length === 1;
  box.replaceChildren(
    h('span', { class: 'swatch', style: `background: ${danger.colour}` }),
    h('b', {}, `Avalanche danger level ${danger.level} of 5, ${danger.name},`),
    ` on ${one ? 'an itinerary' : `${fmt(rows.length)} itineraries`} of this route today. `,
    `${one ? UNPATROLLED : UNPATROLLED.replace('An itinerary is', 'Itineraries are').replace('it is open', 'they are open')} `,
    DANGER_SOURCE());
  return new Map(rows.map((row) => [row.id, row.level]));
}

/** The heights along the whole route as one chart. A point on it is a place on the map. */
function drawRouteProfile(parts) {
  const points = [];
  let before = 0;
  for (const part of parts.filter((p) => p.found && p.heights)) {
    part.hops.forEach((hop, h) => {
      for (const [m, z] of part.heights[h]) {
        if (z == null) continue;
        const last = points.at(-1);
        if (last && last.x === before + m) continue;         // hops share their ends
        points.push({ x: before + m, y: z, hop, share: m / (hop.length_m || 1) });
      }
      before += hop.length_m;
    });
  }
  const box = $('route-chart');
  box.hidden = points.length < 2;
  if (box.hidden) { box.replaceChildren(); return; }
  const total = points.at(-1).x;
  const place = new Map();                                   // hop -> where a share of it lies on the map
  const where = ({ hop, share }) => {
    if (!place.has(hop)) {
      const line = hop.shape ? JSON.parse(hop.shape) : null;
      place.set(hop, line?.type === 'LineString' ? locator(line.coordinates) : null);
    }
    return place.get(hop)?.(share);
  };
  const what = (hop) => hop.kind === 'run' ? runTitle(hop) : hop.kind === 'walk' ? 'on foot' : liftName(hop);
  lineChart(box, {
    points, colour: ACCENT, wash: true, height: 150,
    onPoint: (point) => { const at = point && where(point); hover(at && [mark('dot', at)]); },
    xTicks: [{ x: 0, label: '0', anchor: 'start' }, { x: total, label: metres(total), anchor: 'end' }],
    read: (point) => [`${fmt(point.y)} m`, `${metres(point.x)} along the route: ${what(point.hop)}`],
    aria: `Elevation along the route, from ${fmt(points[0].y)} m to ${fmt(points.at(-1).y)} m over ${metres(total)}, `
      + `between ${fmt(Math.min(...points.map((p) => p.y)))} m and ${fmt(Math.max(...points.map((p) => p.y)))} m.`,
  });
}
function downloadGpx() {
  const text = gpx();
  if (!text) return;
  const link = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' })), download: 'ski-route.gpx' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
const counted = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** With one stop: what can be reached from it. With more: the route through them, part by part. */
async function updateRoute({ fit = false } = {}) {
  const result = $('route-result'), steps = $('route-steps');
  const stops = state.stops;
  sync();
  steps.replaceChildren();
  pisteBar($('route-bar'), []);
  drawRouteProfile([]);
  $('route-danger').hidden = true;
  routed = null;
  $('route-note').hidden = true;
  $('route-gpx').hidden = true;
  hover();
  setData(map, 'route'); setData(map, 'reach');
  if (!stops.length) { result.textContent = ''; return null; }
  if (!state.graph) { result.textContent = 'Lifts and runs are still being linked up…'; return null; }
  const tier = TIERS[state.tier];
  try {
    if (stops.length === 1) {
      const reach = await findReach(stops[0].id, state.tier);
      setData(map, 'reach', collection(reach.hops));
      fact('route', `last reach query: ${fmt(reach.ms)} ms (DuckPGQ)`);
      result.textContent = reach.hops.length
        ? `From here, on ${tier.label}: ${counted(reach.runs, 'run')} (${metres(reach.run_m)}) and ${counted(reach.lifts, 'lift')}, highlighted on the map. Add an end for a route.`
        : `Nothing leaves this place on ${tier.label}.`;
      return reach;
    }
    const started = performance.now();
    const parts = [];
    for (let i = 0; i + 1 < stops.length; i++) {
      parts.push(stops[i].id === stops[i + 1].id ? { found: false, same: true }
        : await findRoute(stops[i].id, stops[i + 1].id, state.tier));
    }
    fact('route', `last route: ${fmt(performance.now() - started)} ms (DuckPGQ ANY SHORTEST, shortest to within about 200 m per piece)`);
    const found = parts.filter((part) => part.found);
    const shapes = collection(found.flatMap((part) => part.hops));
    setData(map, 'route', shapes);
    // The heights come out of the runs' profiles. Without them there is still a route.
    try {
      await late.profiles.need();
      for (const part of found) part.heights = await heightsAlong(part.hops);
    } catch (error) {
      console.warn(error);
    }
    drawRouteProfile(parts);
    const warned = await drawRouteDanger(parts);
    for (const leg of found.flatMap((part) => part.legs)) leg.danger = warned.get(leg.feature_id);
    if (found.length) routed = { stops: [...stops], parts };
    $('route-note').hidden = $('route-gpx').hidden = !found.length;

    // Each part is as easy as it can be: one hard part does not make the others harder.
    const remark = (part) => {
      if (part.same) return 'Both stops are the same place.';
      if (!part.found) {
        return part.linked
          ? 'No way, not even riding cabins down. Lifts only go up: try the other direction.'
          : 'No lift or run connects these two places.';
      }
      return part.tier === part.asked ? null : `No way on ${part.asked.label}. The easiest way takes ${part.tier.label}.`;
    };
    const several = stops.length > 2;
    const count = (n, what) => `${n} of ${parts.length} parts ${n === 1 ? 'has' : 'have'} ${what}`;
    const missing = parts.length - found.length;
    const harder = found.filter((part) => part.tier !== part.asked).length;
    const all = found.flatMap((part) => part.legs);
    // With two stops the remark is the answer. With more, each part carries its own below.
    result.textContent = [
      several ? null : remark(parts[0]),
      several && missing ? `${count(missing, 'no way')}.` : null,
      several && harder ? `${count(harder, `no way on ${tier.label}`)} and takes harder runs.` : null,
      found.length
        ? `${metres(length(all))}${several ? ' in all' : ''}, about ${spell(seconds(all))}: ${skiing(all)}${counted(all.filter(isLift).length, 'lift')}.`
        : null].filter(Boolean).join(' ');
    // The skiing by piste colour, as one bar.
    pisteBar($('route-bar'), ['green', 'blue', 'red', 'black', 'yellow', 'unknown']
      .map((colour) => [colour, length(all, (leg) => isRun(leg) && (leg.colour ?? 'unknown') === colour) / 1000])
      .filter(([, km]) => km > 0));

    // One line per part; its steps open under it. A short route shows them straight away.
    const open = all.length <= 8;
    steps.replaceChildren(...parts.map((part, i) => {
      const title = several ? `${stops[i].label} to ${stops[i + 1].label}` : 'Steps';
      if (!part.found) return several ? h('div', { class: 'part' }, h('b', {}, title), h('small', {}, remark(part))) : null;
      const about = [several ? `${metres(length(part.legs))}, about ${spell(seconds(part.legs))}` : null,
        counted(part.legs.length, 'step'), several ? remark(part) : null];
      return h('details', { class: 'part', open },
        h('summary', {}, h('b', {}, title), h('small', {}, about.filter(Boolean).join(' · '))),
        h('ol', {}, ...part.legs.map(legItem)));
    }).filter(Boolean));
    if (fit) {
      const box = bounds(shapes.features);
      if (box) fitTo(box, { padding: 90, maxZoom: 14.5 });
    }
    return { parts };
  } catch (error) {
    result.textContent = firstLine(error);
    return null;
  }
}

async function startGraph() {
  try {
    await late.places.start();
    const graph = await buildGraph();
    state.graph = true;
    fact('graph', `lifts and runs as a graph of ${fmt(graph.stops)} stops and ${fmt(graph.edges)} edges, built in ${fmt(graph.ms / 1000, 1)} s (DuckPGQ)`);
  } catch (error) {
    say('graph', `No routing: ${firstLine(error)}`, true);
  }
}

// ---------------------------------------------------------------- SQL console
const EXAMPLES = [
  { label: 'The 20 steepest black runs', text: `SELECT name, ski_area, steepest_100m_pct, round(length_m) AS length_m, geometry
FROM runs
WHERE downhill AND colour = 'black' AND name IS NOT NULL
ORDER BY steepest_100m_pct DESC
LIMIT 20` },
  { label: 'Runs within 5 km of the Jungfraujoch', text: `-- Distances in metres: both sides in the Swiss grid (LV95)
SELECT name, colour, round(length_m) AS length_m, geometry
FROM runs
WHERE downhill
  AND ST_DWithin(ST_Transform(geometry, 'EPSG:4326', 'EPSG:2056'),
                 ST_Transform(ST_Point(7.9853, 46.5475), 'EPSG:4326', 'EPSG:2056'), 5000)` },
  { label: 'North-facing runs above 2,500 m, by forecast snow', text: `-- area_weather is today's Open-Meteo forecast, one row per ski area
SELECT r.name, r.ski_area, r.faces, round(r.bottom_m) AS bottom_m, r.frost,
       w.freezing_level_m, w.snow_next_cm, r.geometry
FROM runs r JOIN area_weather w ON w.ski_area_id = r.ski_area_id
WHERE r.downhill AND r.facing = 'north' AND r.bottom_m >= 2500
ORDER BY w.snow_next_cm DESC, r.length_m DESC
LIMIT 300` },
  { label: 'Graph: where blue runs take you from a lift', text: async () => {
    await late.places.need();
    const [node] = await sql(`SELECT id, label FROM node WHERE label LIKE '%(bottom station)'
                              ORDER BY (label = 'Zermatt–Sunnegga funicular (bottom station)') DESC, id LIMIT 1`);
    return `-- DuckPGQ: every place that lifts and blue runs lead to from
-- ${node.label} (node ${node.id})
-- with the distance to each: a path is counted in pieces of about 200 m
SELECT n.label, reached.pieces * 0.2 AS km_away, ST_Point(n.lon, n.lat) AS geometry
FROM GRAPH_TABLE (ski
       MATCH p = ANY SHORTEST (a:stop WHERE a.id = ${node.id})-[e:blue]->+(b:stop)
       COLUMNS (b.id AS id, path_length(p) AS pieces)) reached
JOIN node n ON n.id = reached.id
ORDER BY km_away`;
  } },
  { label: 'Graph: the largest connected networks', text: `-- DuckPGQ: lifts and runs that hang together, drawn as hulls
SELECT c.componentId AS network, count(*) AS places,
       ST_ConvexHull(ST_Collect(list(ST_Point(n.lon, n.lat)))) AS geometry
FROM weakly_connected_component('ski', 'stop', 'ride') c
JOIN node n ON n.id = c.id
GROUP BY c.componentId
HAVING count(*) >= 150
ORDER BY places DESC` },
  { label: "Today's avalanche danger by region", text: `SELECT region, level, danger, valid_until, geometry
FROM avalanche
ORDER BY level DESC, region` },
  { label: 'Ski areas: forecast snow against measured depth', text: `SELECT a.name, a.canton, w.snow_next_cm, w.snow_past_cm, w.freezing_level_m,
       a.snow_depth_cm, a.snow_station
FROM ski_areas a JOIN area_weather w ON w.ski_area_id = a.id
ORDER BY w.snow_next_cm DESC
LIMIT 25` },
];

const sqlConsole = initConsole({
  examples: EXAMPLES,
  draw(features, fit) {
    setData(map, 'query', { type: 'FeatureCollection', features });
    const box = fit && bounds(features);
    if (box) fitTo(box, { padding: 80, maxZoom: 14.5 });
  },
  clear() { setData(map, 'query'); },
  resized() { map.resize(); },
  ran(query) { state.query = query; sync(); },
  before: () => late.everything.need(),   // a query may be about any table
});

// ---------------------------------------------------------------- search
async function search(text) {
  const list = $('search-results');
  if (text.trim().length < 2) { list.hidden = true; return; }
  const pattern = `%${text.trim()}%`;
  const [areas, runs] = await Promise.all([
    sql(`SELECT id, name, canton, downhill_km FROM ski_areas
         WHERE name ILIKE ? AND downhill_km > 0 ORDER BY downhill_km DESC LIMIT 5`, [pattern]),
    sql(`SELECT id, name, colour, coalesce(ski_area, canton) AS at, length_m FROM runs
         WHERE downhill AND name ILIKE ? ORDER BY length_m DESC LIMIT 8`, [pattern]),
  ]);
  if ($('search').value !== text) return;       // a later keystroke is already on its way
  const pick = (action) => () => { list.hidden = true; $('search').value = ''; action(); };
  list.replaceChildren(
    ...areas.map((a) => h('li', {}, h('button', { type: 'button', onclick: pick(() => selectArea(a.id)) },
      h('span', {}, a.name), h('small', {}, `ski area, ${a.canton ?? ''} ${fmt(a.downhill_km)} km`)))),
    ...runs.map((r) => h('li', {}, h('button', { type: 'button', onclick: pick(() => showRunById(r.id)) },
      h('span', {}, h('span', { class: r.colour === 'yellow' ? 'key dashed' : 'key', style: `border-top-color: ${classOf('difficulty', r.colour).colour}` }), r.name),
      h('small', {}, `${r.at ?? ''} ${metres(r.length_m)}`)))));
  if (!areas.length && !runs.length) list.append(h('li', { class: 'none' }, 'No ski area or run with that name.'));
  list.hidden = false;
}

// ---------------------------------------------------------------- pointer on the map
const HOVER = ['query-point', 'query-line', 'query-fill', 'snow', 'run-hit', 'danger'];
const topmost = (point) => {
  const hits = map.queryRenderedFeatures(point, { layers: HOVER.filter((id) => map.getLayer(id)) });
  return HOVER.map((id) => hits.find((f) => f.layer.id === id)).find(Boolean);
};

function describe(hit, point) {
  const p = hit.properties;
  switch (hit.layer.id) {
    case 'run-hit': {
      const about = [metres(p.length_m)];
      if (MODES[state.mode].bySegment) {
        const around = [[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]];
        const stretch = map.queryRenderedFeatures(around, { layers: ['segments'] }).find((f) => f.properties.run_id === p.id)?.properties;
        if (stretch && state.mode === 'sun') {
          const struck = classOf('sun', sunClass(sunShare(sunAt(), stretch.slope_pct, stretch.aspect_deg)));
          about.unshift(`${struck.label.toLowerCase()} here at ${clock(state.sun.minutes)}`);
        } else if (stretch) {
          about.unshift(`${fmt(stretch.slope_pct)} % over ${metres(stretch.length_m)} here`);
        }
      } else if (state.mode === 'facing') {
        about.unshift(COMPASS[p.faces] ? `faces ${COMPASS[p.faces]}` : 'too short to tell which way it faces');
      } else {
        about.unshift(classOf(state.mode, p[MODES[state.mode].property]).label);
      }
      return [runTitle(p), about.join(', ')];
    }
    case 'snow':
      return [p.name, `${fmt(p.snow_next_cm, 1)} cm of new snow forecast at the top for the next three days, ${fmt(p.snow_past_cm, 1)} cm in the last three`];
    case 'danger':
      return [p.region, p.level ? `Avalanche danger level ${p.level} of 5, ${p.danger}` : 'No danger rating'];
    default:
      return [String(Object.values(p)[0] ?? 'Query result'),
        Object.entries(p).slice(1, 5).map(([k, v]) => `${k}: ${v}`).join(', ')];
  }
}

// ---------------------------------------------------------------- wiring
function wire() {
  for (const [key, mode] of Object.entries(MODES)) {
    $('modes').append(h('button', { type: 'button', role: 'radio', 'data-mode': key, 'aria-checked': String(key === state.mode),
      onclick: () => setMode(key) }, mode.label));
  }
  drawModeNote();
  drawPresets();
  $('run-hint').textContent = `${CLICK} a run on the map for its length, gradient and elevation profile.`;
  $('run-close').addEventListener('click', closeRun);

  for (const key of VIEWS) {
    $(`tab-${key}`).addEventListener('click', () => {
      showView(key);
      // On the route tab with no route yet, the next clicks on the map set its two ends.
      if (key === 'route' && state.stops.length < 2) setPicking(true);
    });
  }

  for (const th of $('areas').tHead.rows[0].cells) {
    th.addEventListener('click', () => {
      const by = th.dataset.sort;
      state.sort = { by, descending: state.sort.by === by ? !state.sort.descending : by !== 'name' };
      drawAreas();
    });
  }
  $('area-close').addEventListener('click', closeArea);

  for (const [i, tier] of TIERS.entries()) $('tier').append(h('option', { value: i }, tier.label));
  $('tier').addEventListener('change', (event) => { state.tier = Number(event.target.value); updateRoute(); });
  $('add-stop').addEventListener('click', () => setPicking(!state.picking));
  $('from-here').addEventListener('click', startFromHere);
  $('route-gpx').addEventListener('click', downloadGpx);
  $('route-clear').addEventListener('click', clearRoute);
  drawAddStop();

  $('layers-toggle').addEventListener('click', () => {
    const open = $('layers-list').hidden;
    $('layers-list').hidden = !open;
    $('layers-toggle').setAttribute('aria-expanded', String(open));
  });
  const layers = { lifts: ['lifts'], snow: ['snow'], danger: ['danger', 'danger-edge'] };
  $('danger-legend').replaceChildren(...DANGER.map((d) =>
    h('li', { title: d.name }, h('span', { class: 'swatch', style: `background: ${d.colour}` }), String(d.level), h('span', { class: 'name' }, ` · ${d.name}`))));
  for (const [key, ids] of Object.entries(layers)) {
    const box = $(`layer-${key}`);
    box.checked = state.layers[key];
    box.addEventListener('change', () => {
      state.layers[key] = box.checked;
      setVisible(map, ids, box.checked);
      if (key === 'danger') $('danger-key').hidden = !box.checked;    // its key, while it is on
      sync();
    });
  }

  const find = debounce(() => search($('search').value).catch((error) => status(firstLine(error), true)), 150);
  $('search').addEventListener('input', find);
  $('search').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') $('search-results').hidden = true;
    if (event.key === 'Enter') $('search-results').querySelector('button')?.click();
  });
  document.addEventListener('click', (event) => {
    if (!$('search-box').contains(event.target)) $('search-results').hidden = true;
  });

  $('copy-link').addEventListener('click', async () => {
    sync();
    try {
      await navigator.clipboard.writeText(location.href);
      $('copy-link').textContent = 'Copied';
    } catch {
      $('copy-link').textContent = 'Copy it from the address bar';
    }
    setTimeout(() => { $('copy-link').textContent = 'Copy link'; }, 2500);
  });

  const count = debounce(() => drawStats().catch((error) => status(firstLine(error), true)), 120);
  map.on('moveend', () => {
    if (state.mode === 'sun') paintSun(map, drawSun());     // the sun stands a little differently over another valley
    count();
  });

  // The sun colouring: another day, another time. The map follows the slider at once, the numbers a moment later.
  const settle = debounce(sync, 300);
  $('sun-time').addEventListener('input', (event) => {
    state.sun.minutes = Number(event.target.value);
    paintSun(map, drawSun());
    count();
    settle();
  });
  $('sun-date').addEventListener('change', (event) => {
    if (!Number.isNaN(Date.parse(event.target.value))) setSun({ date: event.target.value }); else drawSun();
  });
  $('sun-now').addEventListener('click', () => setSun(sunNow()));

  const tip = $('tip');
  const showTip = (hit, point) => {
    if (!hit) { tip.hidden = true; return; }
    const [title, about] = describe(hit, point);
    tip.replaceChildren(h('strong', {}, title), h('span', {}, about));
    tip.hidden = false;
    // beside the pointer, and inside the map
    const { clientWidth, clientHeight } = map.getContainer();
    tip.style.left = `${Math.max(4, Math.min(point.x + 14, clientWidth - tip.offsetWidth - 4))}px`;
    tip.style.top = `${Math.max(4, Math.min(point.y + 14, clientHeight - tip.offsetHeight - 4))}px`;
  };
  map.on('mousemove', (event) => {
    const hit = state.picking ? null : topmost(event.point);
    map.getCanvas().style.cursor = hit && hit.layer.id !== 'danger' ? 'pointer' : '';
    showTip(hit, event.point);
  });
  map.on('mouseout', () => { tip.hidden = true; });
  map.on('movestart', () => { tip.hidden = true; });
  map.on('click', (event) => {
    if (state.picking) { addStop(event.lngLat.lng, event.lngLat.lat); return; }
    const hit = topmost(event.point);
    if (hit?.layer.id === 'run-hit') showRun(hit.properties);
    else if (hit?.layer.id === 'snow') selectArea(hit.properties.id);
    else showTip(hit, event.point);     // nothing to open: say what it is, which is all a finger gets to see of it
  });

  // The bar between the map and the panel on a narrow screen: dragged, it shares out the height.
  const handle = $('handle');
  const split = (y) => $('app').style.setProperty('--map-height', `${Math.max(90, Math.min(y, innerHeight - 170))}px`);
  handle.addEventListener('pointerdown', (event) => {
    handle.setPointerCapture(event.pointerId);
    const move = (e) => split(e.clientY - handle.offsetHeight / 2);
    const stop = () => handle.removeEventListener('pointermove', move);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop, { once: true });
    handle.addEventListener('pointercancel', stop, { once: true });
  });
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -40, ArrowDown: 40 }[event.key];
    if (!step) return;
    split($('map').offsetHeight + step);
    event.preventDefault();
  });
}

/** Brings back what the address carries. */
async function restore() {
  if (initial.layers) {
    for (const key of Object.keys(state.layers)) {
      const box = $(`layer-${key}`);
      if (box.checked !== initial.layers.split(',').includes(key)) box.click();
    }
  }
  if (initial.where) await applyWhere(initial.where);
  const sunGiven = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)$/.exec(initial.sun ?? '');
  if (sunGiven && !Number.isNaN(Date.parse(sunGiven[1]))) state.sun = { date: sunGiven[1], minutes: Number(sunGiven[2]) * 60 + Number(sunGiven[3]) };
  if (initial.mode && initial.mode !== state.mode) await setMode(initial.mode);
  if (initial.area) await selectArea(initial.area, { fly: !cameraGiven });
  if (initial.run) await showRunById(initial.run, { fit: !cameraGiven && !initial.area });
  if (initial.sql) {
    state.query = initial.sql;
    sqlConsole.offer(initial.sql, 'This link came with a query. Press Run to execute it.');
  }
  showView(initial.tab);          // the tab the link was made on, if it says
}

async function restoreRoute() {
  const tier = TIERS.findIndex((t) => t.key === initial.tier);
  if (tier >= 0) { state.tier = tier; $('tier').value = tier; }
  // "from" and "to" are what earlier links carried
  const places = initial.stops ?? [initial.from, initial.to].filter(Boolean).join(';');
  for (const text of places.split(';').slice(0, MAX_STOPS)) {
    const [lon, lat] = text.split(',').map(Number);
    const node = Number.isFinite(lon) && Number.isFinite(lat) ? await nearestNode(lon, lat) : null;
    if (node) state.stops.push(node);
  }
  drawStops();
  if (state.stops.length) {
    showView('route');
    await updateRoute({ fit: !cameraGiven });
  }
  showView(initial.tab);
}

// For the browser's console and for scripts/smoke.mjs: `await skiApp.sql('FROM runs LIMIT 5')`.
const api = { map, sql, state, arrived, markDanger, showView, showRun, showRunById, closeRun, selectArea, closeArea, setMode, setSun, applyWhere, addStop, placeStop, removeStop, updateRoute, clearRoute, startFromHere, gpx, search, sqlConsole };

try {
  wire();
  watchConnection((text) => say('connection', text));
  status('Starting…');
  // The engine starts once the service worker answers for the page, so that it is kept too.
  const controlled = takeControl();
  await Promise.all([controlled.then(startDuckDB), mapLoaded]);
  addLayers(map);
  status('Reading the runs, lifts and ski areas…');
  await loadTables();
  const [{ version }] = await sql('SELECT version() AS version');
  fact('engine', `Every number and shape on this page comes out of a SQL query run in this tab by DuckDB-WASM ${version} with the spatial and DuckPGQ extensions`);
  // The depths are a snapshot from the day the data was built: say which day.
  const [snow] = await sql("SELECT strftime(max(snow_measured_on), '%-d %B %Y') AS day FROM ski_areas");
  if (snow.day) $('areas').tHead.rows[0].cells[3].title += `, on ${snow.day}`;
  await Promise.all([drawLifts(), drawAreas(), refresh()]);
  await restore();
  window.skiApp = { ...api, ready: true, settled: false };
  // None of this is needed for the first picture, so it comes after it. The files are all
  // asked for at once, and the tables made of them one after the other: a link with a
  // route in it gets the places first, any other the tables a click is likeliest to need.
  LATER_FILES.forEach(ahead);
  const linkUp = () => startGraph().then(restoreRoute);
  const rest = () => late.everything.start().catch((error) => say('data', `Not everything could be read: ${firstLine(error)}`, true));
  const routeFirst = Boolean(initial.stops ?? initial.from);
  await Promise.all([routeFirst ? linkUp().then(rest) : rest().then(linkUp), startWeather()]);
  const files = Object.values(arrived);
  fact('files', `${fmt(files.reduce((sum, f) => sum + f.bytes, 0) / 1e6, 1)} MB of data in ${files.length} files, ${files.filter((f) => f.kept).length} of them held by this browser from an earlier visit`);
  window.skiApp.settled = true;
  // For the next visit, with or without a connection. `kept`: how many files that added, null without a service worker.
  window.skiApp.offline = { controlled: await controlled, kept: await keepLoaded() };
} catch (error) {
  console.error(error);
  status(`Could not start: ${error.message ?? error}`, true);
  window.skiApp = { ...api, ready: false, settled: true, error: String(error.message ?? error) };
}
