// Round trips, the part that needs no page: how far to look, what a stretch costs before
// its way is known, which of those found are shown (web/js/kits/routes/loops-rank.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rates, reach, alike, choose, twice } from '../../web/js/kits/routes/loops-rank.js';

const FOOT = { flat_kmh: 4.75, climb_m_per_h: 600, descent_m_per_h: 1600 };
const BIKE = { flat_kmh: 18, climb_m_per_h: 600 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('before a way is known a piece costs its length on the flat, and a metre of height half a climb and half a descent', () => {
  const foot = rates(FOOT, 100);
  near(foot.perPiece, 0.1 / 4.75);
  near(foot.perMetre, 0.5 * (1 / 600 + 1 / 1600));
  // round a triangle the heights between the corners add up to twice its range: the climb once, the descent once
  near(2 * 400 * foot.perMetre, 400 / 600 + 400 / 1600);
  // where going down is free, only the climb counts
  near(rates(BIKE, 200).perMetre, 0.5 / 600);
  near(rates(BIKE, 200).perPiece, 0.2 / 18);
});

test('corners are looked for as far as half the time goes on the flat, and a leg is at most 45 % of it', () => {
  assert.deepEqual(reach(3, FOOT, 100), { fromStart: 72, fromCorner: 65 });
  assert.deepEqual(reach(8, FOOT, 100), { fromStart: 190, fromCorner: 171 });
  assert.deepEqual(reach(2, BIKE, 200), { fromStart: 90, fromCorner: 81 });
});

test('two round trips are alike by the ground they share', () => {
  assert.equal(alike([1, 2, 3, 4], [1, 2, 3, 4]), 1);
  assert.equal(alike([1, 2, 3, 4], [5, 6]), 0);
  assert.equal(alike([1, 2, 3], [2, 3, 4]), 0.5);
  assert.equal(alike([1, 1, 2], [2, 2, 2]), 0.5);          // a piece gone over twice is one piece of ground
  assert.equal(alike([], []), 0);
});

test('the round trips shown take about the time asked for, with little of them twice, and differ from each other', () => {
  const hour = 3600;
  const loop = (name, hours, repeat, pieces) => ({ name, seconds: hours * hour, repeat, pieces });
  const found = [
    loop('long', 4.6, 0, [1, 2, 3]),                // more than half as long again: out
    loop('short', 1.7, 0, [4, 5, 6]),               // less than three fifths: out
    loop('there and back', 3, 0.5, [7, 8, 9]),      // half of it twice: out
    loop('a little long', 3.3, 0.05, [10, 11, 12, 13]),
    loop('spot on, some of it twice', 3, 0.2, [20, 21, 22, 23]),
    loop('much the same as a little long', 3.4, 0.05, [10, 11, 12, 13, 14]),
    loop('short of it', 2.4, 0, [30, 31, 32]),
  ];
  assert.deepEqual(choose(found, 3 * hour).map((each) => each.name), ['a little long', 'short of it', 'spot on, some of it twice']);
  assert.deepEqual(choose(found, 3 * hour, { most: 2 }).map((each) => each.name), ['a little long', 'short of it']);
  // told to keep those that are alike too, it keeps them
  assert.equal(choose(found, 3 * hour, { same: 1 }).length, 4);
  assert.deepEqual(choose([], 3 * hour), []);
});

test('what is gone over twice is counted piece by piece, across the parts of a trip', () => {
  const part = (...hops) => ({ found: true, hops: hops.map(([edge_id, s0, s1, length_m]) => ({ edge_id, s0, s1, length_m })) });
  // out over pieces 1 to 4 of stretch 7 and on over stretch 8; back over stretch 9 and pieces 2 to 1 of stretch 7
  const parts = [part([7, 1, 4, 400], [8, 1, 2, 180]), { found: false }, part([9, 1, 3, 300], [7, 1, 2, 200])];
  assert.equal(twice(parts), 200);
  assert.equal(twice([part([7, 1, 4, 400]), part([7, 1, 4, 400])]), 400);
  assert.equal(twice([part([7, 1, 4, 400])]), 0);
  assert.equal(twice([]), 0);
});
