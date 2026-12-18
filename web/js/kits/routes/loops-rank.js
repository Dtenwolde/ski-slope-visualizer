// Round trips, the part that needs no page: how far from the start to look for one, what
// a stretch costs in time before its way is known, and which of the round trips found are
// worth showing (loops.js finds them).

/**
 * What time is reckoned in before a way is known. { perPiece, perMetre } in hours: a piece
 * of the network at the speed on the flat, and a metre of height between two places. In a
 * round trip every metre climbed is also descended, so a metre between two of its corners
 * counts half up and half down.
 */
export const rates = (speed, pieceM) => ({
  perPiece: pieceM / 1000 / speed.flat_kmh,
  perMetre: 0.5 * (1 / speed.climb_m_per_h + (speed.descent_m_per_h ? 1 / speed.descent_m_per_h : 0)),
});

/**
 * How many pieces away to look for the corners of a round trip of so many hours:
 * { fromStart, fromCorner }. No corner lies further from the start than half the time
 * goes on the flat, and no leg between two corners is longer than 45 % of it.
 */
export function reach(hours, speed, pieceM) {
  const perHour = speed.flat_kmh * 1000 / pieceM;
  return { fromStart: Math.ceil(hours / 2 * perHour), fromCorner: Math.ceil(0.45 * hours * perHour) };
}

/** How much of a round trip of two is the same ground: the pieces both have, of the pieces either has. */
export function alike(a, b) {
  const own = new Set(a), other = new Set(b);
  let both = 0;
  for (const piece of other) if (own.has(piece)) both++;
  return both / (own.size + other.size - both || 1);
}

/**
 * The round trips worth showing, the best first. `found`: [{ seconds, repeat, pieces }],
 * `repeat` the share of its length that is walked twice and `pieces` the numbers of the
 * pieces it runs over. Kept are those that take between 0.6 and 1.5 times `seconds` and
 * of which no more than two fifths is gone over twice (half would be there and back); ranked by how near they come to the time and how little
 * of them is walked twice; and of two that are much the same ground, only the better.
 */
export function choose(found, seconds, { most = 5, same = 0.6 } = {}) {
  const score = (loop) => Math.abs(loop.seconds - seconds) / seconds + 1.5 * loop.repeat;
  const near = found
    .filter((loop) => loop.seconds >= 0.6 * seconds && loop.seconds <= 1.5 * seconds && loop.repeat <= 0.4)
    .sort((a, b) => score(a) - score(b));
  const kept = [];
  for (const loop of near) {
    if (kept.length === most) break;
    if (kept.every((other) => alike(loop.pieces, other.pieces) <= same)) kept.push(loop);
  }
  return kept;
}

/**
 * How many metres of a way through several stops are gone over more than once.
 * `parts`: what findWay gave for each part (routing.js): hops of pieces `s0` to `s1` of a stretch.
 */
export function twice(parts) {
  const seen = new Set();
  let again = 0;
  for (const hop of parts.flatMap((part) => part.hops ?? [])) {
    const each = hop.length_m / (hop.s1 - hop.s0 + 1);
    for (let seq = hop.s0; seq <= hop.s1; seq++) {
      const piece = `${hop.edge_id} ${seq}`;
      if (seen.has(piece)) again += each; else seen.add(piece);
    }
  }
  return again;
}
