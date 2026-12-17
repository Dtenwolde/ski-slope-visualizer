// The ski mode: a way over lifts and runs, from its hops to the steps the panel lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { legs, heightsOf } from '../../web/js/modes/ski/legs.js';

const hop = (kind, feature_id, more = {}) => ({ kind, feature_id, name: null, colour: null, lift_type: null, length_m: 100, seconds: 60, z0: null, z1: null, shape: `shape of ${feature_id}`, ...more });

test('pieces of one lift are one step, with their lengths, times and climb added up', () => {
  const out = legs([
    hop('lift', 'L1', { lift_type: 'gondola', length_m: 800, seconds: 200, z0: 1600, z1: 1800 }),
    hop('lift', 'L1', { lift_type: 'gondola', length_m: 900, seconds: 220, z0: 1800, z1: 2100 }),
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual({ length_m: out[0].length_m, seconds: out[0].seconds, up_m: out[0].up_m, down_m: out[0].down_m }, { length_m: 1700, seconds: 420, up_m: 500, down_m: 0 });
  assert.deepEqual(out[0].shapes, ['shape of L1', 'shape of L1']);
});

test('neighbouring runs of one name and colour are one step; another colour starts a new one', () => {
  const out = legs([
    hop('run', 'R1', { name: 'Standard', colour: 'red', z0: 2100, z1: 1900 }),
    hop('run', 'R2', { name: 'Standard', colour: 'red', z0: 1900, z1: 1750 }),
    hop('run', 'R3', { name: 'Standard', colour: 'black', z0: 1750, z1: 1600 }),
    hop('run', 'R4', { z0: 1600, z1: 1500 }),            // runs without a name stay apart
    hop('run', 'R5', { z0: 1500, z1: 1450 }),
  ]);
  assert.deepEqual(out.map((leg) => [leg.feature_id, leg.down_m]), [['R1', 350], ['R3', 150], ['R4', 100], ['R5', 50]]);
});

test('a few steps on foot are left out; a longer walk is a step', () => {
  const out = legs([hop('lift', 'L1'), hop('walk', null, { length_m: 12 }), hop('run', 'R1'), hop('walk', null, { length_m: 80 }), hop('lift', 'L2')]);
  assert.deepEqual(out.map((leg) => leg.kind), ['lift', 'run', 'walk', 'lift']);
});

test('the pieces of track of one train ride are one step, and a stretch downhill makes it a ride down', () => {
  const out = legs([
    hop('lift', 'T1', { lift_type: 'railway', z0: 800, z1: 1000 }),
    hop('ride down', 'T2', { lift_type: 'railway', z0: 1000, z1: 950 }),
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].kind, out[0].up_m, out[0].down_m], ['ride down', 200, 50]);
});

test('a lift rises in a straight line, and a walk stays at the height it was reached at', () => {
  const heights = heightsOf([
    hop('lift', 'L1', { length_m: 1000, z0: 1600, z1: 2000 }),
    hop('walk', null, { length_m: 30 }),
  ], new Map());
  assert.deepEqual(heights, [[[0, 1600], [1000, 2000]], [[0, 2000], [30, 2000]]]);
});

test("a run's heights come out of its profile, for the part of the run the hop covers, in the direction of travel", () => {
  // five heights spread evenly along the run as mapped; the hop covers its second half
  const profile = new Map([['R1', [2000, 1900, 1800, 1700, 1600]]]);
  const half = hop('run', 'R1', { length_m: 400, m0: 500000, m1: 1000000, z0: 1800, z1: 1600 });
  assert.deepEqual(heightsOf([half], profile), [[[0, 1800], [200, 1700], [400, 1600]]]);
  // the same stretch of a run that was mapped from its bottom up
  assert.deepEqual(heightsOf([{ ...half, backwards: true }], profile), [[[0, 1600], [200, 1700], [400, 1800]]]);
  // a part that begins and ends between two heights
  const middle = hop('run', 'R1', { length_m: 300, m0: 125000, m1: 500000 });
  assert.deepEqual(heightsOf([middle], profile), [[[0, 1950], [100, 1900], [300, 1800]]]);
});
