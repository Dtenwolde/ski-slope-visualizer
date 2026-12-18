// The way by public transport: SBB's timetable page as it is filled in, and what is made
// of the timetable service's answer (web/js/kits/routes/timetable.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { timetable, connectionsUrl, upcoming, aside, ASIDE_M } from '../../web/js/kits/routes/timetable.js';

const bus = { number: 8576510, name: 'Grindelwald, Bahnhof' };
const station = { number: 8507384, name: 'Lauterbrunnen' };
const lift = { number: 8507350, name: 'Grindelwald (Firstbahn)' };

test('SBB\'s timetable is asked by the names of the stops, and searched only between two of them', () => {
  assert.equal(timetable(bus, station),
    'https://www.sbb.ch/en/buying/pages/fahrplan/fahrplan.xhtml?von=Grindelwald%2C%20Bahnhof&nach=Lauterbrunnen&suche=true');
  assert.equal(timetable(null, station), 'https://www.sbb.ch/en/buying/pages/fahrplan/fahrplan.xhtml?nach=Lauterbrunnen');
  assert.equal(timetable(lift, null), 'https://www.sbb.ch/en/buying/pages/fahrplan/fahrplan.xhtml?von=Grindelwald%20(Firstbahn)');
  // a name is one field, whatever is in it
  const odd = new URL(timetable({ name: 'A & B / C?' }, { name: 'Val-d\'Illiez, Les Ayers' }));
  assert.deepEqual([...odd.searchParams], [['von', 'A & B / C?'], ['nach', 'Val-d\'Illiez, Les Ayers'], ['suche', 'true']]);
});

test('the timetable service is asked by the numbers of the stops, for no more than is shown', () => {
  const url = new URL(connectionsUrl(bus, station, 4));
  assert.equal(url.origin + url.pathname, 'https://transport.opendata.ch/v1/connections');
  assert.equal(url.searchParams.get('from'), '8576510');
  assert.equal(url.searchParams.get('to'), '8507384');
  assert.equal(url.searchParams.get('limit'), '4');
  assert.deepEqual(url.searchParams.getAll('fields[]'), ['connections/from/departure', 'connections/from/station/name',
    'connections/to/arrival', 'connections/to/station/name', 'connections/duration', 'connections/transfers']);
});

// As the service answers: Swiss time with its distance from Greenwich, without a colon.
const connection = (departure, arrival, more = {}) => ({
  from: { station: { name: 'Grindelwald, Bahnhof' }, departure }, to: { station: { name: 'Lauterbrunnen' }, arrival },
  duration: '00d00:39:00', transfers: 1, ...more });
const answer = { connections: [
  connection('2026-07-04T16:17:00+0200', '2026-07-04T16:56:00+0200'),
  connection('2026-07-04T16:47:00+0200', '2026-07-04T17:26:00+0200', { from: { station: { name: 'Grindelwald' }, departure: '2026-07-04T16:47:00+0200' } }),
  connection('2026-07-04T17:17:00+0200', '2026-07-04T18:29:00+0200', { duration: '00d01:12:00', transfers: 0 }),
  connection('2026-07-05T05:15:00+0200', '2026-07-05T09:43:00+0200', { duration: '00d04:28:00', transfers: 5, to: { station: { name: 'Lauterbrunnen, Bahnhof' }, arrival: '2026-07-05T09:43:00+0200' } }),
] };
const at = (time) => Date.parse(time);

test('the next connections are those that have not left, with the times of a Swiss clock', () => {
  const next = upcoming(answer, bus, station, { now: at('2026-07-04T16:20:00+02:00'), most: 3 });
  assert.deepEqual(next, [
    { leaves: '16:47', arrives: '17:26', day: null, seconds: 39 * 60, changes: 1, from: 'Grindelwald', to: null },
    { leaves: '17:17', arrives: '18:29', day: null, seconds: 72 * 60, changes: 0, from: null, to: null },
    { leaves: '05:15', arrives: '09:43', day: 'Sun', seconds: 4 * 3600 + 28 * 60, changes: 5, from: null, to: 'Lauterbrunnen, Bahnhof' },
  ]);
  assert.equal(upcoming(answer, bus, station, { now: at('2026-07-04T16:00:00+02:00'), most: 3 }).length, 3, 'no more than are asked for');
  // the day is Switzerland's, wherever the visitor's clock is: 23:30 there on the 4th is the 4th
  assert.equal(upcoming(answer, bus, station, { now: at('2026-07-04T21:30:00Z'), most: 3 })[0].day, 'Sun');
  assert.equal(upcoming(answer, bus, station, { now: at('2026-07-04T22:30:00Z'), most: 3 })[0].day, null);
});

test('that a way to a stop may be longer is said only of a stop that lies some way off', () => {
  assert.equal(ASIDE_M, 300);
  assert.equal(aside([{ away_m: 50 }, { away_m: 120 }]), false, 'both across the street');
  assert.equal(aside([{ away_m: 50 }, { away_m: 1840 }]), true, 'one of the two is enough');
  assert.equal(aside([{ away_m: 300 }, null]), false);
  assert.equal(aside([{ away_m: 300.5 }, null]), true);
  assert.equal(aside([null, null]), false, 'nothing is said of stops that are not there');
  // a round trip names one stop for both ends
  const stop = { away_m: 420 };
  assert.equal(aside([stop, stop]), true);
});

test('an answer without connections, or none at all, gives none', () => {
  assert.deepEqual(upcoming({ connections: [] }, bus, station), []);
  assert.deepEqual(upcoming({}, bus, station), []);
  assert.deepEqual(upcoming(null, bus, station), []);
  assert.deepEqual(upcoming({ connections: [{ from: {}, to: {} }] }, bus, station), []);
  assert.deepEqual(upcoming(answer, bus, station, { now: at('2026-07-06T00:00:00+02:00') }), []);
});
