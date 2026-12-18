// What the stops of a trip are called in its list, in the headings of its parts and in
// its GPX file (web/js/kits/routes/names.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { compass, whereFrom, namesOf } from '../../web/js/kits/routes/names.js';
import { partTitles } from '../../web/js/core/round.js';

// Grindelwald, and points about it: 0.01° of latitude is 1.1 km, 0.01° of longitude 0.76 km there
const town = { id: 1, label: 'Grindelwald', lon: 8.034, lat: 46.624, place: 'Grindelwald', named: true };
const out = (id, east, north, more = {}) => ({ id, lon: town.lon + east, lat: town.lat + north, place: 'Grindelwald', named: false, ...more });
const northWest = out(2, -0.0215, 0.015, { label: '2 km north-west of Grindelwald' });
const northEast = out(3, 0.0153, 0.0124, { label: '2 km north-east of Grindelwald' });
const first = { id: 4, label: 'Grindelwald, First', lon: 8.054, lat: 46.66, place: 'Grindelwald, First', named: true };

test('a bearing in words', () => {
  assert.deepEqual([0, 44, 90, 135, 180, 225, 270, 315, 360, -90, 338].map(compass),
    ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'west', 'north']);
});

test('how far one place lies from another, and which way', () => {
  assert.equal(whereFrom(town, northWest), '2.3 km north-west');
  assert.equal(whereFrom(town, northEast), '1.8 km north-east');
  assert.equal(whereFrom(northWest, town), '2.3 km south-east');
  assert.equal(whereFrom(town, out(5, 0, -0.0077)), '850 m south');           // to 50 m below a kilometre
  assert.equal(whereFrom(town, out(5, 0.0001, 0)), '50 m east');              // and never "0 m"
  assert.equal(whereFrom(town, out(5, 0.2, 0)), '15.3 km east');
});

test('the corners of a round trip out of a town are called by where they lie from A, and by their letters in a heading', () => {
  const round = [town, northWest, northEast, town];
  const names = namesOf(round);
  assert.deepEqual(names.map((name) => name.row), ['Grindelwald', '2.3 km north-west of A', '1.8 km north-east of A', 'Grindelwald']);
  assert.deepEqual(partTitles(round, names.map((name) => name.short)), ['Grindelwald to B', 'B to C', 'C back to Grindelwald']);
  // where the list is not in sight, as in a GPX file, the town is said
  assert.deepEqual(names.map((name) => name.alone), ['Grindelwald', '2.3 km north-west of Grindelwald', '1.8 km north-east of Grindelwald', 'Grindelwald']);
});

test('a second stop in the start\'s own town is told from the start the same way, however it came to be a stop', () => {
  // as an address brings it back: within 1.5 km of the town it is called by the town's name
  const inTown = out(6, 0.004, -0.009, { label: 'Grindelwald', named: true });
  assert.deepEqual(namesOf([town, inTown]).map((name) => name.row), ['Grindelwald', '1.0 km south of A']);
  assert.equal(namesOf([town, northWest, inTown, town])[2].short, 'C');
});

test('a place with a name of its own keeps it', () => {
  const hike = [town, first, northEast, town];
  const names = namesOf(hike);
  assert.deepEqual(names.map((name) => name.row), ['Grindelwald', 'Grindelwald, First', '1.8 km north-east of A', 'Grindelwald']);
  assert.deepEqual(partTitles(hike, names.map((name) => name.short)), ['Grindelwald to Grindelwald, First', 'Grindelwald, First to C', 'C back to Grindelwald']);
  // on a way from one place to another, a stop called after another town than the start's says so
  const other = { id: 7, label: '2 km north of Grindelwald (Alpiglen)', lon: 8.0042, lat: 46.6174, place: 'Grindelwald (Alpiglen)', named: false };
  assert.deepEqual(namesOf([town, other]).map((name) => name.row), ['Grindelwald', '2 km north of Grindelwald (Alpiglen)']);
  // and goes by its letter in a heading, as every stop in no town does
  assert.deepEqual(namesOf([town, other, first]).map((name) => name.short), ['Grindelwald', 'B', 'Grindelwald, First']);
  // as the corner of a round trip it is told from the start like the others: the trip does not go to that town
  const round = namesOf([town, other, northWest, town]);
  assert.deepEqual(round.map((name) => name.row), ['Grindelwald', '2.4 km west of A', '2.3 km north-west of A', 'Grindelwald']);
  assert.deepEqual(round.map((name) => name.short), ['Grindelwald', 'B', 'C', 'Grindelwald']);
  assert.equal(round[1].alone, '2.4 km west of Grindelwald');
  // and the town itself, reached from a start outside it
  assert.deepEqual(namesOf([northWest, town]).map((name) => name.row), ['2 km north-west of Grindelwald', 'Grindelwald']);
  assert.deepEqual(namesOf([northWest, town]).map((name) => name.short), ['A', 'Grindelwald']);
});

test('a start outside a town keeps its own words, and the stops called after the same town are told from it', () => {
  const names = namesOf([northWest, northEast, northWest]);
  assert.deepEqual(names.map((name) => name.row), ['2 km north-west of Grindelwald', '2.8 km east of A', '2 km north-west of Grindelwald']);
  assert.deepEqual(names.map((name) => name.alone), ['2 km north-west of Grindelwald', '2 km north-east of Grindelwald', '2 km north-west of Grindelwald']);
  assert.deepEqual(partTitles([northWest, northEast, northWest], names.map((name) => name.short)), ['A to B', 'B back to A']);
});

test('stops that say nothing of a town are called by their labels, and with no town anywhere near by their letters in a heading', () => {
  const lifts = [{ id: 1, label: 'Matterhorn Express 1 (bottom station)' }, { id: 2, label: 'Matterhorn Glacier Ride II (top station)' }];
  assert.deepEqual(namesOf(lifts).map((name) => name.row), lifts.map((lift) => lift.label));
  const nowhere = [{ id: 1, label: '46.0000, 7.0000', lon: 7, lat: 46, place: null, named: false }, { id: 2, label: '46.0100, 7.0000', lon: 7, lat: 46.01, place: null, named: false }];
  assert.deepEqual(namesOf(nowhere).map((name) => name.row), ['46.0000, 7.0000', '46.0100, 7.0000']);
  assert.deepEqual(namesOf(nowhere).map((name) => name.short), ['A', 'B']);
  assert.deepEqual(namesOf([]), []);
});
