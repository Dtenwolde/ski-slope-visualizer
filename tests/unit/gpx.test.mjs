// A route as a GPX file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { heightAt, shares, trackPoints, gpxText } from '../../web/js/core/gpx.js';

const line = (...coordinates) => JSON.stringify({ type: 'LineString', coordinates });

test('a height between two known ones is read off the line between them', () => {
  const points = [[0, 1000], [100, 1100], [300, 1000]];
  assert.equal(heightAt(points, 0), 1000);
  assert.equal(heightAt(points, 50), 1050);
  assert.equal(heightAt(points, 200), 1050);
  assert.equal(heightAt(points, 999), 1000);          // past the end: the last height
  assert.equal(heightAt([[0, null], [100, 1100]], 50), null);
});

test('the corners of a line are placed by how far along it they lie', () => {
  assert.deepEqual(shares([[8, 0], [8, 1], [8, 4]]), [0, 0.25, 1]);
  assert.deepEqual(shares([[8, 46], [8, 46]]), [0, 0]);   // a line of no length
});

test('stretches that share an end give that corner once, each corner with its height', () => {
  const hops = [
    { shape: line([8, 46], [8, 46.001]), length_m: 100 },
    { shape: null, length_m: 5 },                         // a few steps without a shape
    { shape: line([8, 46.001], [8, 46.003]), length_m: 200 },
  ];
  const heights = [[[0, 2000], [100, 1900]], [[0, 1900], [5, 1900]], [[0, 1900], [200, 1700]]];
  assert.deepEqual(trackPoints(hops, heights), [[8, 46, 2000], [8, 46.001, 1900], [8, 46.003, 1700]]);
  assert.deepEqual(trackPoints(hops, null).map((point) => point[2]), [null, null, null]);
});

test('the file names its stops and tracks, with heights where they are known and names made safe', () => {
  const text = gpxText({
    creator: 'Test', name: 'A to B',
    stops: [{ label: 'A & "co"', lon: 8.1234567, lat: 46.5, height: 1999.6 }, { label: 'B', lon: 8.2, lat: 46.6, height: null }],
    tracks: [{ name: 'A <to> B', points: [[8.1234567, 46.5, 1999.6], [8.2, 46.6, null]] }],
  });
  assert.match(text, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<gpx version="1.1" creator="Test" xmlns="http:\/\/www.topografix.com\/GPX\/1\/1">\n/);
  assert.match(text, /<wpt lat="46.500000" lon="8.123457"><ele>2000<\/ele><name>A &#38; &#34;co&#34;<\/name><\/wpt>/);
  assert.match(text, /<wpt lat="46.600000" lon="8.200000"><name>B<\/name><\/wpt>/);
  assert.match(text, /<trk><name>A &#60;to&#62; B<\/name><trkseg>\n {4}<trkpt lat="46.500000" lon="8.123457"><ele>2000<\/ele><\/trkpt>\n {4}<trkpt lat="46.600000" lon="8.200000"><\/trkpt>\n {2}<\/trkseg><\/trk>\n<\/gpx>\n$/);
});
