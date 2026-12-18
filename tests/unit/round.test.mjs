// The stops of a way as a list, and what a round trip makes of them: letters, the way back,
// a stop added, moved or taken out, the headings of the parts (web/js/core/round.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { letter, isRound, places, lettersOf, withStop, withoutStop, withMoved, partTitles } from '../../web/js/core/round.js';

const stop = (id) => ({ id, label: `Place ${id}` });
const [a, b, c, d] = [1, 2, 3, 4].map(stop);
const ids = (stops) => stops.map((each) => each.id).join();

test('a way is a round trip when it has more than two stops and ends where it starts', () => {
  assert.equal(isRound([a, b, a]), true);
  assert.equal(isRound([a, b, c, a]), true);
  assert.equal(isRound([a, b, c]), false);
  assert.equal(isRound([a, a]), false);                // nowhere to go round
  assert.equal(isRound([]), false);
  // another stop at the same place is the same stop: stops are told by their id
  assert.equal(isRound([a, b, { ...a, label: 'Called otherwise' }]), true);
});

test('the start of a round trip counts once, and its last stop goes by A again', () => {
  assert.equal(letter(0), 'A');
  assert.equal(places([a, b, c, a]), 3);
  assert.equal(places([a, b, c]), 3);
  assert.equal(places([]), 0);
  assert.deepEqual(lettersOf([a, b, c, a]), ['A', 'B', 'C', 'A']);
  assert.deepEqual(lettersOf([a, b, c, d]), ['A', 'B', 'C', 'D']);
  assert.deepEqual(lettersOf([a, b, a, c]), ['A', 'B', 'C', 'D']);      // through the start on the way: no round trip
});

test('a stop is put in the place of another, or added at the end', () => {
  assert.equal(ids(withStop([], 0, a)), '1');
  assert.equal(ids(withStop([a], 1, b)), '1,2');
  assert.equal(ids(withStop([a, b], 2, c)), '1,2,3');
  assert.equal(ids(withStop([a, b, c], 1, d)), '1,4,3');
  // the third stop at the start's place makes the way a round trip
  assert.equal(isRound(withStop([a, b], 2, a)), true);
  const before = [a, b];
  withStop(before, 2, c);
  assert.equal(ids(before), '1,2', 'the list given is left as it was');
});

test('a stop added to a round trip goes in before the way back, and a start that moves takes the way back with it', () => {
  assert.equal(ids(withStop([a, b, a], 3, c)), '1,2,3,1');
  assert.equal(ids(withStop([a, b, c, a], 4, d)), '1,2,3,4,1');
  assert.equal(ids(withStop([a, b, c, a], 0, d)), '4,2,3,4');
  assert.equal(ids(withStop([a, b, c, a], 1, d)), '1,4,3,1');
  // the way back put elsewhere is an end like any other
  assert.equal(ids(withStop([a, b, c, a], 3, d)), '1,2,3,4');
});

test('a stop taken out of a round trip leaves a round trip, and its way back taken out a way out only', () => {
  assert.equal(ids(withoutStop([a, b, c], 1)), '1,3');
  assert.equal(ids(withoutStop([a, b, c, a], 3)), '1,2,3');
  assert.equal(ids(withoutStop([a, b, c, a], 1)), '1,3,1');
  assert.equal(ids(withoutStop([a, b, c, a], 0)), '2,3,2', 'without its start it goes round from the next stop');
  // with one place left there is nowhere to go round
  assert.equal(ids(withoutStop([a, b, a], 1)), '1');
  assert.equal(ids(withoutStop([a, b, a], 0)), '2');
  assert.equal(ids(withoutStop([a, b, a], 2)), '1,2');
});

test('a stop is moved to another place in the order; in a round trip the way back is to whatever starts it', () => {
  assert.equal(ids(withMoved([a, b, c], 2, 0)), '3,1,2');
  assert.equal(ids(withMoved([a, b, c], 0, 1)), '2,1,3');
  assert.equal(ids(withMoved([a, b, c, a], 1, 2)), '1,3,2,1');
  assert.equal(ids(withMoved([a, b, c, a], 1, 0)), '2,1,3,2');
  assert.equal(ids(withMoved([a, b, a], 1, 0)), '2,1,2');
  // nothing moves to where it is, off the list, or past the way back
  const round = [a, b, c, a];
  for (const [from, to] of [[1, 1], [0, -1], [2, 3], [3, 1], [0, 4]]) assert.equal(withMoved(round, from, to), round, `${from} to ${to}`);
});

test('a part is headed by its two stops, and the last part of a round trip leads back to the start', () => {
  assert.deepEqual(partTitles([a, b]), ['Place 1 to Place 2']);
  assert.deepEqual(partTitles([a, b, c]), ['Place 1 to Place 2', 'Place 2 to Place 3']);
  assert.deepEqual(partTitles([a, b, a]), ['Place 1 to Place 2', 'Place 2 back to Place 1']);
  assert.deepEqual(partTitles([a, b, c, a], ['Brig', 'B', 'C', 'Brig']), ['Brig to B', 'B to C', 'C back to Brig']);
  assert.deepEqual(partTitles([a]), []);
});
