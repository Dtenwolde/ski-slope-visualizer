// The routes: the table of them, and one route's card with its GPX file, its heights, its
// stages and the forecast along it.
import { $, h, fmt, degrees, collection, bounds, spell, when, shapeOf } from '../../core/util.js';
import { sql, plainSql } from '../../core/db.js';
import { setData, hover, fitTo, badge } from '../../core/map.js';
import { firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { toTop } from '../../core/layout.js';
import { sky } from '../../core/forecast.js';
import { download } from '../../core/gpx.js';
import { wayProfile, wayGpx } from '../../core/way.js';
import { config, seconds } from './config.js';
import { state, sync } from './state.js';
import { late, routeTitle } from './tables.js';
import { classNamed, classTitle } from './classes.js';
import { classOf, surfaceBar } from './colourings.js';
import { spotlight } from './layers.js';
import { shows, shown, setShow } from './network.js';
import { stageWays, endsOf, highestOf } from './ways.js';
import { loadOutlook } from './outlook.js';
import { showTransit } from './transit.js';

const SORTS = { id: 'id', name: 'name', km: 'km', ascent_m: 'ascent_m', fitness: 'fitness', technique: 'technique' };
const GRADES = [null, 'easy', 'medium', 'hard'];
/** A grade from 1 to 3 as dots: what it says is in its title. */
const grade = (n, what) => n == null ? '' : h('span', { class: 'grade', role: 'img', title: `${what}: ${GRADES[n]}`, 'aria-label': GRADES[n] },
  '●'.repeat(n) + '○'.repeat(3 - n));
const grades = (row) => [h('td', {}, grade(row.fitness, 'Fitness')), config.technique ? h('td', {}, grade(row.technique, 'Technique')) : null];
const classKey = (route) => h('span', { class: 'key', style: `border-top-color: ${classOf('class', classNamed(route.class)?.number).colour}` });
/** How long a stage takes: what the file says where it says, else by the mode's rule (config.js). */
const took = (stage) => stage.hours ? stage.hours * 3600 : seconds({ length_m: stage.km * 1000, up_m: stage.up_m, down_m: stage.down_m });

// ---- Pointing at a route in the list shows it on the map.
let pointed = 0;
async function point(id) {
  const mine = ++pointed;
  const rows = await sql(`SELECT ST_AsWKB(geometry) AS shape FROM edge WHERE list_contains(routes, ${Number(id)})`);
  if (mine === pointed) hover(collection(rows).features);
}
function unpoint() {
  pointed++;
  hover();
}

export async function drawRoutes() {
  const { by, descending } = state.sort;
  const rows = await plainSql(`
    SELECT id, name, class, from_place, to_place, km, ascent_m, fitness, technique
    FROM route ${shown().number ? `WHERE class = '${shown().key}'` : ''}
    ORDER BY ${SORTS[by]} ${descending ? 'DESC' : 'ASC'} NULLS LAST, id`);
  for (const th of $('routes').tHead.rows[0].cells) {
    if (th.dataset.sort === by) th.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
  }
  for (const button of $('shows').children) button.setAttribute('aria-pressed', String(button.dataset.show === state.show));
  $('routes').tBodies[0].replaceChildren(...rows.map((r) => {
    const open = () => showRoute(r.id);
    const ends = r.from_place === r.to_place ? `round trip, ${r.from_place}` : `${r.from_place} – ${r.to_place}`;
    return h('tr', { tabindex: 0, onclick: open, onkeydown: (event) => { if (event.key === 'Enter') open(); },
                     onmouseenter: () => point(r.id), onmouseleave: unpoint, onfocus: () => point(r.id), onblur: unpoint },
      h('td', {}, classKey(r), String(r.id)),
      h('td', { class: 'name', title: `${r.name}: ${ends}` }, r.name, ' ', h('small', {}, ends)),
      h('td', {}, fmt(r.km)),
      h('td', {}, fmt(r.ascent_m)),
      ...grades(r));
  }));
  $('routes-count').textContent = `${fmt(rows.length)} ${config.routes}${shown().number ? `, ${shown().label.toLowerCase()} only` : ''}.`;
}

// ---- The card of one route.
let card = null;        // what the card shows: { route, back, stages, parts }
// A table of more than FOLD.over stages lists the first FOLD.first of them and the one that is picked, and the rest
// when asked: under twenty stages the weather and public transport would lie two screens further down.
const FOLD = { over: 8, first: 5 };
let unfolded = false;   // the card's table of stages was asked for in full

/** The stages of a route in the order they follow each other, each as it reads in that direction. */
async function stagesOf(route, back) {
  await late.stages.need();
  const rows = await sql(`
    SELECT * FROM stage WHERE route_id = ? AND variant IN ('both', ?)
    ORDER BY nr ${back ? 'DESC' : 'ASC'}, id`, [route.id, back ? 'back' : 'out']);
  // The file names a stage and counts its climb in the direction of the way out, also where it describes the way back.
  // `hours`: what the file says the stage takes in this direction, where it says.
  return rows.map((row) => back
    ? { ...row, from: row.to_place, to: row.from_place, up_m: row.descent_m, down_m: row.ascent_m, hours: row.hours_back,
        reversed: row.variant === 'both', start: row.variant === 'both' ? row.finish : row.start }
    : { ...row, from: row.from_place, to: row.to_place, up_m: row.ascent_m, down_m: row.descent_m, hours: row.hours_out, reversed: false });
}
/** The stretches of a way as features for the map, with nothing of the page's own in them but what `properties` says. */
const lines = (hops, properties = {}) => hops.map((hop) => ({ type: 'Feature', geometry: shapeOf(hop.shape), properties }));
const stageTitle = (stage) => stage.from === stage.to ? `Round trip from ${stage.from}` : `${stage.from} to ${stage.to}`;
/** The parts of the card's route that are shown: the stage that is picked, or all of them. */
const shownParts = () => card.parts.filter((part) => part.found && (state.stage == null || part.stage.nr === state.stage));

function drawFacts() {
  const { route, back, stages } = card;
  const up = back ? route.descent_m : route.ascent_m, down = back ? route.ascent_m : route.descent_m;
  // With a time for each stage, the route takes what its stages take.
  const time = config.timed && stages.length ? stages.reduce((sum, stage) => sum + took(stage), 0)
    : seconds({ length_m: route.km * 1000, up_m: up, down_m: down });
  const facts = [
    ['Length', `${fmt(route.km)} km${stages.length > 1 ? ` in ${stages.length} stages` : ''}, about ${spell(time)} of ${config.moving}`],
    ['Climb', `${fmt(up)} m up, ${fmt(down)} m down, between ${fmt(route.low_m)} m and ${fmt(route.high_m)} m`],
    ['Grade', [route.fitness ? `fitness: ${GRADES[route.fitness]}` : null, config.technique && route.technique ? `technique: ${GRADES[route.technique]}` : null]
      .filter(Boolean).join(', ') || null],
    ['Signposted', route.one_way ? 'in this direction only' : route.back_differs ? 'both ways; the way back differs in places' : 'both ways'],
  ];
  $('card-facts').replaceChildren(...facts.filter(([, value]) => value).flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]));
}

function drawStages() {
  const { stages } = card;
  $('card-stages-box').hidden = stages.length < 2;
  $('card-stages').tBodies[0].replaceChildren(...stages.map((stage) => {
    const pick = (event) => pickStage(stage.nr, { keep: event.currentTarget });
    const part = card.parts.find((p) => p.stage.id === stage.id);
    const show = () => part?.found && hover(lines(part.hops));
    return h('tr', { tabindex: 0, 'data-nr': stage.nr, 'aria-selected': String(state.stage === stage.nr), onclick: pick,
                     onkeydown: (event) => { if (event.key === 'Enter') pick(event); },
                     onmouseenter: show, onmouseleave: () => hover(), onfocus: show, onblur: () => hover() },
      h('td', { class: 'name', title: stageTitle(stage) }, h('b', {}, String(stage.nr)), ' ', stage.from === stage.to ? stage.from : `${stage.from} – ${stage.to}`),
      h('td', {}, fmt(stage.km)),
      h('td', {}, fmt(stage.up_m)),
      h('td', {}, fmt(stage.down_m)),
      config.timed ? h('td', {}, spell(took(stage))) : null,
      ...grades(stage));
  }));
}

/** Folds a long table of stages, or opens it: the stage that is picked is listed either way, so that its mark is seen. */
function foldStages() {
  const rows = [...$('card-stages').tBodies[0].rows], long = rows.length > FOLD.over;
  rows.forEach((row, n) => { row.hidden = long && !unfolded && n >= FOLD.first && row.getAttribute('aria-selected') !== 'true'; });
  const all = $('card-stages-all');
  all.hidden = !long;
  all.setAttribute('aria-expanded', String(unfolded));
  all.textContent = unfolded ? 'Fewer stages' : `All ${rows.length} stages`;
}

// ---- The stages of the card's route on the map, so that they tell apart before one is picked.
let badges = [];        // how to take each badge off the map again

/**
 * A route of several stages: where each begins, a badge with its number, and a click on
 * it picks the stage. While none is picked, a band under each stage, darker under every other.
 */
function drawStagesOnMap() {
  for (const remove of badges.splice(0)) remove();
  const found = card ? card.parts.filter((part) => part.found) : [];
  const several = found.length > 1;
  setData('stages', several && state.stage == null
    ? { type: 'FeatureCollection', features: found.flatMap((part, n) => lines(part.hops, { tone: n % 2 })) } : null);
  if (!several) return;
  badges = found.map((part) => badge(String(part.stage.nr), endsOf(part)[0], {
    title: `Stage ${part.stage.nr}: ${stageTitle(part.stage)}`, current: part.stage.nr === state.stage,
    onClick: () => pickStage(part.stage.nr) }));
}

/**
 * What depends on which stage is picked: the route on the map, the GPX button, the bar, the chart, the table's
 * mark, the forecast. All of it but the forecast is drawn before this first waits (pickStage counts on that).
 */
async function drawShown({ fit = false } = {}) {
  const { route, back } = card;
  const parts = shownParts();
  const picked = state.stage == null ? null : parts[0]?.stage;
  for (const row of $('card-stages').tBodies[0].rows) row.setAttribute('aria-selected', String(row.dataset.nr === String(state.stage)));
  foldStages();

  // On the map the route stands out already (spotlight); a stage that is picked out gets a band of its own.
  const features = picked ? lines(parts[0].hops) : [];
  setData('chosen', { type: 'FeatureCollection', features });
  drawStagesOnMap();
  if (fit) {
    const box = picked ? bounds(features) : [[route.west, route.south], [route.east, route.north]];
    if (box) fitTo(box, { padding: 60, maxZoom: 14 });
  }

  const km = {};
  for (const hop of parts.flatMap((part) => part.hops)) km[hop.kind] = (km[hop.kind] ?? 0) + hop.length_m / 1000;
  surfaceBar($('card-bar'), $('card-keys'), km);

  $('card-shown').textContent = picked
    ? `Stage ${picked.nr}, ${stageTitle(picked)}: ${fmt(picked.km)} km, ${fmt(picked.up_m)} m up, ${fmt(picked.down_m)} m down${
      config.timed ? `, about ${spell(took(picked))}` : ''}.`
    : '';
  $('card-shown').hidden = !picked;
  wayProfile($('card-chart'), parts, {
    noun: picked ? 'stage' : 'route',
    label: picked ? undefined : (part) => String(part.stage.nr),      // the stages along the chart, as on the map
    what: (hop) => picked || card.stages.length < 2 ? classOf('surface', hop.kind).label.toLowerCase() : `stage ${hop.stage.nr}, ${hop.stage.from} to ${hop.stage.to}`,
  });
  const loop = parts.length === 1 && parts[0].stage.start == null;
  $('card-loop').hidden = !loop;
  $('card-gpx').hidden = !parts.length;
  $('card-gpx').textContent = picked ? `Download GPX of stage ${picked.nr}` : 'Download GPX';

  // By public transport to where what is shown begins, and back from where it ends (transit.js). The card does not wait for it.
  showTransit($('card-transit'), parts.length ? { from: endsOf(parts[0])[0], to: endsOf(parts.at(-1))[1], round: loop } : null);

  // The forecast: where what is shown begins, and at its highest point.
  const table = $('outlook'), note = $('outlook-note');
  table.hidden = true;
  if (!parts.length) { note.textContent = ''; return; }
  const [[lon, lat]] = endsOf(parts[0]), top = highestOf(parts);
  const height = parts[0].heights[0]?.[0]?.[1];
  if (top == null || height == null) { note.textContent = 'No forecast: no heights are known along this route.'; return; }
  const from = picked?.from ?? card.stages[0].from;
  note.textContent = 'Asking Open-Meteo…';
  try {
    const days = await loadOutlook(`${config.id}-${route.id}-${back ? 'back' : 'out'}-${state.stage ?? 'all'}`,
      { lon, lat, height }, { lon: top.at[0], lat: top.at[1], height: top.height });
    if (card?.route !== route || card.back !== back || (picked?.nr ?? null) !== state.stage) return;   // the card has moved on
    const range = ([lo, hi]) => lo == null ? '–' : `${fmt(lo)} to ${degrees(hi)}`.replaceAll('-', '−');
    table.tHead.rows[0].cells[3].textContent = 'Start';
    table.tHead.rows[0].cells[4].textContent = `At ${fmt(top.height)} m`;
    table.tBodies[0].replaceChildren(...days.map((day) => h('tr', {},
      h('td', {}, when(`${day.date}T00:00`, { weekday: 'short', day: 'numeric' })),
      h('td', {}, sky(day.code)),
      h('td', {}, day.wet ? fmt(day.wet, day.wet < 10 ? 1 : 0) : '–'),
      h('td', {}, range(day.start)),
      h('td', {}, range(day.top)),
      h('td', {}, fmt(day.gusts)))));
    table.hidden = false;
    note.textContent = `The next five days at the start in ${from} (${fmt(height)} m) and at the highest point.`;
  } catch (error) {
    note.textContent = `No forecast: ${firstLine(error)}`;
  }
}

/** Reads and draws the card for the route and the direction in `state`. */
async function drawCard({ fit = false } = {}) {
  const route = state.route, back = state.back;
  sync();
  $('card-name').replaceChildren(classKey(route), routeTitle(route.id), ' ', h('small', {}, classTitle(route.class)));
  for (const button of $('card-ways').children) button.setAttribute('aria-checked', String((button.dataset.way === 'back') === back));
  $('card-ways').hidden = route.one_way;
  const ends = back ? [route.to_place, route.from_place] : [route.from_place, route.to_place];
  $('card-way').textContent = ends[0] === ends[1] ? `Round trip from ${ends[0]}` : `${ends[0]} to ${ends[1]}`;
  const waiting = (text) => { $('card-status').textContent = text; $('card-status').hidden = !text; };
  waiting('Reading the stages…');
  try {
    const stages = await stagesOf(route, back);
    const parts = await stageWays(stages);
    if (state.route !== route || state.back !== back) return;       // another card was asked for meanwhile
    card = { route, back, stages, parts };
    if (!stages.some((stage) => stage.nr === state.stage)) state.stage = null;
    drawFacts();
    drawStages();
    waiting('');
    await drawShown({ fit: fit && state.stage != null });
  } catch (error) {
    waiting(firstLine(error));
  }
}

/** Opens the card of a route. `stage` and `back`: the stage that is picked out, the way back. */
export async function showRoute(id, { fit = true, stage = null, back = false } = {}) {
  const [route] = await sql('SELECT * FROM route WHERE id = ?', [Number(id)]);
  if (!route) return false;
  unpoint();
  state.route = route;
  state.back = back && !route.one_way;
  state.stage = stage;
  card = null;
  unfolded = false;
  spotlight(route.id);
  setData('chosen');
  drawStagesOnMap();
  $('route-list').hidden = true;
  $('card').hidden = false;
  showView('routes');
  toTop($('view-routes'));
  for (const box of ['card-facts', 'card-chart', 'card-bar', 'card-keys']) $(box).replaceChildren();
  $('card-stages-box').hidden = $('outlook').hidden = $('card-gpx').hidden = $('card-shown').hidden = $('card-loop').hidden = true;
  $('outlook-note').textContent = '';
  showTransit($('card-transit'), null);
  if (fit && stage == null) fitTo([[route.west, route.south], [route.east, route.north]], { padding: 60, maxZoom: 14 });
  await drawCard({ fit });
  return true;
}

/**
 * Picks a stage of the open route out, or with the stage that is picked already, shows the whole route again.
 * `keep`: the row of the table that was clicked. The stage's own line comes and goes above the table, with the
 * chart, and the row stays where it is on the screen, under the pointer, for the click that lets the stage go again.
 */
export async function pickStage(nr, { keep = null } = {}) {
  if (!card) return;
  state.stage = state.stage === nr ? null : nr;
  sync();
  const top = keep?.getBoundingClientRect().top;
  const drawn = drawShown({ fit: true });
  if (keep && !keep.hidden) $('view-routes').scrollTop += keep.getBoundingClientRect().top - top;   // let go, a row may be folded away
  await drawn;
}

/** The way out or the way back of the open route. */
export async function setWay(back) {
  if (!state.route || state.route.one_way || state.back === back) return;
  state.back = back;
  await drawCard();
}

export function closeRoute() {
  state.route = null;
  state.stage = null;
  state.back = false;
  card = null;
  spotlight(null);
  setData('chosen');
  drawStagesOnMap();
  hover();
  $('card').hidden = true;
  $('route-list').hidden = false;
  sync();
}

/** What the card shows as GPX: a waypoint where each stage begins and ends, and a track per stage (core/way.js). */
export function cardGpx() {
  const parts = card ? shownParts() : [];
  if (!parts.length) return null;
  const stops = parts.map((part) => ({ label: part.stage.from, at: endsOf(part)[0] }));
  stops.push({ label: parts.at(-1).stage.to, at: endsOf(parts.at(-1))[1] });
  return wayGpx({ creator: config.creator, stops: stops.map(({ label, at: [lon, lat] }) => ({ label, lon, lat })), parts });
}

/** The controls of the routes view, once its markup is in the page. */
export function wireRoutes() {
  $('shows').replaceChildren(...shows().map((show) => h('button', {
    type: 'button', 'data-show': show.key, 'aria-pressed': String(show.key === state.show),
    onclick: () => setShow(show.key).then(drawRoutes) }, show.label)));
  for (const th of $('routes').tHead.rows[0].cells) {
    th.addEventListener('click', () => {
      const by = th.dataset.sort;
      state.sort = { by, descending: state.sort.by === by ? !state.sort.descending : !['id', 'name'].includes(by) };
      drawRoutes();
    });
  }
  $('card-close').addEventListener('click', closeRoute);
  for (const button of $('card-ways').children) button.addEventListener('click', () => setWay(button.dataset.way === 'back'));
  $('card-stages-all').addEventListener('click', (event) => {
    unfolded = !unfolded;
    foldStages();
    if (!unfolded) event.currentTarget.scrollIntoView({ block: 'nearest' });    // the table has shrunk away from under it
  });
  $('card-gpx').addEventListener('click', () => {
    const text = cardGpx();
    if (text) download(text, `${config.file}-${state.route.id}${state.stage == null ? '' : `-stage-${state.stage}`}${state.back ? '-back' : ''}.gpx`);
  });
}
