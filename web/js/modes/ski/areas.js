// The ski areas: the table of them, and one area's card with its snow and its forecast.
import { $, h, fmt, degrees, when, swissTime, points } from '../../core/util.js';
import { sql, plainSql } from '../../core/db.js';
import { map, setData, hover, mark } from '../../core/map.js';
import { firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { toTop } from '../../core/layout.js';
import { lineChart } from '../../core/chart.js';
import { sky } from '../../core/forecast.js';
import { state, sync } from './state.js';
import { pisteBar } from './piste.js';
import { DANGER } from './danger.js';
import { loadForecast } from './weather.js';

const SORTS = { name: 'a.name', km: 'a.downhill_km', snow_next_cm: 'w.snow_next_cm', snow_depth_cm: 'a.snow_depth_cm' };

export async function drawAreas() {
  const { by, descending } = state.sort;
  const rows = await plainSql(`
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

export async function drawSnowCircles() {
  const rows = await sql(`
    SELECT a.id, a.name, w.snow_next_cm, w.snow_past_cm, a.lon, a.lat
    FROM ski_areas a JOIN area_weather w ON w.ski_area_id = a.id`);
  setData('snow', points(rows));
}

const range = (lo, hi) => lo == null ? '–' : `${fmt(lo)} to ${fmt(hi)}`.replaceAll('-', '−');

export async function selectArea(id, { fly = true } = {}) {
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
  toTop($('view-areas'));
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

export function closeArea() {
  state.area = null;
  $('area-card').hidden = true;
  $('area-list').hidden = false;
  sync();
}

/** The controls of the areas view, once its markup is in the page. */
export function wireAreas() {
  for (const th of $('areas').tHead.rows[0].cells) {
    th.addEventListener('click', () => {
      const by = th.dataset.sort;
      state.sort = { by, descending: state.sort.by === by ? !state.sort.descending : by !== 'name' };
      drawAreas();
    });
  }
  $('area-close').addEventListener('click', closeArea);
}
