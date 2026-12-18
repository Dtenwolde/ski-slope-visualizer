// The plan view: stops on the map, the shortest way through them over the signposted
// network, its heights and its GPX file.
import { $, h, fmt, metres, bounds, spell, shapeOf } from '../../core/util.js';
import { setData, hover, fitTo, CLICK } from '../../core/map.js';
import { say, fact, firstLine } from '../../core/status.js';
import { showView } from '../../core/panel.js';
import { initial, cameraGiven } from '../../core/url.js';
import { download } from '../../core/gpx.js';
import { stopList } from '../../core/stops.js';
import { isRound, lettersOf, partTitles } from '../../core/round.js';
import { savedTrips } from '../../core/saved.js';
import { wayProfile, wayGpx } from '../../core/way.js';
import { config, pace, tierSteps, tierNamed } from './config.js';
import { state, sync } from './state.js';
import { late, routeTitle } from './tables.js';
import { classOf, splitBar, surfaceBar } from './colourings.js';
import { buildGraph, nearestStop, findWay, pieceLength } from './routing.js';
import { findLoops } from './loops.js';
import { namesOf } from './names.js';
import { twice } from './loops-rank.js';
import { showTransit } from './transit.js';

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
    const graph = await buildGraph(state.tier);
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
let roundFromNext = false;      // a round trip was asked for before there was a start: it is found from the start that is set next
const list = stopList({
  view: 'plan', stops: state.stops,
  called: (stops) => namesOf(stops).map((name) => name.row),
  nearest: async (lon, lat) => {
    await startGraph();
    if (!state.graph) throw new Error('The network could not be linked up.');
    return nearestStop(lon, lat);
  },
  far: () => `No ${one()} within 500 m of that point.`,
  farFromHere: () => `You are not within 500 m of a ${one()} on this map.`,
  picking(on) {
    state.picking = on;
    if (!on) roundFromNext = false;
  },
  changed: (options) => updatePlan(options),
});
// ---- Round trips: found from the start, and leafed through (loops.js). Each is a trip
// through four stops, start to start, so all else here treats it as any other trip.
let rounds = null;          // those found last, each as its stops, for as long as one of them is what is planned
const shownRound = () => rounds?.findIndex((round) => round.length === state.stops.length && round.every((stop, i) => stop.id === state.stops[i].id)) ?? -1;
/** The controls for round trips, as the stops are now. `parts`: the ways of what is planned, once they are found. */
function drawRounds(parts = []) {
  if (!config.loops) return;
  const stops = state.stops;
  // offered before there is a start, from the start, and beside a round trip: not beside a way from one place to another
  $('loop').hidden = stops.length > 1 && !isRound(stops);
  $('loop-label').textContent = ['Or a round trip from the start, of about', 'Or a round trip from here, of about'][stops.length] ?? 'A round trip from A, of about';
  const shown = shownRound();
  if (shown < 0) rounds = null;         // the stops were changed by hand: what was found no longer leads anywhere
  $('loop-nav').hidden = !rounds;
  if (!rounds) return;
  const again = twice(parts);
  $('loop-which').textContent = `Round trip ${shown + 1} of ${rounds.length}${again >= 200 ? ` · ${metres(again)} of it twice` : ''}`;
  $('loop-before').disabled = $('loop-next').disabled = rounds.length < 2;
}

/**
 * Looks for round trips from the start of about so many hours, and shows the best of them.
 * Gives what loops.js found. Without a start yet, the next click on the map sets it, and
 * the round trips are looked for from there.
 */
export async function findRounds(hours = Number($('loop-hours').value)) {
  const [start] = state.stops;
  if (!config.loops) return null;
  const result = $('route-result'), button = $('loop-find');
  $('loop-hours').value = hours;
  if (!start) {
    roundFromNext = true;
    await list.setPicking(true);
    result.textContent = `${CLICK} the map where the round trip should start.`;
    return null;
  }
  if (!state.graph) return null;
  button.disabled = true;
  result.textContent = 'Looking for round trips…';
  try {
    const found = await findLoops(start, hours, state.tier);
    fact('loops', `last round trips: ${fmt(found.ms)} ms, of which ${fmt(found.reachMs ?? 0)} ms for the ${fmt(found.reached)} stops within reach of the start, `
      + `${fmt(found.cornersMs ?? 0)} ms for what lies within reach of the first corners and ${fmt(found.waysMs ?? 0)} ms for the ways of ${found.tried} triangles `
      + `(DuckPGQ ANY SHORTEST, four searches); ${found.loops.length} kept`);
    if (!found.loops.length) {
      result.textContent = `No round trip of about ${hours} ${hours === 1 ? 'hour' : 'hours'} from here${config.tiers ? ` on ${tierSteps()[state.tier].label}` : ''}. `
        + `Try another length${config.tiers && state.tier < tierSteps().length - 1 ? ', or accept more' : ''}.`;
      return found;
    }
    rounds = found.loops.map((loop) => [start, ...loop.via, start]);
    await list.set(rounds[0], { fit: true });
    return found;
  } catch (error) {
    result.textContent = firstLine(error);
    return null;
  } finally {
    button.disabled = false;
  }
}
/** Shows another of the round trips found: the one `by` further on, round and round. */
export function turnRound(by) {
  if (!rounds || shownRound() < 0) return null;
  return list.set(rounds[(shownRound() + by + rounds.length) % rounds.length], { fit: true });
}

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

let planned = null;       // the ride or hike on the map, { stops, parts }, for the GPX file
let saved = null;         // the trips kept on this device, and the button that keeps this one (core/saved.js)
/** What a trip kept on this device is called, and what is said of it. */
function describeTrip() {
  if (!planned) return null;
  const { stops, parts } = planned;
  const legs = parts.filter((part) => part.found).flatMap((part) => part.legs);
  return { name: isRound(stops) ? `Round trip from ${stops[0].label}` : `${stops[0].label} to ${stops.at(-1).label}`,
    about: `${metres(total(legs, 'length_m'))}, about ${spell(total(legs, 'seconds'))}`, kind: config.routes.replace(/ routes$/, '') };
}
/** What is planned and shown, if there is anything: { stops, parts }. */
export const shownPlan = () => planned;
/** What is planned as GPX: a waypoint per stop and a track per part (core/way.js), the stops called as they are told without the list. */
export const gpx = () => planned && wayGpx({ creator: config.creator, parts: planned.parts,
  stops: planned.stops.map((stop, i, all) => ({ ...stop, label: namesOf(all)[i].alone })) });

/** With two stops or more: the way through them, part by part. */
export async function updatePlan({ fit = false } = {}) {
  const result = $('route-result'), steps = $('route-steps');
  const stops = state.stops;
  sync();
  drawRounds();
  steps.replaceChildren();
  surfaceBar($('route-bar'), $('route-keys'), {});
  if (config.categories) {
    splitBar('trail', $('route-cats'), $('route-cat-keys'), {});
    $('route-caution').hidden = true;
  }
  wayProfile($('route-chart'), [], {});
  planned = null;
  saved?.draw();
  $('route-note').hidden = true;
  $('route-gpx').hidden = true;
  hover();
  setData('way');
  showTransit($('route-transit'), null);
  if (!stops.length) { result.textContent = ''; return null; }
  if (!state.graph) { result.textContent = 'The network is still being linked up…'; return null; }
  if (stops.length === 1) {
    if (roundFromNext) {                 // the start of the round trip that was asked for
      roundFromNext = false;
      await findRounds();
      return null;
    }
    result.textContent = `Add an end for a ${config.trip}${config.loops ? ', or ask for a round trip' : ''}.`;
    return null;
  }
  try {
    const started = performance.now();
    const parts = [];
    for (let i = 0; i + 1 < stops.length; i++) {
      parts.push(stops[i].id === stops[i + 1].id ? { found: false, same: true } : await findWay(stops[i].id, stops[i + 1].id, state.tier));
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
      // through several stops: each part under the letters of its two ends, the last of a round trip back at A
      label: (part) => lettersOf(stops).slice(parts.indexOf(part)).slice(0, 2).join('–'),
    });
    if (found.length) planned = { stops: [...stops], parts };
    saved?.draw();
    drawRounds(parts);
    // by public transport to the first stop, and back from the last (transit.js); the result does not wait for it
    if (found.length) showTransit($('route-transit'), { from: [stops[0].lon, stops[0].lat], to: [stops.at(-1).lon, stops.at(-1).lat] });
    $('route-note').hidden = $('route-gpx').hidden = !found.length;

    // a way that takes more than was accepted says so
    const harder = found.filter((part) => part.tier !== part.asked);
    const remark = (part) => part.same ? 'Both stops are the same place.'
      : part.found ? (part.tier === part.asked ? null : `No way on ${part.asked.label}. The easiest way takes ${part.tier.adds}.`)
      : !part.linked ? `No ${one()} connects these two places.`
      : config.wider ? 'No way was found between these two places.'
      : 'No way along the routes as they are signposted: some run one way only. Try the other direction.';
    const several = stops.length > 2;
    const missing = parts.length - found.length;
    const all = found.flatMap((part) => part.legs);
    result.textContent = [
      several ? null : remark(parts[0]),
      several && missing ? `${missing} of ${parts.length} parts ${missing === 1 ? 'has' : 'have'} no way.` : null,
      several && harder.length
        ? `${harder.length} of ${parts.length} parts ${harder.length === 1 ? 'has' : 'have'} no way on ${harder[0].asked.label} and ${harder.length === 1 ? 'takes' : 'take'} ${
          tierSteps()[Math.max(...harder.map((part) => tierSteps().indexOf(part.tier)))].adds}.`
        : null,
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
    const titles = partTitles(stops, namesOf(stops).map((name) => name.short));
    steps.replaceChildren(...parts.map((part, i) => {
      const title = several ? titles[i] : 'Steps';
      if (!part.found) return several ? h('div', { class: 'part' }, h('b', {}, title), h('small', {}, remark(part))) : null;
      const about = [several ? `${metres(total(part.legs, 'length_m'))}, about ${spell(total(part.legs, 'seconds'))}` : null,
        `${part.legs.length} ${part.legs.length === 1 ? 'step' : 'steps'}`,
        several && part.tier !== part.asked ? `takes ${part.tier.adds}` : null];
      return h('details', { class: 'part', open },
        h('summary', {}, h('b', {}, title), h('small', {}, about.filter(Boolean).join(' · '))),
        h('ol', {}, ...part.legs.map(legItem)));
    }).filter(Boolean));
    if (fit) {
      const box = bounds(features);
      if (box) fitTo(box, { padding: 90, maxZoom: 14.5, keep: stops.map((stop) => [stop.lon, stop.lat]) });
    }
    return { parts };
  } catch (error) {
    result.textContent = firstLine(error);
    return null;
  }
}

/** Sets what a trip may take, by the key of one of the mode's tiers, and finds the way again. */
export function setTier(key) {
  if (!config.tiers) return null;
  state.tier = tierNamed(key);
  $('tier').value = state.tier;
  return updatePlan();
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
  $('route-note').lastElementChild.textContent = `The shortest way over ${config.tiers ? 'the trails you accept' : over()}. Its time is counted at ${pace()}.`;
  if (config.tiers) {
    // What a trip may take: the address says it where it is not the usual.
    state.tier = tierNamed(initial.tier);
    for (const [i, step] of tierSteps().entries()) $('tier').append(h('option', { value: i }, step.label));
    $('tier').value = state.tier;
    $('tier').addEventListener('change', (event) => setTier(tierSteps()[event.target.value].key));
  }
  if (config.loops) {
    for (const hours of config.loops.hours) $('loop-hours').append(h('option', { value: hours }, `${hours} ${hours === 1 ? 'hour' : 'hours'}`));
    $('loop-hours').value = config.loops.usual;
    $('loop-find').addEventListener('click', () => findRounds());
    $('loop-before').addEventListener('click', () => turnRound(-1));
    $('loop-next').addEventListener('click', () => turnRound(1));
    drawRounds();
  }
  $('route-gpx').addEventListener('click', () => {
    const text = gpx();
    if (text) download(text, `${config.file}-${config.trip}.gpx`);
  });
  list.wire();
  saved = savedTrips({ describe: describeTrip });
}
