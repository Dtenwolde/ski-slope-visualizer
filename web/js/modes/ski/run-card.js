// One run: its card in the panel, with its profile and what the avalanche bulletin says of it.
import { $, h, fmt, metres, locator, swissTime, shapeOf } from '../../core/util.js';
import { sql } from '../../core/db.js';
import { map, hover, mark, fitTo, CLICK } from '../../core/map.js';
import { status, firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { toTop } from '../../core/layout.js';
import { lineChart } from '../../core/chart.js';
import { state, sync } from './state.js';
import { late } from './tables.js';
import { RUN_COLUMNS } from './runs.js';
import { classOf, runTitle, COMPASS } from './piste.js';
import { DANGER, DANGER_SOURCE, UNPATROLLED } from './danger.js';
import { dangerOn } from './weather.js';

export async function showRun(p) {
  state.run = p.id;
  $('run').hidden = false;
  $('run-hint').hidden = true;
  $('run-name').textContent = runTitle(p);
  showView('runs');
  toTop($('view-runs'));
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
    sql('SELECT ST_AsWKB(geometry) AS shape FROM runs WHERE id = ?', [p.id]),
  ]);
  if (state.run !== p.id) return;
  const points = profile.map((point, i) => {
    const a = profile[Math.max(i - 1, 0)], b = profile[Math.min(i + 1, profile.length - 1)];
    return { ...point, slope: b.x > a.x ? 100 * Math.abs(a.y - b.y) / (b.x - a.x) : 0 };
  });
  const total = points.at(-1)?.x ?? 0;
  // The profile follows the run's line, so a distance on the chart is a place on the map.
  const shape = line?.shape ? shapeOf(line.shape) : null;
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

/**
 * On an itinerary's card: what today's avalanche bulletin says for where it lies. From
 * level 3 it comes with a warning, if the run reaches the heights the level is given for.
 */
export async function drawRunDanger() {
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

export function closeRun() {
  state.run = null;
  $('run-danger').hidden = true;
  $('run').hidden = true;
  $('run-hint').hidden = false;
  map.setFilter('run-selected', ['==', ['get', 'id'], '']);
  hover();
  sync();
}

export async function showRunById(id, { fit = true } = {}) {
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

/** The controls of the card, once its markup is in the page. */
export function wireRunCard() {
  $('run-hint').textContent = `${CLICK} a run on the map for its length, gradient and elevation profile.`;
  $('run-close').addEventListener('click', closeRun);
}
