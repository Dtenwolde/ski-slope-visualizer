// The order a stage is ridden in, its heights and its steps (web/js/kits/routes/trail.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { trail, heightsOver, climb, legs, numbers } from '../../web/js/kits/routes/trail.js';

const arc = (from, to, name = `${from}${to}`) => ({ from, to, name });
const names = (runs) => runs.map((run) => run.map((a) => a.name).join(' '));

test('trail puts the stretches of a stage in the order they are ridden', () => {
  // given in no order, as the file has them
  assert.deepEqual(names(trail([arc('c', 'd'), arc('a', 'b'), arc('b', 'c')], 'a')), ['ab bc cd']);
  // without a start it begins where more leaves than arrives
  assert.deepEqual(names(trail([arc('c', 'd'), arc('a', 'b'), arc('b', 'c')])), ['ab bc cd']);
});

test('trail rides a round trip from where it is told to', () => {
  const loop = [arc('a', 'b'), arc('b', 'c'), arc('c', 'a')];
  assert.deepEqual(names(trail(loop, 'b')), ['bc ca ab']);
  assert.deepEqual(names(trail(loop, 'c')), ['ca ab bc']);
  assert.equal(trail(loop)[0].length, 3);
});

test('trail goes up a dead end and comes back before it goes on', () => {
  // a to b, a detour b to x and back, then b to c
  const runs = trail([arc('a', 'b'), arc('b', 'c'), arc('b', 'x'), arc('x', 'b')], 'a');
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].map((a) => a.name), ['ab', 'bx', 'xb', 'bc']);
});

test('trail uses a stretch as often as it is given', () => {
  const twice = arc('b', 'c');
  const runs = trail([arc('a', 'b'), twice, twice, arc('c', 'b'), arc('c', 'd')], 'a');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].length, 5);
  assert.equal(runs[0].filter((a) => a === twice).length, 2);
  // each stretch begins where the one before ended
  runs[0].slice(1).forEach((a, i) => assert.equal(a.from, runs[0][i].to));
});

test('trail gives a stage that does not hang together as several runs', () => {
  const runs = trail([arc('a', 'b'), arc('x', 'y'), arc('b', 'c')], 'a');
  assert.deepEqual(names(runs), ['ab bc', 'xy']);
  assert.deepEqual(trail([], 'a'), []);
});

test('heightsOver reads the heights of a part of a stretch, in the direction of travel', () => {
  const heights = [100, 110, 120, 130, 140];            // every quarter of the stretch
  assert.deepEqual(heightsOver(heights, 0, 1, 400), [[0, 100], [100, 110], [200, 120], [300, 130], [400, 140]]);
  // the second half
  assert.deepEqual(heightsOver(heights, 0.5, 1, 200), [[0, 120], [100, 130], [200, 140]]);
  // against the stretch's direction: the same ground, from its far end
  assert.deepEqual(heightsOver(heights, 0.5, 1, 200, true), [[0, 140], [100, 130], [200, 120]]);
  // a part that begins and ends between two heights
  assert.deepEqual(heightsOver(heights, 0.125, 0.375, 100), [[0, 105], [50, 110], [100, 115]]);
});

test('heightsOver thins the heights out but keeps both ends', () => {
  const heights = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const thin = heightsOver(heights, 0, 1, 800, false, 4);
  assert.deepEqual(thin, [[0, 0], [400, 4], [800, 8]]);
  assert.deepEqual(heightsOver(heights, 0, 1, 800, false, 100), [[0, 0], [800, 8]]);
});

test('heightsOver says so where no heights are known', () => {
  assert.deepEqual(heightsOver([], 0, 1, 250), [[0, null], [250, null]]);
  assert.deepEqual(heightsOver([512], 0, 1, 250), [[0, 512], [250, 512]]);
});

test('climb adds up what goes up and what goes down', () => {
  assert.deepEqual(climb([[0, 100], [50, 130], [100, 120], [150, 160]]), { up: 70, down: 10 });
  assert.deepEqual(climb([[0, 100]]), { up: 0, down: 0 });
});

test('legs joins stretches that follow one route, and names the routes they share', () => {
  const hop = (routes, length_m, extra = {}) => ({ routes, carried: false, surface: 'paved', length_m, up_m: 10, down_m: 5, seconds: 60, shape: `s${length_m}`, ...extra });
  const out = legs([hop([1, 3], 100), hop([1], 200), hop([1, 7], 300), hop([7], 400), hop([], 50), hop([], 60),
    hop([7], 500, { carried: true, surface: 'train' }), hop([7], 600, { carried: true, surface: 'train' }), hop([7], 700)]);
  assert.deepEqual(out.map((leg) => [leg.routes, leg.length_m, leg.carried]), [
    [[1], 600, false],            // route 1 all along, though others join and leave
    [[7], 400, false],
    [[], 110, false],             // a link on no route
    [[7], 1100, true],            // the train
    [[7], 700, false],
  ]);
  assert.deepEqual(out[0].shapes, ['s100', 's200', 's300']);
  assert.equal(out[0].up_m, 30);
  assert.equal(out[0].seconds, 180);
});

test('legs tells stretches on no route apart by how they are signposted', () => {
  const hop = (routes, category, length_m) => ({ routes, category, carried: false, surface: 'unpaved', length_m, up_m: 0, down_m: 0, seconds: 60, shape: 's' });
  const out = legs([hop([], 1, 100), hop([], 1, 200), hop([], 2, 300), hop([4], 2, 400), hop([4], 1, 500), hop([], 1, 600)]);
  assert.deepEqual(out.map((leg) => [leg.routes, leg.category, leg.length_m]), [
    [[], 1, 300],                 // two stretches of hiking trail
    [[], 2, 300],                 // then a mountain trail
    [[4], 2, 900],                // a route is one leg whatever it runs over
    [[], 1, 600],
  ]);
});

test('numbers reads a list the database wrote as text', () => {
  assert.deepEqual(numbers('431.5 433 440.25'), [431.5, 433, 440.25]);
  assert.deepEqual(numbers(''), []);
  assert.deepEqual(numbers(null), []);
});
