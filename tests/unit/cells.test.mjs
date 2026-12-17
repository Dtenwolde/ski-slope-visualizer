// The regions a wider network is read by (web/js/kits/routes/cells.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxAround, cellsIn, toDrop } from '../../web/js/kits/routes/cells.js';

const near = (a, b, within) => assert.ok(Math.abs(a - b) < within, `${a} is not within ${within} of ${b}`);

test('boxAround reaches as far east and west in metres as it does north and south', () => {
  const [[west, south], [east, north]] = boxAround(8, 46.5, 1000);
  near(north - 46.5, 1000 / 111_320, 1e-9);
  near(46.5 - south, 1000 / 111_320, 1e-9);
  // a degree of longitude is shorter than one of latitude, by the cosine of the latitude
  near((east - 8) * Math.cos(46.5 * Math.PI / 180), north - 46.5, 1e-9);
  near(8 - west, east - 8, 1e-12);
});

test('cellsIn finds the regions whose trails a box may hold', () => {
  const cells = [
    { cell: 1, west: 7.0, south: 46.0, east: 7.3, north: 46.2 },
    { cell: 2, west: 7.25, south: 46.0, east: 7.6, north: 46.2 },      // its trails reach into the first one's square
    { cell: 3, west: 7.0, south: 46.2, east: 7.3, north: 46.4 },
  ];
  assert.deepEqual(cellsIn(cells, [[7.1, 46.05], [7.2, 46.1]]), [1]);
  assert.deepEqual(cellsIn(cells, [[7.26, 46.05], [7.28, 46.1]]), [1, 2]);
  assert.deepEqual(cellsIn(cells, [[7.1, 46.15], [7.2, 46.25]]), [1, 3]);
  assert.deepEqual(cellsIn(cells, [[7.3, 46.2], [7.3, 46.2]]), [1, 2, 3]);       // a point on their corner touches all three
  assert.deepEqual(cellsIn(cells, [[8, 47], [9, 48]]), []);
  assert.deepEqual(cellsIn([], [[7, 46], [8, 47]]), []);
});

test('toDrop keeps what is wanted now and, of the rest, what was used last', () => {
  // used: the one used longest ago first
  assert.deepEqual(toDrop([1, 2, 3, 4, 5], [5], 3), [1, 2]);
  assert.deepEqual(toDrop([1, 2, 3, 4, 5], [1, 2], 3), [3, 4]);       // 1 and 2 are old but wanted
  assert.deepEqual(toDrop([1, 2, 3], [3], 3), []);
  assert.deepEqual(toDrop([1, 2, 3], [], 5), []);
  // more wanted than may be held: all of them stay, and nothing else
  assert.deepEqual(toDrop([1, 2, 3, 4], [1, 2, 3], 2), [4]);
});
