// Trips kept on the device: what of an address is the trip, and how the list of them
// grows (web/js/core/saved.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { tripIn, withTrip } from '../../web/js/core/saved.js';

test('a trip is the mode, the tab, the stops and what its maker accepts: not the camera or the look of the page', () => {
  assert.equal(tripIn('#map=12.3/46.6/8.03&mode=hiking&tab=plan&stops=8.03387%2C46.62449%3B7.90769%2C46.59817&tier=hiking&base=topo&steep=1'),
    'mode=hiking&tab=plan&stops=8.03387%2C46.62449%3B7.90769%2C46.59817&tier=hiking');
  // whatever order the address has them in, a trip reads the same
  assert.equal(tripIn('#tier=red&stops=7.75%2C46.02%3B7.73%2C45.99&tab=route'), 'tab=route&stops=7.75%2C46.02%3B7.73%2C45.99&tier=red');
  assert.equal(tripIn('#map=9/46.8/8.2'), '');
  assert.equal(tripIn(''), '');
});

test('a trip saved again moves to the top, and the list keeps to its length', () => {
  const trip = (address, name = address) => ({ address, name });
  const list = [trip('a'), trip('b'), trip('c')];
  assert.deepEqual(withTrip(list, trip('d')).map((each) => each.address), ['d', 'a', 'b', 'c']);
  assert.deepEqual(withTrip(list, trip('b', 'again')).map((each) => each.name), ['again', 'a', 'c']);
  assert.deepEqual(withTrip(list, trip('d'), 3).map((each) => each.address), ['d', 'a', 'b']);
  assert.deepEqual(withTrip([], trip('a')), [trip('a')]);
});
