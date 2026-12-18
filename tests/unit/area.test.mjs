// An area kept for use without a connection: its tiles, and how much of it is kept (web/js/core/area.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FROM, MOST_TILES, MOST_BYTES, tilesAt, plan, addressesOf, covers, toDropOf, megabytes, weightOf } from '../../web/js/core/area.js';

const SWISS = [5.140242, 45.398181, 11.47757, 48.230651];
const VALLEY = [[7.8389, 46.5341], [8.1011, 46.6857]];        // Grindelwald and Lauterbrunnen, as a desktop shows them at zoom 11.5
const servers = (n) => Array.from({ length: n }, (_, i) => `https://tiles${i}.example/{z}/{x}/{y}.pbf`);
const kind = (more = {}) => ({ tiles: servers(1), from: FROM, finest: 14, shown: 11, weight: () => 100, ...more });

test('tilesAt finds the tiles of a level that touch a box, as the map numbers them', () => {
  // the tile of the national map that has the village of Grindelwald on it
  assert.deepEqual(tilesAt(15, [[8.035, 46.624], [8.035, 46.624]]), { x0: 17115, x1: 17115, y0: 11575, y1: 11575 });
  // a level closer in has four tiles for each: the village is on one of the four
  assert.deepEqual(tilesAt(16, [[8.035, 46.624], [8.035, 46.624]]), { x0: 34230, x1: 34230, y0: 23150, y1: 23150 });
  const wide = tilesAt(16, [[8.03, 46.62], [8.04, 46.63]]);
  assert.ok(wide.x0 <= 34230 && wide.x1 >= 34230 && wide.y0 <= 23150 && wide.y1 >= 23150);
  assert.deepEqual(tilesAt(0, VALLEY), { x0: 0, x1: 0, y0: 0, y1: 0 });
  // rows count from the north: the northern edge of the box has the lower number
  const at = tilesAt(12, VALLEY);
  assert.ok(at.y0 <= at.y1 && at.x0 <= at.x1);
});

test('tilesAt leaves out what lies beyond the box a kind has tiles for', () => {
  const lake = [[9.3, 47.4], [9.9, 47.7]];                                    // Lake Constance: half of it is beyond the pictures' edge
  const all = tilesAt(12, lake), within = tilesAt(12, lake, [5.14, 45.4, 9.6, 48.23]);
  assert.equal(within.x0, all.x0);
  assert.ok(within.x1 < all.x1);
  assert.equal(tilesAt(12, [[12, 46], [13, 47]], SWISS), null);              // east of the country: none
  assert.equal(tilesAt(12, [[7, 50], [8, 51]], SWISS), null);                // north of it
});

test('an area that is not too much is kept whole, from the country down to the finest level of every kind', () => {
  const made = plan(VALLEY, [kind(), kind({ tiles: servers(5), finest: 12, shown: 10 })]);
  assert.equal(made.whole, true);
  assert.deepEqual(made.kinds.map(({ from, to }) => [from, to]), [[FROM, 14], [FROM, 12]]);
  // what it counts is what it lists
  assert.equal(made.count, addressesOf({ box: VALLEY, kinds: made.kinds }).length);
  assert.ok(made.count < MOST_TILES && made.bytes < MOST_BYTES);
  // a level closer in is about four times the tiles
  const [fine, coarse] = [14, 13].map((to) => addressesOf({ box: VALLEY, kinds: [{ tiles: servers(1), from: to, to }] }).length);
  assert.ok(fine > 3 * coarse && fine < 5 * coarse);
});

test('an area that is too much loses its finest levels, and never the level on the screen', () => {
  const country = [[5.9, 45.8], [10.55, 47.85]];
  const made = plan(country, [kind({ shown: 7 }), kind({ finest: 15, shown: 8 })]);
  assert.equal(made.whole, false);
  assert.ok(made.count <= MOST_TILES && made.bytes <= MOST_BYTES);
  for (const [i, shown] of [7, 8].entries()) assert.ok(made.kinds[i].to >= shown && made.kinds[i].to < 14);
  // both reach as far in from what was on the screen, or one level apart
  assert.ok(Math.abs((made.kinds[0].to - 7) - (made.kinds[1].to - 8)) <= 1);
  // with more room, more is kept
  const roomy = plan(country, [kind({ shown: 7 })], { most: 1e6, room: 1e12 });
  assert.equal(roomy.whole, true);
});

test('of two kinds that reach as far in, the one with the larger finest level is cut first', () => {
  const heavy = kind({ weight: () => 500 }), light = kind({ weight: () => 5 });
  const whole = plan(VALLEY, [heavy, light], { room: 1e12 });
  const made = plan(VALLEY, [heavy, light], { room: whole.bytes * 0.6 });
  assert.deepEqual(made.kinds.map(({ to }) => to), [13, 14]);
  assert.equal(made.whole, false);
});

test('what cannot be kept even at the level on the screen is refused', () => {
  assert.equal(plan(VALLEY, [kind({ shown: 14 })], { most: 10 }), null);
  assert.equal(plan(VALLEY, [kind({ shown: 14 })], { room: 1e6 }), null);
  // and the level on the screen itself is never cut to make it fit
  const tight = plan(VALLEY, [kind({ shown: 13 })], { most: 80 });
  assert.equal(tight.kinds[0].to, 13);
});

test('addressesOf lists the fonts first, then the tiles from the coarsest level, each from the server the map would ask', () => {
  const area = { box: VALLEY, files: ['https://fonts.example/a/0-255.pbf'], kinds: [
    { tiles: servers(5), from: 10, to: 12 },
    { tiles: ['https://pictures.example/{z}/{x}/{y}.jpeg'], from: 11, to: 12, within: SWISS },
  ] };
  const all = addressesOf(area);
  assert.equal(all[0], 'https://fonts.example/a/0-255.pbf');
  const levels = all.slice(1).map((address) => Number(/\/(\d+)\/\d+\/\d+\.\w+$/.exec(address)[1]));
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  assert.deepEqual([...new Set(levels)], [10, 11, 12]);
  assert.equal(new Set(all).size, all.length);
  for (const address of all.filter((one) => one.endsWith('.pbf') && one.includes('tiles'))) {
    const [, server, , x, y] = /tiles(\d)\.example\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(address);
    assert.equal(Number(server), (Number(x) + Number(y)) % 5);
  }
  assert.ok(all.includes('https://pictures.example/12/2139/1447.jpeg') || all.some((address) => address.startsWith('https://pictures.example/12/')));
});

test('an area holds another if its box, its kinds and its levels do; dropping one leaves what another holds', () => {
  const valley = { box: VALLEY, kinds: [{ tiles: servers(1), from: FROM, to: 14 }], files: ['https://fonts.example/a/0-255.pbf'] };
  const village = { box: [[8.0, 46.6], [8.06, 46.64]], kinds: [{ tiles: servers(1), from: FROM, to: 14 }], files: ['https://fonts.example/a/0-255.pbf'] };
  assert.equal(covers(valley, village), true);
  assert.equal(covers(village, valley), false);
  assert.equal(covers(valley, { ...village, kinds: [{ tiles: servers(1), from: FROM, to: 15 }] }), false);                      // closer in than the valley was kept
  assert.equal(covers(valley, { ...village, kinds: [{ tiles: ['https://other.example/{z}/{x}/{y}.png'], from: FROM, to: 12 }] }), false);   // a picture the valley has not
  assert.equal(covers(valley, valley), true);

  assert.deepEqual(toDropOf(village, [valley]), []);                         // the valley holds all of it
  const gone = toDropOf(valley, [village]), kept = new Set(addressesOf(village));
  assert.ok(gone.length > 0 && gone.every((address) => !kept.has(address)));
  assert.equal(gone.length, addressesOf(valley).length - kept.size);
  assert.deepEqual(toDropOf(valley, []).sort(), addressesOf(valley).sort()); // alone, everything goes
});

test('megabytes are told to the megabyte, and rounder where they are a guess', () => {
  assert.equal(megabytes(812_000), '0.8 MB');
  assert.equal(megabytes(49_783_741), '50 MB');
  assert.equal(megabytes(54_400_000, { about: true }), 'about 55 MB');
  assert.equal(megabytes(127_000_000, { about: true }), 'about 130 MB');
  assert.equal(megabytes(200_000, { about: true }), 'about 1 MB');
  // a tile of a level beyond the finest measured weighs what the finest does
  assert.equal(weightOf('vector')(20), weightOf('vector')(14));
});
