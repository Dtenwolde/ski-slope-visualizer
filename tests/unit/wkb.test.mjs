// Shapes as DuckDB gives them without its spatial extension, read into GeoJSON (core/wkb.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromWkb } from '../../web/js/core/wkb.js';
import { shapeOf, collection, points } from '../../web/js/core/util.js';

/** Well-known binary, written by hand: wkb([1, 'u32', 2, 'f64', 8.5, …], little). */
function wkb(parts, little = true) {
  const bytes = [];
  let kind = 'u8';
  for (const part of parts) {
    if (typeof part === 'string') { kind = part; continue; }
    const size = { u8: 1, u32: 4, f64: 8 }[kind];
    const view = new DataView(new ArrayBuffer(size));
    if (kind === 'u8') view.setUint8(0, part); else if (kind === 'u32') view.setUint32(0, part, little); else view.setFloat64(0, part, little);
    bytes.push(...new Uint8Array(view.buffer));
  }
  return new Uint8Array(bytes);
}
const order = (little) => ['u8', little ? 1 : 0];

test('a line, in either byte order', () => {
  for (const little of [true, false]) {
    const line = wkb([...order(little), 'u32', 2, 2, 'f64', 8.5, 46.25, 8.75, 46.5], little);
    assert.deepEqual(fromWkb(line), { type: 'LineString', coordinates: [[8.5, 46.25], [8.75, 46.5]] });
  }
});

test('a point, and a polygon with a hole', () => {
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 1, 'f64', 7, 46])), { type: 'Point', coordinates: [7, 46] });
  const ring = (...corners) => ['u32', corners.length / 2, 'f64', ...corners];
  const polygon = wkb([...order(true), 'u32', 3, 2, ...ring(0, 0, 4, 0, 4, 4, 0, 0), ...ring(1, 1, 2, 1, 2, 2, 1, 1)]);
  assert.deepEqual(fromWkb(polygon), { type: 'Polygon',
    coordinates: [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]] });
});

test('shapes of several parts, each part with a header of its own', () => {
  const line = (...corners) => [...order(true), 'u32', 2, corners.length / 2, 'f64', ...corners];
  const lines = wkb([...order(true), 'u32', 5, 2, ...line(0, 0, 1, 1), ...line(2, 2, 3, 3, 4, 4)]);
  assert.deepEqual(fromWkb(lines), { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3], [4, 4]]] });
  const mixed = wkb([...order(true), 'u32', 7, 2, ...order(true), 'u32', 1, 'f64', 7, 46, ...line(0, 0, 1, 1)]);
  assert.deepEqual(fromWkb(mixed), { type: 'GeometryCollection',
    geometries: [{ type: 'Point', coordinates: [7, 46] }, { type: 'LineString', coordinates: [[0, 0], [1, 1]] }] });
});

test('heights are kept and measures dropped, however the file says that a point has them', () => {
  const high = { type: 'LineString', coordinates: [[8, 46, 1500], [8.5, 46.5, 1600]] };
  const flat = { type: 'LineString', coordinates: [[8, 46], [8.5, 46.5]] };
  // ISO: 1000 added to the kind for a height, 2000 for a measure, 3000 for both
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 1002, 2, 'f64', 8, 46, 1500, 8.5, 46.5, 1600])), high);
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 2002, 2, 'f64', 8, 46, 0.5, 8.5, 46.5, 0.75])), flat);
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 3002, 2, 'f64', 8, 46, 1500, 0.5, 8.5, 46.5, 1600, 0.75])), high);
  // PostGIS: bits at the top of the kind, and the number of a coordinate system after it
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 0x80000002, 2, 'f64', 8, 46, 1500, 8.5, 46.5, 1600])), high);
  assert.deepEqual(fromWkb(wkb([...order(true), 'u32', 0x20000002, 4326, 2, 'f64', 8, 46, 8.5, 46.5])), flat);
});

test('a shape that is a view into a longer buffer, as a query result gives it', () => {
  const line = wkb([...order(true), 'u32', 2, 2, 'f64', 1, 2, 3, 4]);
  const buffer = new Uint8Array(line.length + 20);
  buffer.set(line, 7);
  assert.deepEqual(fromWkb(buffer.subarray(7, 7 + line.length)), { type: 'LineString', coordinates: [[1, 2], [3, 4]] });
});

test('a kind that is none is said, not drawn wrongly', () => {
  assert.throws(() => fromWkb(wkb([...order(true), 'u32', 17, 0])), /does not know/);
});

test('rows become features from binary shapes, from GeoJSON text, and from a longitude and a latitude', () => {
  const line = wkb([...order(true), 'u32', 2, 2, 'f64', 1, 2, 3, 4]);
  const geometry = { type: 'LineString', coordinates: [[1, 2], [3, 4]] };
  assert.deepEqual(shapeOf(line), geometry);
  assert.deepEqual(shapeOf(JSON.stringify(geometry)), geometry);
  assert.deepEqual(collection([{ id: 1, shape: line }, { id: 2, shape: null }]),
    { type: 'FeatureCollection', features: [{ type: 'Feature', geometry, properties: { id: 1 } }] });
  assert.deepEqual(points([{ name: 'Wengen', lon: 7.92, lat: 46.6 }]),
    { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [7.92, 46.6] }, properties: { name: 'Wengen' } }] });
});
