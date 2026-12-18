// Where the map's camera would put a place on the screen, worked out without moving the
// map, and how much room a fit has to leave at the map's sides for the stops of a way to
// lie clear of the buttons over it. Plain arithmetic: core/map.js asks the map for the rest.
const TILE = 512;                          // pixels to the whole world at zoom 0
const VIEW = 36.87 * Math.PI / 180;        // the camera's angle of view, top to bottom
const ROUND_THE_EARTH = 40_075_016.686;    // metres

const across = (lon) => (lon + 180) / 360;
const down = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;

/**
 * Where a point falls on a map of `size` [width, height]: [x, y] in pixels from its top left.
 * point    [lon, lat, height]: the height in metres as the map draws it, 0 unless given
 * camera   { center: [lon, lat], zoom, bearing, pitch, ground }: `ground` is the height of
 *          the land in the middle of the map, which is what the camera looks at
 */
export function onScreen([lon, lat, height = 0], { center, zoom, bearing = 0, pitch = 0, ground = 0 }, [width, tall]) {
  const scale = TILE * 2 ** zoom;
  const east = (across(lon) - across(center[0])) * scale, south = (down(lat) - down(center[1])) * scale;
  const up = (height - ground) * scale / (ROUND_THE_EARTH * Math.cos(center[1] * Math.PI / 180));
  // turned so that the bearing points up the screen: to the right of the middle, and away from the viewer
  const turn = bearing * Math.PI / 180, tilt = pitch * Math.PI / 180;
  const right = east * Math.cos(turn) + south * Math.sin(turn);
  const away = east * Math.sin(turn) - south * Math.cos(turn);
  // the camera looks at the middle from `far` pixels off, leaning back by the pitch: what is nearer to it looks larger
  const far = tall / 2 / Math.tan(VIEW / 2);
  const depth = far + away * Math.sin(tilt) - up * Math.cos(tilt);
  const rise = away * Math.cos(tilt) + up * Math.sin(tilt);
  return [width / 2 + right * far / depth, tall / 2 - rise * far / depth];
}

const SIDES = ['top', 'right', 'bottom', 'left'];

/**
 * The room a fit has to leave at each side of a map of `size`, in pixels, for no point to
 * lie under one of the things over the map or past its edge: { top, right, bottom, left },
 * never less than the room there is now.
 * points   where the camera puts them now: [[x, y]]
 * things   what lies over the map, each a box [left, top, right, bottom]. A thing is got
 *          out of the way at the side of the map it sits closest to; one that would take
 *          more than `most` of the map that way is left alone (a card someone opened).
 * room     the room there is now: { top, right, bottom, left }
 * reach    how far a point's pin reaches around it
 */
export function roomFor(points, things, [width, tall], room, { reach = 0, most = 1 / 3 } = {}) {
  const next = { ...room };
  const span = { top: tall, bottom: tall, left: width, right: width };
  // how far inside a strip along one side a point lies: more than 0 means it has to move away from that side
  const inside = { top: ([, y], depth) => depth - y, bottom: ([, y], depth) => y - (tall - depth),
    left: ([x], depth) => depth - x, right: ([x], depth) => x - (width - depth) };
  const clear = (side, depth, hit) => {
    const deepest = Math.max(...hit.map((point) => inside[side](point, depth)));
    // the room the thing takes, or, where the land's height throws a point further out than that, as much more as it is out by
    if (deepest > 0) next[side] = Math.max(next[side], Math.min(Math.max(depth, room[side] + Math.ceil(deepest)), Math.floor(span[side] * most)));
  };
  for (const side of SIDES) clear(side, reach, points);                  // the edges of the map itself
  for (const [left, top, right, bottom] of things) {
    const under = points.filter(([x, y]) => x > left - reach && x < right + reach && y > top - reach && y < bottom + reach);
    if (!under.length) continue;
    const strips = { top: bottom, right: width - left, bottom: tall - top, left: right };
    const side = SIDES.reduce((best, each) => (strips[each] / span[each] < strips[best] / span[best] ? each : best), 'right');
    if (strips[side] + reach > span[side] * most) continue;
    clear(side, strips[side] + reach, under);
  }
  return next;
}
