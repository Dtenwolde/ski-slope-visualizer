// The order a stage is ridden in, its heights and its steps (web/js/kits/routes/trail.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { trail, heightsOver, climb, legs, fold, SHORT_M, numbers } from '../../web/js/kits/routes/trail.js';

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
    hop([7], 500, { carried: true, surface: 'train' }), hop([7], 600, { carried: true, surface: 'train' }), hop([7], 700)], 0);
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
  const out = legs([hop([], 1, 100), hop([], 1, 200), hop([], 2, 300), hop([4], 2, 400), hop([4], 1, 500), hop([], 1, 600)], 0);
  assert.deepEqual(out.map((leg) => [leg.routes, leg.category, leg.length_m]), [
    [[], 1, 300],                 // two stretches of hiking trail
    [[], 2, 300],                 // then a mountain trail
    [[4], 2, 900],                // a route is one leg whatever it runs over
    [[], 1, 600],
  ]);
});

// ---- Short legs folded into their neighbours.
/** A leg on a trail of a category, on routes, or carried: "H 40" a hiking trail of 40 m, "1+38 771" on two routes, "bus 9". */
const leg = (text) => {
  const [name, metres] = text.split(' '), length_m = Number(metres);
  const routes = /^\d/.test(name) ? name.split('+').map(Number) : [];
  const category = { H: 1, M: 2, A: 3 }[name];
  return { carried: name === 'bus' || name === 'train', surface: category || routes.length ? 'unpaved' : name, category: category ?? 1, routes,
    length_m, up_m: Math.round(length_m / 10), down_m: Math.round(length_m / 20), seconds: length_m, shapes: [text] };
};
const said = (list) => list.map((l) => `${l.carried ? l.surface : l.routes.length ? l.routes.join('+') : 'HMA'[l.category - 1]} ${l.length_m}`);
const sum = (list, key) => list.reduce((total, l) => total + l[key], 0);
/** Whether two legs that follow each other would be called the same. */
const sameName = (a, b) => a.carried === b.carried
  && (a.carried ? a.surface === b.surface : a.routes.length || b.routes.length ? a.routes.some((id) => b.routes.includes(id)) : a.category === b.category);

test('fold joins two legs of one name over a short one between them', () => {
  // Grindelwald to Lauterbrunnen as it was found: off route 38 for forty metres
  const walk = ['H 10374', '38 2156', 'H 40', '38 351', 'H 4212'].map(leg);
  const out = fold(walk);
  assert.deepEqual(said(out), ['H 10374', '38 2547', 'H 4212']);
  assert.deepEqual(out[1].shapes, ['38 2156', 'H 40', '38 351'], 'the step points at all it is made of, in the order it is walked');
  for (const key of ['length_m', 'up_m', 'down_m', 'seconds']) assert.equal(sum(out, key), sum(walk, key), key);
  assert.deepEqual(said(walk), ['H 10374', '38 2156', 'H 40', '38 351', 'H 4212'], 'what was given is left as it was');
  assert.deepEqual(walk[1].shapes, ['38 2156']);
});

test('fold gives a short leg at a change of name to the longer neighbour', () => {
  assert.deepEqual(said(fold(['27 1773', 'H 82', '180 332'].map(leg))), ['27 1855', '180 332']);
  assert.deepEqual(said(fold(['180 332', 'H 82', '27 1773'].map(leg))), ['180 332', '27 1855']);
  // at either end there is one neighbour only
  assert.deepEqual(said(fold(['27 73', 'H 15212', '6 404', 'M 198'].map(leg))), ['H 15285', '6 602']);
  // the longer one gives the name, and its routes stay as they are
  assert.deepEqual(fold(['1+38 900', 'H 20', 'M 500'].map(leg))[0].routes, [1, 38]);
});

test('fold takes the shortest first, until no leg is short', () => {
  // each of the three is short; folded one after the other, they end up in the two long ones
  assert.deepEqual(said(fold(['1 5000', 'H 50', 'M 80', 'H 60', '2 4000'].map(leg))), ['1 5130', '2 4060']);
  // a short one that is gone can make the next two neighbours of one name
  assert.deepEqual(said(fold(['1 5000', 'H 50', 'M 100', '1 3000'].map(leg))), ['1 8150']);
  // 299 m is short, 300 m is not
  assert.equal(SHORT_M, 300);
  assert.deepEqual(said(fold(['1 5000', 'H 299', '2 4000'].map(leg))), ['1 5299', '2 4000']);
  assert.deepEqual(said(fold(['1 5000', 'H 300', '2 4000'].map(leg))), ['1 5000', 'H 300', '2 4000']);
  assert.deepEqual(said(fold(['1 5000', 'H 300', '2 4000'].map(leg), 400)), ['1 5300', '2 4000']);
  assert.deepEqual(said(fold(['1 5000', 'H 40', '2 4000'].map(leg), 0)), ['1 5000', 'H 40', '2 4000']);
});

test('fold keeps the routes two joined legs share, and treats a few metres by bus like any short leg', () => {
  const [one] = fold(['1+38 1812', 'M 34', '1 3502'].map(leg));
  assert.deepEqual([one.routes, one.length_m], [[1], 5348]);
  // Andermatt to Brig: the route touches a bus line for a few metres, again and again
  assert.deepEqual(said(fold(['1 11198', 'bus 9', '1 8895', 'bus 11', '1 72', 'bus 9', '1 1110'].map(leg))), ['1 21304']);
  // a ride by train that is one stays one, and nothing short is left beside it
  const byTrain = fold(['1 4000', 'H 120', 'train 9000', '2 150'].map(leg));
  assert.deepEqual(said(byTrain), ['1 4000', 'train 9270']);
  assert.equal(byTrain[1].carried, true);
});

test('fold keeps a short stretch on which one is carried: a ferry across a river is a step', () => {
  assert.deepEqual(said(fold(['1 4000', 'bus 180', '1 3000'].map(leg))), ['1 4000', 'bus 180', '1 3000']);
  assert.deepEqual(said(fold(['1 4000', 'bus 50', '2 3000'].map(leg))), ['1 4000', 'bus 50', '2 3000']);
  assert.deepEqual(said(fold(['1 4000', 'bus 49', '2 3000'].map(leg))), ['1 4049', '2 3000']);
  // what is short beside it still joins its longer neighbour
  assert.deepEqual(said(fold(['1 4000', 'H 60', 'bus 180', 'H 90', '2 3000'].map(leg))), ['1 4060', 'bus 180', '2 3090']);
  assert.deepEqual(said(fold(['1 4000', 'bus 180', '1 3000'].map(leg), 0)), ['1 4000', 'bus 180', '1 3000']);
});

test('fold leaves alone what cannot be folded', () => {
  assert.deepEqual(fold([]), []);
  assert.deepEqual(said(fold([leg('H 40')])), ['H 40'], 'a way of forty metres is one step of forty metres');
  assert.deepEqual(said(fold(['H 40', 'M 30'].map(leg))), ['H 70']);
  const long = ['1 1200', 'H 2100', 'M 4000'].map(leg);
  assert.deepEqual(fold(long), long);
});

test('fold loses nothing of a way with many short legs, and leaves no short leg and no name twice in a row', () => {
  // Meiringen to Grindelwald as it was found: on and off the Via Alpina 39 times in 22 km
  const walk = ['1 1211', 'H 4', '1+38 771', 'H 6', '1+38 255', 'H 628', '1+38 277', 'H 17', '1+38 53', 'H 279', '1+38 894', 'H 194', '1+38 13', 'H 340',
    '1+38 67', 'H 159', '375 5', '1+38 50', 'H 354', '1+38 94', 'H 321', '1+38 682', 'H 2172', '1+38 956', 'M 195', '1+38 153', 'M 75', '1+38 133', 'M 919',
    '1+38 866', 'M 234', '1+38 1812', 'M 34', '38 13', '1 3502', 'H 2069', '1 139', 'H 221', '1 1987'].map(leg);
  const out = fold(walk);
  assert.deepEqual(said(out), ['1 2247', 'H 628', '1+38 1520', 'H 1597', '1+38 682', 'H 2172', '1+38 1512', 'M 919', '1 6461', 'H 2429', '1 1987']);
  for (const key of ['length_m', 'up_m', 'down_m', 'seconds']) assert.equal(sum(out, key), sum(walk, key), key);
  assert.deepEqual(out.flatMap((l) => l.shapes), walk.flatMap((l) => l.shapes), 'every line is still there, in the order it is walked');
  assert.ok(out.every((l) => l.length_m >= SHORT_M));
  assert.ok(out.every((l, i) => i === 0 || !sameName(out[i - 1], l)));
  assert.deepEqual(said(fold(out)), said(out), 'folded once is folded');
});

test('legs folds its short legs, unless it is asked not to', () => {
  const hop = (routes, length_m) => ({ routes, category: 1, carried: false, surface: 'unpaved', length_m, up_m: 1, down_m: 2, seconds: 3, shape: `s${length_m}` });
  const hops = [hop([], 10374), hop([38], 2000), hop([38], 156), hop([], 40), hop([38], 351), hop([], 4212)];
  assert.deepEqual(legs(hops).map((l) => [l.routes, l.length_m, l.shapes.length]), [[[], 10374, 1], [[38], 2547, 4], [[], 4212, 1]]);
  assert.deepEqual(legs(hops, 0).map((l) => l.length_m), [10374, 2156, 40, 351, 4212]);
  assert.equal(sum(legs(hops), 'seconds'), 18);
});

test('numbers reads a list the database wrote as text', () => {
  assert.deepEqual(numbers('431.5 433 440.25'), [431.5, 433, 440.25]);
  assert.deepEqual(numbers(''), []);
  assert.deepEqual(numbers(null), []);
});
