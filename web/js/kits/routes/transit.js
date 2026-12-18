// Getting to a ride or a hike and back from where it ends, by public transport: the stop
// nearest to its start and the one nearest to its end, SBB's timetable to the first and
// from the second back to it, and the next connections back.
//
// The stops are the Federal Office of Transport's list of every station and stop in the
// country (scripts/transit/build.sql): one file for all the modes of this kit, in a
// folder of its own beside theirs, read when the first trip is shown.
//
// The connections come from transport.opendata.ch, a timetable service that a browser may
// ask directly, without a key. It is free and shared by many, and asks whoever uses it to
// keep what can be kept. So it is asked only once its place in the panel is looked at,
// once for a pair of stops, and the answer is kept for five minutes. Without an answer
// the links are all there is, and nothing is said of it: SBB's own page has every
// connection anyway.
import { h, metres, spell } from '../../core/util.js';
import { sql, withFile } from '../../core/db.js';
import { dataFiles } from '../../core/files.js';
import { later } from '../../core/later.js';
import { cached } from '../../core/forecast.js';
import { timetable, connectionsUrl, upcoming } from './timetable.js';

const FOLDER = 'transit';                 // data/transit/, beside the modes' folders
/** How far from an end its stop may lie, as the crow flies: further than this is no way to get there. */
const FAR_M = 5000;
/** How much nearer than it is a railway station counts, when the nearest stop is looked for. */
const STATION_M = 150;
/** How many connections back are shown, and how long an answer is good for. */
const SHOWN = 3, KEEP_MIN = 5;
/** How long a trip has to stay in the panel before its connections are asked for: a stop that is being dragged asks for none. */
const SETTLE_MS = 700;

const STOPS_SOURCE = 'https://data.geo.admin.ch/browser/index.html#/collections/ch.bav.haltestellen-oev';

// ---- The stops.
// What stops at one, by the letters the list has for it (scripts/transit/build.sql).
const MEANS = { A: 'bus', B: 'train', C: 'tram', D: 'metro', E: 'rack railway', F: 'funicular', G: 'cable car', H: 'chairlift', I: 'boat', J: 'lift' };
const listed = new Intl.ListFormat('en-GB', { type: 'conjunction' });
/** "bus", "train and cable car"; nothing for a means the page has no word for. */
const meansOf = (letters) => listed.format([...letters ?? ''].map((letter) => MEANS[letter]).filter(Boolean));

let files = null;
const stops = later('the stops of public transport', async () => {
  files ??= dataFiles(FOLDER);
  await withFile('transit-stops.parquet', await files.file('stops'), (path) => sql(`
    CREATE OR REPLACE TABLE transit_stop AS
    SELECT number, name, means, x / 1e5 AS lon, y / 1e5 AS lat FROM read_parquet('${path}')`));
});

/**
 * Whether the stops are to be had: with a connection, or without one if the browser kept
 * them on an earlier visit (core/files.js). Asked first, so that a page without a
 * connection asks for nothing that it will not get.
 */
async function withinReach() {
  if (navigator.onLine !== false) return true;
  const list = new URL(`data/${FOLDER}/manifest.json`, location.href);
  return Boolean(await globalThis.caches?.match(list).catch(() => null));
}

/**
 * The stop nearest to a place as the crow flies, if one is within FAR_M:
 * { number, name, means, lon, lat, away_m }. A railway station counts as STATION_M nearer
 * than it is: a way that ends at "Sargans, Bahnhof", the bus stop in front of the station,
 * ends at Sargans.
 */
async function nearest([lon, lat]) {
  const x = Number(lon), y = Number(lat);
  // only what lies in a box around the place is measured: 0.07° of longitude and 0.046° of latitude are some 5 km here
  const [stop] = await sql(`
    SELECT number, name, means, lon, lat, ST_Distance_Spheroid(ST_Point(lon, lat), ST_Point(${x}, ${y})) AS away_m
    FROM transit_stop
    WHERE lon BETWEEN ${x - 0.07} AND ${x + 0.07} AND lat BETWEEN ${y - 0.046} AND ${y + 0.046}
    ORDER BY away_m - CASE WHEN contains(means, 'B') THEN ${STATION_M} ELSE 0 END, number LIMIT 1`);
  return stop && stop.away_m <= FAR_M ? stop : null;
}

/** A link that opens beside the page, and does not say where it was followed from. */
const link = (href, text, title) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', title }, text);

// ---- The next connections back.
/** From one stop to another, those that have not left yet (timetable.js has what one is). */
async function connections(from, to) {
  // one more than is shown: an answer that was kept may have lost its first to the clock
  const answer = await cached(sessionStorage, `ski-transit-${from.number}-${to.number}`, connectionsUrl(from, to, SHOWN + 1), KEEP_MIN);
  return upcoming(answer, from, to, { most: SHOWN });
}
const connectionItem = (c) => h('li', {},
  h('b', {}, `${c.day ? `${c.day} ` : ''}${c.leaves}`), ` – ${c.arrives} `,
  h('small', {}, [c.seconds ? spell(c.seconds) : null, c.changes ? `${c.changes} ${c.changes === 1 ? 'change' : 'changes'}` : 'direct',
    c.from ? `from ${c.from}` : null, c.to ? `to ${c.to}` : null].filter(Boolean).join(', ')));

// ---- A question is asked when its place in the panel comes into sight, and not before:
// most who open a card never look that far down.
const asking = new WeakMap();           // box -> what to do once it is seen
const sight = globalThis.IntersectionObserver && new IntersectionObserver((entries) => {
  for (const entry of entries.filter((e) => e.isIntersecting)) {
    sight.unobserve(entry.target);
    asking.get(entry.target)?.();
    asking.delete(entry.target);
  }
});
function whenSeen(box, run) {
  if (!sight) { run(); return; }
  asking.set(box, run);
  sight.observe(box);
}

// ---- The block in the panel.
const shown = new WeakMap();            // box -> the trip it is to show: a later one overtakes an earlier

/** A stop in words: its name, what stops there, how far it is from the end it serves, to ten metres. */
const stopLine = (stop, end) => [h('b', {}, stop.name), ` ${[meansOf(stop.means) && `(${meansOf(stop.means)})`,
  `${metres(Math.max(10, Math.round(stop.away_m / 10) * 10))} from the ${end}`].filter(Boolean).join(', ')}. `];
const row = (term, ...said) => [h('dt', {}, term), h('dd', {}, ...said)];

/**
 * Shows in `box` how to get to a trip and back by public transport, or empties it.
 *   trip   { from: [lon, lat], to: [lon, lat], round }: where it starts and where it ends,
 *          and whether it is a round trip, which ends where it starts wherever it is
 *          drawn to; or null
 * Never fails: where the stops cannot be read, the box stays empty.
 */
export async function showTransit(box, trip) {
  const mine = {};
  shown.set(box, mine);
  const overtaken = () => shown.get(box) !== mine;
  const clear = () => { box.hidden = true; box.replaceChildren(); };
  sight?.unobserve(box);
  asking.delete(box);
  if (!trip) { clear(); return; }
  try {
    if (!(await withinReach())) { if (!overtaken()) clear(); return; }
    await stops.start();
    const start = await nearest(trip.from), end = trip.round ? start : await nearest(trip.to);
    if (overtaken()) return;

    const none = (where) => `No stop within ${FAR_M / 1000} km of the ${where}.`;
    const rows = [];
    let next = null;                    // where the connections back go, if there is a way back to ask for
    if (!start && !end) {
      rows.push(...row('Getting there', none('start or the end')));
    } else if (start && end && start.number === end.number) {
      // a round trip, or one that ends a few steps from where it began
      rows.push(...row('Getting there and back', ...stopLine(start, 'start'),
        link(timetable(null, start), `Timetable to ${start.name}`, 'SBB\'s timetable, with this stop as the destination')));
    } else {
      rows.push(...row('Getting there', ...(start
        ? [...stopLine(start, 'start'), link(timetable(null, start), `Timetable to ${start.name}`, 'SBB\'s timetable, with this stop as the destination')]
        : [none('start')])));
      next = start && end ? h('div', { class: 'next', hidden: true }) : null;
      rows.push(...row('Back to the start', ...(end
        ? [...stopLine(end, 'end'), link(timetable(end, start), start ? `Timetable back to ${start.name}` : `Timetable from ${end.name}`,
          start ? 'SBB\'s timetable from this stop back to the one at the start' : 'SBB\'s timetable, with this stop as the origin'), next]
        : [none('end')])));
    }
    box.replaceChildren(
      h('h3', {}, 'By public transport'),
      h('dl', {}, ...rows),
      start || end ? h('p', { class: 'note' }, 'Distances as the crow flies: the way to a stop may be longer. Stops: ',
        link(STOPS_SOURCE, 'Federal Office of Transport'), '.') : null);
    box.hidden = false;

    if (!next || navigator.onLine === false) return;
    whenSeen(box, async () => {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      if (overtaken()) return;
      const found = await connections(end, start).catch(() => []);
      if (overtaken() || !found.length) return;
      next.replaceChildren(
        h('ol', { 'aria-label': 'The next connections back' }, ...found.map(connectionItem)),
        h('small', {}, 'The next connections. Timetable data: ', link('https://opentransportdata.swiss/', 'opentransportdata.swiss'), '.'));
      next.hidden = false;
    });
  } catch {
    if (!overtaken()) clear();
  }
}
