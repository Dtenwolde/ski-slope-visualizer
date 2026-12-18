// The runs on the map: which are shown, how they are coloured, and the table of those in view.
import { $, h, fmt, debounce, collection } from '../../core/util.js';
import { sql, plainSql, check } from '../../core/db.js';
import { inView } from '../../core/view.js';
import { map, setData } from '../../core/map.js';
import { status, fact, firstLine } from '../../core/status.js';
import { sunPosition, swissClock, swissInstant, daylight, clock, sunShareSql, SUN_STEPS } from '../../core/sun.js';
import { state, sync } from './state.js';
import { late } from './tables.js';
import { COLOURINGS } from './colourings.js';
import { applyColouring, paintSun } from './layers.js';
import { compass } from './piste.js';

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
/**
 * The chips that show downhill runs only can be answered from the start. Any other
 * condition may be about any run, or about another table, and waits for all of them.
 */
const answerable = (where) => PRESETS.some(([, condition]) => condition === where && /^downhill\b/.test(condition));

// ---------------------------------------------------------------- runs on the map
export const RUN_COLUMNS = `id, name, ref, described, colour, coalesce(facing, 'unknown') AS facing, faces, frost, ski_area, canton,
  length_m, top_m, bottom_m, vertical_m, avg_slope_pct, steepest_100m_pct, lit, snowmaking`;
const filtered = () => `(${state.where}\n)`;

async function drawRuns() {
  const started = performance.now();
  // The chips' conditions take no spatial extension; a visitor's own may.
  const rows = await (answerable(state.where) ? plainSql : sql)(`SELECT ${RUN_COLUMNS}, ST_AsWKB(geometry) AS shape FROM runs WHERE ${filtered()}`);
  setData('runs', collection(rows));
  return { count: rows.length, ms: performance.now() - started };
}

let segmentsDrawnFor = null;
/** The runs cut into stretches of one steepness class: read only when a colouring that goes by stretch is on. */
async function drawSegments() {
  if (segmentsDrawnFor === state.where) return;
  await late.stretches.need();
  status('Drawing the runs stretch by stretch…');
  const rows = await sql(`
    SELECT run_id, steepness, slope_pct, aspect_deg, to_m - from_m AS length_m, ST_AsWKB(geometry) AS shape
    FROM run_segments
    WHERE run_id IN (SELECT id FROM runs WHERE ${filtered()})`);
  setData('segments', collection(rows));
  segmentsDrawnFor = state.where;
}

export async function drawLifts() {
  setData('lifts', collection(await plainSql(`
    SELECT name, lift_type, ST_AsWKB(geometry) AS shape
    FROM lifts
    -- most funiculars and railways in the data serve towns; keep those that belong to a ski area
    WHERE status = 'operating' AND (lift_type NOT IN ('funicular', 'railway') OR ski_area_id IS NOT NULL)`)));
}

/** The table under "Runs in view": DuckDB aggregates what the map's box holds. It is the map's legend too. */
export async function drawStats() {
  const colouring = COLOURINGS[state.colouring];
  const started = performance.now();
  // By stretch: its steepness class, or the class of how the sun strikes it at the chosen time.
  const share = state.colouring === 'sun' ? sunShareSql(sunAt()) : null;
  const key = share ? SUN_STEPS.map((step) => `(${share} >= ${step})::INTEGER`).join(' + ') : 'steepness';
  if (colouring.bySegment) await late.stretches.need();
  const from = colouring.bySegment ? `run_segments WHERE run_id IN (SELECT id FROM runs WHERE ${filtered()})` : `runs WHERE ${filtered()}`;
  const { condition, run } = await inView(from);
  const rows = colouring.bySegment
    ? await run(`
        SELECT ${key} AS key, count(DISTINCT run_id) AS runs, sum(to_m - from_m) / 1000 AS km, NULL AS steepest
        FROM ${from} AND ${condition}
        GROUP BY 1`)
    : await run(`
        SELECT ${state.colouring === 'facing' ? "coalesce(facing, 'unknown')" : colouring.property} AS key,
               count(*) AS runs, coalesce(sum(length_m), 0) / 1000 AS km, median(steepest_100m_pct) AS steepest
        FROM ${from} AND ${condition}
        GROUP BY 1`);
  const ms = performance.now() - started;

  const table = $('stats');
  table.tHead.rows[0].replaceChildren(...STATS_HEAD[state.colouring].map((head) =>
    Array.isArray(head) ? h('th', { title: head[1] }, head[0]) : h('th', {}, head)));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const totalKm = rows.reduce((total, r) => total + r.km, 0);
  const body = table.tBodies[0];
  body.replaceChildren();
  let runs = 0;
  for (const klass of colouring.classes) {
    const r = byKey.get(klass.key);
    if (!r) continue;
    runs += r.runs;
    const swatch = h('span', { class: klass.dashed ? 'key dashed' : 'key', style: `border-top-color: ${klass.colour}` });
    body.append(h('tr', {},
      h('td', {}, swatch, klass.label),
      h('td', {}, fmt(r.runs)),
      h('td', {}, fmt(r.km, 1)),
      h('td', {}, state.colouring === 'difficulty'
        ? (r.steepest == null ? '–' : `${fmt(r.steepest)} %`)
        : `${fmt(100 * r.km / totalKm)} %`)));
  }
  table.tFoot.replaceChildren(h('tr', {},
    h('td', {}, rows.length ? 'All' : 'No runs in view'),
    h('td', {}, rows.length && !colouring.bySegment ? fmt(runs) : ''),
    h('td', {}, rows.length ? fmt(totalKm, 1) : ''),
    h('td', {})));
  return ms;
}

export async function refresh() {
  try {
    if (!answerable(state.where)) await late.everything.need();
    const { count, ms } = await drawRuns();
    if (COLOURINGS[state.colouring].bySegment) await drawSegments();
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
export async function applyWhere(condition) {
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

function drawColouringNote() {
  $('colouring-note').textContent = COLOURINGS[state.colouring].note;
  $('colouring-note').hidden = !COLOURINGS[state.colouring].note;
}

export async function setColouring(key) {
  if (!COLOURINGS[key]) return;
  state.colouring = key;
  for (const button of $('colourings').children) button.setAttribute('aria-checked', String(button.dataset.colouring === key));
  drawColouringNote();
  $('sun-controls').hidden = key !== 'sun';
  try {
    if (COLOURINGS[key].bySegment) await drawSegments();
    if (key === 'sun') state.sun ??= sunNow();
    applyColouring(key, key === 'sun' ? drawSun() : null);
    const ms = await drawStats();
    fact('runs', `runs in view counted by ${COLOURINGS[key].label.toLowerCase()} in ${fmt(ms)} ms`);
    status('');
  } catch (error) {
    status(firstLine(error), true);
  }
  sync();
}

// ---------------------------------------------------------------- the sun
/** Where the sun stands at the chosen time, seen from the middle of the map. */
export function sunAt() {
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
export async function setSun({ date = state.sun?.date, minutes = state.sun?.minutes } = {}) {
  const fallback = sunNow();
  state.sun = { date: date ?? fallback.date, minutes: Math.round((minutes ?? fallback.minutes) / 15) * 15 };
  const sun = drawSun();
  if (state.colouring === 'sun') {
    paintSun(sun);
    await drawStats().catch((error) => status(firstLine(error), true));
  }
  sync();
}

/** The controls of the runs view, once its markup is in the page. */
export function wireRuns() {
  for (const [key, colouring] of Object.entries(COLOURINGS)) {
    $('colourings').append(h('button', { type: 'button', role: 'radio', 'data-colouring': key, 'aria-checked': String(key === state.colouring),
      onclick: () => setColouring(key) }, colouring.label));
  }
  drawColouringNote();
  drawPresets();

  const count = debounce(() => drawStats().catch((error) => status(firstLine(error), true)), 120);
  map.on('moveend', () => {
    if (state.colouring === 'sun') paintSun(drawSun());     // the sun stands a little differently over another valley
    count();
  });

  // The sun colouring: another day, another time. The map follows the slider at once, the numbers a moment later.
  const settle = debounce(sync, 300);
  $('sun-time').addEventListener('input', (event) => {
    state.sun.minutes = Number(event.target.value);
    paintSun(drawSun());
    count();
    settle();
  });
  $('sun-date').addEventListener('change', (event) => {
    if (!Number.isNaN(Date.parse(event.target.value))) setSun({ date: event.target.value }); else drawSun();
  });
  $('sun-now').addEventListener('click', () => setSun(sunNow()));
}
