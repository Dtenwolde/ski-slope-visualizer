// The route view: stops on the map, the way through them part by part, its heights and its GPX file.
import { $, h, fmt, metres, collection, bounds, lit, counted, spell, points, shapeOf } from '../../core/util.js';
import { sql } from '../../core/db.js';
import { setData, setVisible, hover, fitTo } from '../../core/map.js';
import { status, say, fact, firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { initial, cameraGiven } from '../../core/url.js';
import { download } from '../../core/gpx.js';
import { stopList } from '../../core/stops.js';
import { isRound, partTitles } from '../../core/round.js';
import { savedTrips } from '../../core/saved.js';
import { wayProfile, wayGpx } from '../../core/way.js';
import { state, sync } from './state.js';
import { late } from './tables.js';
import { buildGraph, nearestNode, findRoute, findReach, heightsAlong, TIERS } from './routing.js';
import { classOf, runTitle, pisteBar } from './piste.js';
import { DANGER, DANGER_SOURCE, UNPATROLLED } from './danger.js';

let stationsLoaded = false;

// The stops: their list, their pins, and the clicks on the map that set them (core/stops.js).
const list = stopList({
  view: 'route', stops: state.stops,
  nearest: async (lon, lat) => { await late.places.need(); return nearestNode(lon, lat); },
  far: 'No lift or run within 400 m of that point.',
  farFromHere: 'You are not within 400 m of a lift or a run on this map.',
  // While a stop is being picked, the lift stations are on the map.
  async picking(on) {
    state.picking = on;
    if (on && !stationsLoaded) {
      try {
        await late.places.need();
        setData('stations', points(await sql("SELECT label, lon, lat FROM node WHERE label LIKE '%station)'")));
        stationsLoaded = true;
      } catch (error) {
        status(firstLine(error), true);
      }
    }
    setVisible('stations', on);
  },
  changed: (options) => updateRoute(options),
});
export const setPicking = list.setPicking, addStop = list.add, placeStop = list.place, startFromHere = list.fromHere, removeStop = list.remove, moveStop = list.move, clearRoute = list.clear;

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
  const point = () => hover(leg.shapes.filter(Boolean).map((shape) => ({ type: 'Feature', geometry: shapeOf(shape), properties: { kind: 'leg' } })));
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

let routed = null;        // the route on the map, { stops, parts }, for the GPX file
let saved = null;         // the trips kept on this device, and the button that keeps this one (core/saved.js)
/** What a route kept on this device is called, and what is said of it. */
function describeRoute() {
  if (!routed) return null;
  const { stops, parts } = routed;
  const legs = parts.filter((part) => part.found).flatMap((part) => part.legs);
  return { name: isRound(stops) ? `Round trip from ${stops[0].label}` : `${stops[0].label} to ${stops.at(-1).label}`,
    about: `${metres(length(legs))}, about ${spell(seconds(legs))}`, kind: 'ski' };
}
/** The route that is shown, if there is one: { stops, parts }. */
export const shownRoute = () => routed;

/** The route on the map as GPX: a waypoint per stop and a track per part (core/way.js). */
export const gpx = () => routed && wayGpx({ creator: 'Swiss ski runs', ...routed });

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

/** The heights along the whole route as one chart (core/way.js). */
const drawRouteProfile = (parts) => wayProfile($('route-chart'), parts, {
  what: (hop) => hop.kind === 'run' ? runTitle(hop) : hop.kind === 'walk' ? 'on foot' : liftName(hop),
});
function downloadGpx() {
  const text = gpx();
  if (text) download(text, 'ski-route.gpx');
}

/** With one stop: what can be reached from it. With more: the route through them, part by part. */
export async function updateRoute({ fit = false } = {}) {
  const result = $('route-result'), steps = $('route-steps');
  const stops = state.stops;
  sync();
  steps.replaceChildren();
  pisteBar($('route-bar'), []);
  drawRouteProfile([]);
  $('route-danger').hidden = true;
  routed = null;
  saved?.draw();
  $('route-note').hidden = true;
  $('route-gpx').hidden = true;
  hover();
  setData('route'); setData('reach');
  if (!stops.length) { result.textContent = ''; return null; }
  if (!state.graph) { result.textContent = 'Lifts and runs are still being linked up…'; return null; }
  const tier = TIERS[state.tier];
  try {
    if (stops.length === 1) {
      const reach = await findReach(stops[0].id, state.tier);
      setData('reach', collection(reach.hops));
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
    setData('route', shapes);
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
    saved?.draw();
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
      several && harder ? `${count(harder, `no way on ${tier.label}`)} and ${harder === 1 ? 'takes' : 'take'} harder runs.` : null,
      found.length
        ? `${metres(length(all))}${several ? ' in all' : ''}, about ${spell(seconds(all))}: ${skiing(all)}${counted(all.filter(isLift).length, 'lift')}.`
        : null].filter(Boolean).join(' ');
    // The skiing by piste colour, as one bar.
    pisteBar($('route-bar'), ['green', 'blue', 'red', 'black', 'yellow', 'unknown']
      .map((colour) => [colour, length(all, (leg) => isRun(leg) && (leg.colour ?? 'unknown') === colour) / 1000])
      .filter(([, km]) => km > 0));

    // One line per part; its steps open under it. A short route shows them straight away.
    const open = all.length <= 8;
    const titles = partTitles(stops);          // the last part of a round trip is headed "back to" its start
    steps.replaceChildren(...parts.map((part, i) => {
      const title = several ? titles[i] : 'Steps';
      if (!part.found) return several ? h('div', { class: 'part' }, h('b', {}, title), h('small', {}, remark(part))) : null;
      const about = [several ? `${metres(length(part.legs))}, about ${spell(seconds(part.legs))}` : null,
        counted(part.legs.length, 'step'), several ? remark(part) : null];
      return h('details', { class: 'part', open },
        h('summary', {}, h('b', {}, title), h('small', {}, about.filter(Boolean).join(' · '))),
        h('ol', {}, ...part.legs.map(legItem)));
    }).filter(Boolean));
    if (fit) {
      const box = bounds(shapes.features);
      if (box) fitTo(box, { padding: 90, maxZoom: 14.5, keep: stops.map((stop) => [stop.lon, stop.lat]) });
    }
    return { parts };
  } catch (error) {
    result.textContent = firstLine(error);
    return null;
  }
}

export async function startGraph() {
  try {
    await late.places.start();
    const graph = await buildGraph();
    state.graph = true;
    fact('graph', `lifts and runs as a graph of ${fmt(graph.stops)} stops and ${fmt(graph.edges)} edges, built in ${fmt(graph.ms / 1000, 1)} s (DuckPGQ)`);
  } catch (error) {
    say('graph', `No routing: ${firstLine(error)}`, true);
  }
}

/** Brings back the route that the address carries, once the lifts and runs are linked up. */
export async function restoreRoute() {
  const tier = TIERS.findIndex((t) => t.key === initial.tier);
  if (tier >= 0) { state.tier = tier; $('tier').value = tier; }
  // "from" and "to" are what earlier links carried
  await list.restore(initial.stops ?? [initial.from, initial.to].filter(Boolean).join(';'));
  if (state.stops.length) {
    showView('route');
    await updateRoute({ fit: !cameraGiven });
  }
  showView(initial.tab);
}

/** The controls of the route view, once its markup is in the page. */
export function wireRoute() {
  for (const [i, tier] of TIERS.entries()) $('tier').append(h('option', { value: i }, tier.label));
  $('tier').addEventListener('change', (event) => { state.tier = Number(event.target.value); updateRoute(); });
  $('route-gpx').addEventListener('click', downloadGpx);
  list.wire();
  saved = savedTrips({ describe: describeRoute });
}
