// What a mode of signposted routes says of itself, the times that follow from it, and the
// classes of route (web/js/kits/routes/config.js, classes.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { config, configure, seconds, pace } from '../../web/js/kits/routes/config.js';
import { CLASSES, classes, classNamed, classTitle, classNumber } from '../../web/js/kits/routes/classes.js';

const BIKE = {
  id: 'x', title: 'X', routes: 'x routes', search: 'Search', source: '', credits: '', classes: ['national', 'regional', 'local'],
  technique: false, singleTrails: true, gradient: [3, 6, 9, 12], colouring: 'class', categories: null, wider: null,
  trip: 'ride', moving: 'riding', speed: { flat_kmh: 18, climb_m_per_h: 600 },
  timed: false, caveat: '', creator: 'X', file: 'x', town: 'Bern',
};
const FOOT = { ...BIKE, classes: [...BIKE.classes, 'handicap'], trip: 'hike', moving: 'walking',
  speed: { flat_kmh: 4.75, climb_m_per_h: 600, descent_m_per_h: 1600 }, timed: true };

test('a mode that leaves something out does not start', () => {
  const { town, speed, ...rest } = BIKE;
  assert.throws(() => configure(rest), /has to say its speed, town\./);
  assert.equal(configure({ ...rest, town, speed }), config);
  assert.equal(config.town, 'Bern');
});

test('every mode of signposted routes says all that the kit asks of it', async () => {
  // what each mode hands to routesMode(), read off its file: the kit's modules need a page
  for (const mode of ['cycling', 'mtb', 'hiking']) {
    const text = await readFile(new URL(`../../web/js/modes/${mode}/index.js`, import.meta.url), 'utf8');
    const keys = new Set([...text.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]));
    const { id, ...rest } = BIKE;
    assert.deepEqual(['id', ...Object.keys(rest)].filter((key) => !keys.has(key)), [], `${mode} leaves something out`);
  }
});

test('a ride takes its length on the flat and its climb on top; going down is free', () => {
  configure(BIKE);
  assert.equal(seconds({ length_m: 18_000 }), 3600);
  assert.equal(seconds({ length_m: 18_000, up_m: 600 }), 7200);
  assert.equal(seconds({ length_m: 18_000, up_m: 600, down_m: 2000 }), 7200);
  assert.match(pace(), /^18 km\/h on the flat and 600 m of climbing an hour on top of that$/);
});

test('a hike takes time going down too', () => {
  configure(FOOT);
  assert.equal(seconds({ length_m: 4750 }), 3600);
  assert.equal(seconds({ length_m: 4750, up_m: 600, down_m: 1600 }), 3 * 3600);
  assert.match(pace(), /^4\.75 km\/h on the flat, and on top of that an hour for every 600 m up and every 1,600 m down$/);
});

test('what a train, a boat or a lift carries goes at 30 km/h whatever the mode', () => {
  for (const mode of [BIKE, FOOT]) {
    configure(mode);
    assert.equal(Math.round(seconds({ length_m: 30_000, up_m: 1000, down_m: 1000, carried: true })), 3600);
  }
});

test('a mode has the classes of route that it names, in the order of their rank', () => {
  configure(BIKE);
  assert.deepEqual(classes().map((klass) => klass.key), ['national', 'regional', 'local']);
  configure(FOOT);
  assert.deepEqual(classes().map((klass) => klass.number), [1, 2, 3, 4]);
  assert.equal(classNamed('handicap').label, 'Barrier-free');
  assert.equal(classTitle('handicap'), 'barrier-free route');
  assert.equal(classTitle('national'), 'national route');
  assert.equal(classNamed('unheard of'), undefined);
  assert.equal(classTitle('unheard of'), 'unheard of route');
});

test('the page and the build number the classes of route alike', async () => {
  const sql = classNumber('r.class');
  assert.equal(sql, "CASE r.class WHEN 'national' THEN 1 WHEN 'regional' THEN 2 WHEN 'local' THEN 3 WHEN 'handicap' THEN 4 END");
  // scripts/routes/prepare.sql: CREATE OR REPLACE MACRO class_number(word) AS CASE word WHEN … END;
  const prepare = await readFile(new URL('../../scripts/routes/prepare.sql', import.meta.url), 'utf8');
  const macro = /MACRO class_number\(word\) AS (CASE word .*? END);/.exec(prepare)?.[1];
  assert.equal(macro, classNumber('word'));
  assert.equal(new Set(CLASSES.map((klass) => klass.number)).size, CLASSES.length);
});
