// The plan view: stops on the map, the shortest way through them over the signposted
// network, its heights and its GPX file.
import { $, h, fmt, metres, bounds, spell, shapeOf } from '../../core/util.js';
import { setData, hover, fitTo } from '../../core/map.js';
import { say, fact, firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { initial, cameraGiven } from '../../core/url.js';
import { download } from '../../core/gpx.js';
import { stopList } from '../../core/stops.js';
import { wayProfile, wayGpx } from '../../core/way.js';
import { config, pace } from './config.js';
import { state, sync } from './state.js';
import { late, routeTitle } from './tables.js';
import { classOf, splitBar, surfaceBar } from './colourings.js';
import { buildGraph, nearestStop, findWay, pieceLength } from './routing.js';

/** What a trip runs over, and what one way of that is called. */
const over = () => config.wider?.over ?? 'signposted routes';
const one = () => config.wider?.one ?? 'signposted route';

// ---- The graph: built once. Of the routes' own network behind the first picture; of a
// wider network when someone turns to planning, since it is of the whole country.
let linking = null;
async function link() {
  const result = $('route-result');
  const waiting = config.wider ? `Linking up ${over()}…` : '';
  try {
    if (config.wider) {
      if (!result.textContent) result.textContent = waiting;
    } else {
      await late.pieces.start();
      await late.profiles.start();
    }
    await late.places.start();
    const graph = await buildGraph();
    state.graph = true;
    fact('graph', `${config.wider ? over() : 'the network'} as a graph of ${fmt(graph.stops)} stops and ${fmt(graph.units)} edges, built in ${fmt(graph.ms / 1000, 1)} s `
      + `(DuckPGQ: ${fmt(graph.loadMs)} ms to load it, ${fmt(graph.tablesMs)} ms for the tables, ${fmt(graph.componentsMs)} ms for the connected components`
      + `${config.wider ? `; ${fmt(graph.linksMs)} ms before that for the list of its edges` : ''})`);
    return graph;
  } catch (error) {
    say('graph', `No planning: ${firstLine(error)}`, true);
    return null;
  } finally {
    if (waiting && result.textContent === waiting) result.textContent = '';
  }
}
/** Links the network up, once. Resolves when it is done, with or without success (state.graph). */
export const startGraph = () => (linking ??= link());

// ---- The stops: their list, their pins, and the clicks on the map that set them (core/stops.js).
const list = stopList({
  view: 'plan', stops: state.stops,
  nearest: async (lon, lat) => {
    await startGraph();
    if (!state.graph) throw new Error('The network could not be linked up.');
    return nearestStop(lon, lat);
  },
  far: () => `No ${one()} within 500 m of that point.`,
  farFromHere: () => `You are not within 500 m of a ${one()} on this map.`,
  picking(on) { state.picking = on; },
  changed: (options) => updatePlan(options),
});
export const setPicking = list.setPicking, addStop = list.add, placeStop = list.place, startFromHere = list.fromHere, removeStop = list.remove, moveStop = list.move, clearPlan = list.clear;

const rise = (leg) => [leg.up_m >= 10 ? `${fmt(leg.up_m)} m up` : null, leg.down_m >= 10 ? `${fmt(leg.down_m)} m down` : null].filter(Boolean).join(', ');
/** What a leg is called: the route it follows, or what it is carried by; on no route, how it is signposted where that is known. */
function legTitle(leg) {
  if (leg.carried) return `By ${leg.surface}`;
  if (!leg.routes.length) return config.categories ? classOf('trail', leg.category ?? 0).label : 'Link between routes';
  const [main, ...more] = [...leg.routes].sort((a, b) => a - b);        // the lowest number is the highest class
  return more.length ? `${routeTitle(main)} (also ${more.join(', ')})` : routeTitle(main);
}
/** One step of the way. Pointing at it shows its stretch on the map. */
function legItem(leg) {
  const point = () => hover(leg.shapes.map((shape) => ({ type: 'Feature', geometry: shapeOf(shape), properties: {} })));
  return h('li', { tabindex: 0, onmouseenter: point, onmouseleave: () => hover(), onfocus: point, onblur: () => hover() },
    legTitle(leg), ' ', h('small', {}, [metres(leg.length_m), rise(leg), spell(leg.seconds)].filter(Boolean).join(', ')));
}
const total = (legs, key) => legs.reduce((sum, leg) => sum + leg[key], 0);
const letter = (i) => String.fromCharCode(65 + i);          // the stops' letters, as their pins have them

let planned = null;       // the ride or hike on the map, { stops, parts }, for the GPX file
/** What is planned and shown, if there is anything: { stops, parts }. */
export const shownPlan = () => planned;
/** What is planned as GPX: a waypoint per stop and a track per part (core/way.js). */
export const gpx = () => planned && wayGpx({ creator: config.creator, ...planned });

/** With two stops or more: the way through them, part by part. */
export async function updatePlan({ fit = false } = {}) {
  const result = $('route-result'), steps = $('route-steps');
  const stops = state.stops;
  sync();
  steps.replaceChildren();
  surfaceBar($('route-bar'), $('route-keys'), {});
  if (config.categories) {
    splitBar('trail', $('route-cats'), $('route-cat-keys'), {});
    $('route-caution').hidden = true;
  }
  wayProfile($('route-chart'), [], {});
  planned = null;
  $('route-note').hidden = true;
  $('route-gpx').hidden = true;
  hover();
  setData('way');
  if (!stops.length) { result.textContent = ''; return null; }
  if (!state.graph) { result.textContent = 'The network is still being linked up…'; return null; }
  if (stops.length === 1) { result.textContent = `Add an end for a ${config.trip}.`; return null; }
  try {
    const started = performance.now();
    const parts = [];
    for (let i = 0; i + 1 < stops.length; i++) {
      parts.push(stops[i].id === stops[i + 1].id ? { found: false, same: true } : await findWay(stops[i].id, stops[i + 1].id));
    }
    const found = parts.filter((part) => part.found);
    fact('plan', `last ${config.trip}: ${fmt(performance.now() - started)} ms, of which ${fmt(total(found, 'searchMs'))} ms finding the way `
      + `(DuckPGQ ANY SHORTEST, shortest to within about ${pieceLength()} m per stretch)`
      + `${config.wider ? `, ${fmt(total(found, 'readMs'))} ms reading the regions it runs through` : ''} and ${fmt(total(found, 'shapesMs'))} ms for its lines and heights`);
    const features = found.flatMap((part) => part.hops.map((hop) => ({ type: 'Feature', geometry: shapeOf(hop.shape), properties: {} })));
    setData('way', { type: 'FeatureCollection', features });
    wayProfile($('route-chart'), parts, {
      noun: config.trip,
      what: (hop) => hop.carried ? `by ${hop.surface}` : [
        config.categories && hop.category ? classOf('trail', hop.category).label.toLowerCase() : null,
        classOf('surface', hop.kind).label.toLowerCase(),
        hop.routes.length ? routeTitle(Math.min(...hop.routes)) : null].filter(Boolean).join(', '),
      // through several stops: each part under the letters of its two ends
      label: (part) => `${letter(parts.indexOf(part))}–${letter(parts.indexOf(part) + 1)}`,
    });
    if (found.length) planned = { stops: [...stops], parts };
    $('route-note').hidden = $('route-gpx').hidden = !found.length;

    const remark = (part) => part.same ? 'Both stops are the same place.'
      : part.found ? null
      : !part.linked ? `No ${one()} connects these two places.`
      : config.wider ? 'No way was found between these two places.'
      : 'No way along the routes as they are signposted: some run one way only. Try the other direction.';
    const several = stops.length > 2;
    const missing = parts.length - found.length;
    const all = found.flatMap((part) => part.legs);
    result.textContent = [
      several ? null : remark(parts[0]),
      several && missing ? `${missing} of ${parts.length} parts ${missing === 1 ? 'has' : 'have'} no way.` : null,
      found.length
        ? `${metres(total(all, 'length_m'))}${several ? ' in all' : ''}, about ${spell(total(all, 'seconds'))}: ${fmt(total(all, 'up_m'))} m up, ${fmt(total(all, 'down_m'))} m down.`
        : null].filter(Boolean).join(' ');
    // What the way is made of, as one bar; and how it is signposted, where that is known, as another.
    const km = {}, signposted = {};
    for (const hop of found.flatMap((part) => part.hops)) {
      km[hop.kind] = (km[hop.kind] ?? 0) + hop.length_m / 1000;
      signposted[hop.category ?? 0] = (signposted[hop.category ?? 0] ?? 0) + hop.length_m / 1000;
    }
    surfaceBar($('route-bar'), $('route-keys'), km);
    if (config.categories) {
      splitBar('trail', $('route-cats'), $('route-cat-keys'), signposted);
      // what a category asks of whoever goes there, where the way runs over it
      const asking = config.categories.classes.filter((klass) => klass.caution && signposted[klass.key] >= 0.05);
      $('route-caution').replaceChildren(...asking.flatMap((klass) =>
        [h('b', {}, `${fmt(signposted[klass.key], 1)} km of ${klass.label.toLowerCase()}. `), `${klass.caution} `]));
      $('route-caution').hidden = !asking.length;
    }

    // One line per part; its steps open under it. A short way shows them straight away.
    const open = all.length <= 8;
    steps.replaceChildren(...parts.map((part, i) => {
      const title = several ? `${stops[i].label} to ${stops[i + 1].label}` : 'Steps';
      if (!part.found) return several ? h('div', { class: 'part' }, h('b', {}, title), h('small', {}, remark(part))) : null;
      const about = [several ? `${metres(total(part.legs, 'length_m'))}, about ${spell(total(part.legs, 'seconds'))}` : null,
        `${part.legs.length} ${part.legs.length === 1 ? 'step' : 'steps'}`];
      return h('details', { class: 'part', open },
        h('summary', {}, h('b', {}, title), h('small', {}, about.filter(Boolean).join(' · '))),
        h('ol', {}, ...part.legs.map(legItem)));
    }).filter(Boolean));
    if (fit) {
      const box = bounds(features);
      if (box) fitTo(box, { padding: 90, maxZoom: 14.5 });
    }
    return { parts };
  } catch (error) {
    result.textContent = firstLine(error);
    return null;
  }
}

/** Brings back the stops that the address carries, once the network is linked up. */
export async function restorePlan() {
  if (!state.graph || !initial.stops) return;
  await list.restore(initial.stops);
  if (state.stops.length) {
    showView('plan');
    await updatePlan({ fit: !cameraGiven });
  }
  showView(initial.tab);
}

/** The controls of the plan view, once its markup is in the page. */
export function wirePlan() {
  $('route-note').textContent = `The shortest way over ${over()}. Times are rough: ${pace()}, no breaks.`;
  $('route-gpx').addEventListener('click', () => {
    const text = gpx();
    if (text) download(text, `${config.file}-${config.trip}.gpx`);
  });
  list.wire();
}
