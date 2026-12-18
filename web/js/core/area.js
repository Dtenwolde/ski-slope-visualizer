// An area of the map that is kept for use without a connection (keep.js): which tiles it
// takes, what they weigh, and how much one press may fetch. Nothing here asks the page,
// the map or the network: these are plain functions (tests/unit/area.test.mjs).
//
// A tile is a square of the map at one level: at level 0 one tile is the world, and every
// level has four tiles for each tile of the level above. The map is made of tiles of
// several kinds: the base map's shapes, its relief, the terrain, and the pictures that
// can lie under the lines (base.js). Of each kind an area holds every tile that touches
// its box, from the level that shows the country as a whole (FROM) to the finest level
// kept of that kind. The coarse levels are few and make the area findable: the map can
// be zoomed out of it, and opens on it from far away.
//
// The numbers that the limits below come from: the valley of Grindelwald at zoom 11.5, the
// tiles counted and weighed as WEIGHT has them (measured, December 2026).
//
//                                      on a desktop (a map of 1080 by 909)   on a phone (390 by 380)
//   the base map, levels 5 to 14       2 x 220 tiles, 62 MB                  2 x 45 tiles, 14 MB
//   the terrain, levels 5 to 12        35 tiles, 6 MB                        11 tiles, 2 MB
//   a picture, levels 5 to 15          745 tiles, 22 MB                      126 tiles, 4 MB
//   the steep slopes, levels 5 to 14   220 tiles, 1 MB                       45 tiles, 0.3 MB
//
// So a valley is 70 MB in 475 files on a desktop, 93 MB in 1,440 with the national map
// and the steep slopes on, and 17 to 21 MB in 100 to 270 files on a phone. The offline
// walk-through keeps two areas and finds what they take within a tenth of what was said.
//
// A level closer in is four times the tiles: the finest level kept is three quarters of
// all of them. So an area that is too much loses its finest levels one at a time, and
// never the level that was on the screen when it was kept.

/** The level that shows the country as a whole on a phone. The terrain is asked for at this level in every view, too. */
export const FROM = 5;

// swisstopo's terms ask that its services are not harvested by robots at high intensity.
// One press fetches what a visitor would see by looking around the area in view, and no
// more than MOST_TILES tiles (and a dozen fonts and symbols), AT_ONCE at a time, a round
// of them no sooner than every PACE_MS: at most 25 requests a second, which the map
// makes itself while it is dragged about. What the browser holds already is not asked
// for again.
export const MOST_TILES = 2500;
export const AT_ONCE = 4;
export const PACE_MS = 160;
/** What one area may take, and all of them together: a phone has to hold them. */
export const MOST_BYTES = 150e6;
export const MOST_KEPT = 400e6;

/**
 * What a tile weighs in kilobytes as the browser holds it, by the type of its source and
 * by level; over the line it is about two thirds of that for the base map's. Measured
 * around Zermatt, where the relief is heaviest: in the lowlands an area takes a quarter
 * less. The base map has two sources, its shapes and its relief: this is their mean.
 */
const WEIGHT = {
  vector: [180, 180, 180, 180, 180, 180, 467, 257, 179, 93, 618, 402, 272, 146, 93],
  'raster-dem': [205, 205, 205, 205, 205, 205, 265, 272, 258, 223, 188, 144, 156],
};
/** The kilobytes of a tile of a source of this type at a level. */
export const weightOf = (type) => (z) => WEIGHT[type][Math.min(z, WEIGHT[type].length - 1)];
/** The fonts and symbols of the map, which every area holds: a megabyte, roughly. */
const FILES_BYTES = 1e6;

const column = (lon, z) => (lon + 180) / 360 * 2 ** z;
const row = (lat, z) => {
  const within = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
  return (1 - Math.asinh(Math.tan(within)) / Math.PI) / 2 * 2 ** z;
};

/**
 * The tiles of one level that touch a box, [[west, south], [east, north]]: their columns
 * and rows, { x0, x1, y0, y1 }, both ends counted; null if there are none. `within`:
 * [west, south, east, north], the box the kind has tiles for, read as MapLibre reads it.
 */
export function tilesAt(z, [[west, south], [east, north]], within) {
  const last = 2 ** z - 1;
  let x0 = Math.floor(column(west, z)), x1 = Math.floor(column(east, z));
  let y0 = Math.floor(row(north, z)), y1 = Math.floor(row(south, z));
  if (within) {
    x0 = Math.max(x0, Math.floor(column(within[0], z)));
    x1 = Math.min(x1, Math.ceil(column(within[2], z)) - 1);
    y0 = Math.max(y0, Math.floor(row(within[3], z)));
    y1 = Math.min(y1, Math.ceil(row(within[1], z)) - 1);
  }
  x0 = Math.max(x0, 0);
  y0 = Math.max(y0, 0);
  x1 = Math.min(x1, last);
  y1 = Math.min(y1, last);
  return x1 < x0 || y1 < y0 ? null : { x0, x1, y0, y1 };
}

const countAt = (z, box, within) => {
  const at = tilesAt(z, box, within);
  return at ? (at.x1 - at.x0 + 1) * (at.y1 - at.y0 + 1) : 0;
};

/**
 * What of the box is kept, within what one area may take.
 *   kinds   [{ tiles, from, finest, shown, within, weight }]: `tiles` the addresses of a
 *           tile ({z}, {x}, {y}), one for each server; `finest` the finest level worth
 *           keeping; `shown` the level on the screen now, below which nothing is cut;
 *           `weight(z)` the kilobytes of a tile
 * Returns { kinds: [{ tiles, from, to, within }], count, bytes, whole }: `whole` says
 * that every kind is kept to its finest level. Returns null if even the levels on the
 * screen are too much.
 */
export function plan(box, kinds, { most = MOST_TILES, room = MOST_BYTES } = {}) {
  const levels = kinds.map((kind) => {
    const of = [];
    for (let z = kind.from; z <= kind.finest; z++) {
      const count = countAt(z, box, kind.within);
      of[z] = { count, bytes: count * kind.weight(z) * 1000 };
    }
    return of;
  });
  const to = kinds.map((kind) => kind.finest);
  const sum = (what) => levels.reduce((all, of, i) => {
    for (let z = kinds[i].from; z <= to[i]; z++) all += of[z][what];
    return all;
  }, 0);
  const floor = (i) => Math.max(kinds[i].shown, kinds[i].from);
  const share = (i) => Math.max(levels[i][to[i]].count / most, levels[i][to[i]].bytes / room);
  let count = sum('count'), bytes = sum('bytes') + FILES_BYTES;
  while (count > most || bytes > room) {
    // The finest level goes of the kind that reaches furthest in from what is on the
    // screen; of two that reach as far, of the one whose finest level is the larger.
    let cut = -1;
    for (let i = 0; i < kinds.length; i++) {
      const deeper = cut < 0 ? 1 : (to[i] - floor(i)) - (to[cut] - floor(cut));
      if (to[i] > floor(i) && (deeper > 0 || (deeper === 0 && share(i) > share(cut)))) cut = i;
    }
    if (cut < 0) return null;
    count -= levels[cut][to[cut]].count;
    bytes -= levels[cut][to[cut]].bytes;
    to[cut]--;
  }
  return {
    kinds: kinds.map(({ tiles, from, within }, i) => ({ tiles, from, to: to[i], ...(within && { within }) })),
    count, bytes, whole: kinds.every((kind, i) => to[i] === kind.finest),
  };
}

/**
 * The address of every file of an area, { box, kinds, files }: its fonts and symbols
 * first, then its tiles, the coarsest level first, so that what is fetched of an area
 * that was not finished is a whole map, though a coarser one. Among several servers the
 * one is named that MapLibre asks: by the tile's column and row.
 */
export function addressesOf({ box, kinds, files = [] }) {
  const all = [...files];
  const finest = Math.max(...kinds.map((kind) => kind.to));
  for (let z = Math.min(...kinds.map((kind) => kind.from)); z <= finest; z++) {
    for (const { tiles, from, to, within } of kinds) {
      const at = z >= from && z <= to && tilesAt(z, box, within);
      if (!at) continue;
      for (let x = at.x0; x <= at.x1; x++) {
        for (let y = at.y0; y <= at.y1; y++) {
          all.push(tiles[(x + y) % tiles.length].replace('{z}', z).replace('{x}', x).replace('{y}', y));
        }
      }
    }
  }
  return all;
}

/** Whether one area holds everything another does: the other can go from the list without a file being dropped. */
export function covers(area, other) {
  const [[west, south], [east, north]] = area.box, [[w, s], [e, n]] = other.box;
  return west <= w && south <= s && east >= e && north >= n
    && other.kinds.every((theirs) => area.kinds.some((mine) => mine.tiles[0] === theirs.tiles[0] && mine.from <= theirs.from && mine.to >= theirs.to))
    && (other.files ?? []).every((file) => (area.files ?? []).includes(file));
}

/** The addresses that go when an area is dropped: its own, but those that another area holds as well. */
export function toDropOf(area, others) {
  const mine = new Set(addressesOf(area));
  for (const other of others) for (const address of addressesOf(other)) mine.delete(address);
  return [...mine];
}

/** Megabytes in words: "0.8 MB", "24 MB", and rounder where it is a guess: "about 90 MB". */
export function megabytes(bytes, { about = false } = {}) {
  const mb = bytes / 1e6;
  if (!about) return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const step = mb < 10 ? 1 : mb < 100 ? 5 : 10;
  return `about ${Math.max(1, Math.round(mb / step) * step)} MB`;
}
