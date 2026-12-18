// Where the camera puts a place on the screen, and the room a fit leaves for the stops of
// a way to lie clear of the map's buttons (web/js/core/camera.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { onScreen, roomFor } from '../../web/js/core/camera.js';

const PHONE = [390, 299];                      // the map of a phone held upright
const middle = [8.03, 46.63];
const within = (got, wanted, by, what) => got.forEach((value, i) =>
  assert.ok(Math.abs(value - wanted[i]) <= by, `${what ?? ''} [${got.map((n) => n.toFixed(1))}] is not [${wanted}]`));

test('the middle of the map is the middle of the screen, however the camera is turned and tilted', () => {
  for (const camera of [{ zoom: 12 }, { zoom: 9, bearing: 70 }, { zoom: 14, bearing: -100, pitch: 60 }, { zoom: 12, pitch: 45, ground: 1500 }]) {
    within(onScreen([...middle, camera.ground ?? 0], { center: middle, ...camera }, PHONE), [195, 149.5], 1e-9);
  }
});

test('on a flat map seen from straight above, a place lies as far from the middle as the zoom says', () => {
  const camera = { center: middle, zoom: 12 };
  const perDegree = 512 * 2 ** 12 / 360;                       // pixels to a degree of longitude
  within(onScreen([8.04, 46.63], camera, PHONE), [195 + 0.01 * perDegree, 149.5], 1e-6);
  const [x, y] = onScreen([8.03, 46.64], camera, PHONE);
  assert.equal(x, 195);
  assert.ok(y < 149.5, 'north is up');
  // a zoom level more, and it is twice as far out
  within(onScreen([8.04, 46.63], { ...camera, zoom: 13 }, PHONE), [195 + 0.02 * perDegree, 149.5], 1e-6);
  // turned to face east, what lies east is up the screen
  within(onScreen([8.04, 46.63], { ...camera, bearing: 90 }, PHONE), [195, 149.5 - 0.01 * perDegree], 1e-6);
});

test('seen at a slant, what lies away from the viewer is drawn closer together and what lies near further apart', () => {
  const flat = { center: middle, zoom: 12 }, tilted = { ...flat, pitch: 60 };
  const up = (point, camera) => 149.5 - onScreen(point, camera, PHONE)[1];
  assert.ok(up([8.03, 46.64], tilted) < up([8.03, 46.64], flat) / 2);
  assert.ok(-up([8.03, 46.622], tilted) > 0);
  // to the side, the far half of the map is narrower than the near half
  const across = (point) => onScreen(point, tilted, PHONE)[0] - 195;
  assert.ok(across([8.04, 46.64]) < across([8.04, 46.63]) && across([8.04, 46.63]) < across([8.04, 46.625]));
});

test('a place higher than the middle of the map is nearer to the camera, and lies further out', () => {
  const camera = { center: middle, zoom: 12.4, ground: 1300 };
  const [level] = onScreen([8.05, 46.63, 1300], camera, PHONE), [higher] = onScreen([8.05, 46.63, 2300], camera, PHONE), [lower] = onScreen([8.05, 46.63, 800], camera, PHONE);
  assert.ok(higher > level && level > lower);
  // by as much as it is nearer: the camera hangs 1.5 map heights over the middle
  const far = 299 * 1.5, metre = 512 * 2 ** 12.4 / (40_075_016.686 * Math.cos(46.63 * Math.PI / 180));
  within([(higher - 195) / (level - 195)], [far / (far - 1000 * metre)], 1e-3);
});

test('it puts places where the map itself draws them', () => {
  // three stops above Grindelwald with their heights as the map has them, and where MapLibre 5.24 projected them
  const stops = [[8.033874, 46.624494], [8.01243, 46.639501], [8.049206, 46.636874]];
  const seen = [
    { camera: { center: [8.06, 46.63], zoom: 11.5, ground: 1515 }, size: [860, 800], high: [1344, 1638, 1728], at: [[323, 433], [233, 343], [385, 358]] },
    { camera: { center: [8.035, 46.63], zoom: 13.3, bearing: -100, pitch: 30, ground: 1533 }, size: [860, 800], high: [1344, 1630, 1718], at: [[324, 387], [658, 169], [550, 602]] },
    { camera: { center: [8.03, 46.632], zoom: 13, bearing: 30, pitch: 55, ground: 1592 }, size: [860, 800], high: [1344, 1630, 1718], at: [[537, 485], [190, 391], [567, 292]] },
    { camera: { center: [8.035, 46.63], zoom: 13.3, bearing: -100, pitch: 30, ground: 1533 }, size: PHONE, high: [1344, 1630, 1718], at: [[95, 137], [391, -50], [351, 411]] },
    { camera: { center: [8.06, 46.63], zoom: 11.5, ground: 1515 }, size: PHONE, high: [1344, 1638, 1728], at: [[90, 182], [-4, 92], [149, 107]] },
  ];
  for (const { camera, size, high, at } of seen) {
    stops.forEach((stop, i) => within(onScreen([...stop, high[i]], camera, size), at[i], 1.5, `zoom ${camera.zoom} on ${size}:`));
  }
});

// What lies over the map of a phone: the Layers button, the zoom and compass buttons, "where am I", and the ⓘ of the credits.
const BUTTONS = [[10, 10, 74, 44], [351, 10, 380, 112], [351, 122, 380, 156], [356, 265, 380, 289]];
const ROOM = { top: 49, right: 49, bottom: 49, left: 49 };

test('stops that lie clear of everything ask for no more room', () => {
  assert.deepEqual(roomFor([[200, 150], [60, 80], [320, 230]], BUTTONS, PHONE, ROOM, { reach: 20 }), ROOM);
  assert.deepEqual(roomFor([], BUTTONS, PHONE, ROOM, { reach: 20 }), ROOM);
});

test('a stop under the buttons at the right asks for room at the right: the buttons\' width and the reach of its pin', () => {
  // the buttons begin at x = 351, and a pin there reaches 20 px
  assert.deepEqual(roomFor([[340, 91]], BUTTONS, PHONE, ROOM, { reach: 20 }), { ...ROOM, right: 59 });
  // as the fit of a round trip left it: the pin's middle at x = 346, which is 5 px past the room it was given as well
  assert.deepEqual(roomFor([[346, 91]], BUTTONS, PHONE, ROOM, { reach: 20 }), { ...ROOM, right: 64 });
  // under the ⓘ in the corner, which sits closer to the right than to the bottom
  assert.deepEqual(roomFor([[340, 270]], BUTTONS, PHONE, ROOM, { reach: 20 }), { ...ROOM, right: 54 });
  // beside the buttons with a pin that does not reach them: nothing
  assert.deepEqual(roomFor([[330, 91]], BUTTONS, PHONE, ROOM, { reach: 20 }), ROOM);
});

test('a stop under the Layers button asks for room at the top', () => {
  assert.deepEqual(roomFor([[50, 55]], BUTTONS, PHONE, ROOM, { reach: 20 }), { ...ROOM, top: 64 });
  // one in each corner: room at the top and at the right
  assert.deepEqual(roomFor([[50, 55], [340, 91]], BUTTONS, PHONE, ROOM, { reach: 20 }), { ...ROOM, top: 64, right: 59 });
});

test('where the room was given and a stop still lies in the way, it asks for as much more as the stop is in by', () => {
  // the land's height threw it 6 px further out than a flat map has it
  const room = { ...ROOM, right: 59 };
  assert.deepEqual(roomFor([[337, 91]], BUTTONS, PHONE, room, { reach: 20 }), { ...room, right: 65 });
  // and never less than there is
  assert.deepEqual(roomFor([[200, 150]], BUTTONS, PHONE, room, { reach: 20 }), room);
});

test('a stop at the edge of the map, or past it, asks for room there', () => {
  assert.deepEqual(roomFor([[200, 290]], [], PHONE, ROOM, { reach: 20 }), { ...ROOM, bottom: 60 });
  assert.deepEqual(roomFor([[-12, 150]], [], PHONE, ROOM, { reach: 20 }), { ...ROOM, left: 81 });
});

test('a card that someone opened over a good part of the map is left alone, and no side takes more than a third of the map', () => {
  const card = [10, 10, 240, 280];                       // the layers, opened
  assert.deepEqual(roomFor([[120, 150]], [card], PHONE, ROOM, { reach: 20 }), ROOM);
  // on a wide map the same card is got out of the way at the left
  assert.deepEqual(roomFor([[120, 150]], [card], [900, 800], ROOM, { reach: 20 }), { ...ROOM, left: 260 });
  // a stop far past the edge: the room stops at a third
  assert.deepEqual(roomFor([[600, 150]], [], PHONE, ROOM, { reach: 20 }), { ...ROOM, right: 130 });
});
