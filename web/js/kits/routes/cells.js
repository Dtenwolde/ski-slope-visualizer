// The regions a wider network is read by (wider.js): which of them a box on the map
// touches, and which of those that have been drawn are kept. Nothing here asks the
// database or the page: these are plain functions (tests/unit/cells.test.mjs).

/** The box of `metres` to every side of a point, as [[west, south], [east, north]] in degrees. */
export function boxAround(lon, lat, metres) {
  const north = metres / 111_320, east = north / Math.cos(lat * Math.PI / 180);
  return [[lon - east, lat - north], [lon + east, lat + north]];
}

/**
 * The cells whose own box touches a box: their numbers.
 *   cells   [{ cell, west, south, east, north }]: the box is that of the cell's ways, which
 *           may reach out of its square, so neighbours overlap
 */
export const cellsIn = (cells, [[west, south], [east, north]]) => cells
  .filter((c) => c.west <= east && c.east >= west && c.south <= north && c.north >= south)
  .map((c) => c.cell);

/**
 * Which keys stay in a store that holds no more than `most`: those wanted now, then the
 * ones used last. `used` lists the keys held, the one used longest ago first. Returns the
 * keys to drop.
 */
export function toDrop(used, wanted, most) {
  const needed = new Set(wanted);
  const spare = used.filter((key) => !needed.has(key));
  return spare.slice(0, Math.max(0, used.length - most));
}
