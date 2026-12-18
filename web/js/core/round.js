// The stops of a way as a plain list, and what a way that comes back to where it starts
// makes of them. Such a round trip ends on its first stop again: [A, B, C, A]. That last
// stop is no place of its own. It has no letter and no pin, it goes where the start goes,
// and a stop that is added, moved or taken out leaves the way a round trip.
// Nothing here touches the page: core/stops.js draws these lists.

/** The letter of the stop at place `i`: A, B, C… */
export const letter = (i) => String.fromCharCode(65 + i);

/** Whether a way comes back to where it starts: its last stop is its first. */
export const isRound = (stops) => stops.length > 2 && stops[0].id === stops.at(-1).id;

/** How many places a way stops at, each with a letter and a pin: the start of a round trip counts once. */
export const places = (stops) => stops.length - (isRound(stops) ? 1 : 0);

/** The letter each stop goes by. The last stop of a round trip is the start: A again. */
export const lettersOf = (stops) => stops.map((stop, i) => letter(i < places(stops) ? i : 0));

/** A round trip through these places, or just the places where there are too few of them to go round. */
const round = (through) => (through.length > 1 ? [...through, through[0]] : through);

/**
 * The stops with `stop` at place `at`: in the place of the stop there, or as one more where
 * `at` is past the last. One more in a round trip goes in before the way back.
 */
export function withStop(stops, at, stop) {
  const next = [...stops];
  if (isRound(stops) && at >= stops.length) next.splice(-1, 0, stop);
  else next[at] = stop;
  if (isRound(stops) && at === 0) next[next.length - 1] = stop;        // the way back is to the start, wherever that goes
  return next;
}

/** The stops without the one at `at`. Without its way back a round trip is a way out only. */
export function withoutStop(stops, at) {
  if (!isRound(stops)) return stops.filter((stop, i) => i !== at);
  const through = stops.slice(0, -1);
  return at === through.length ? through : round(through.filter((stop, i) => i !== at));
}

/** The stops with the one at `from` moved to place `to`. In a round trip the places change their order, and the way back is to the new start. */
export function withMoved(stops, from, to) {
  const through = stops.slice(0, places(stops));
  if (from === to || [from, to].some((i) => !(i >= 0 && i < through.length))) return stops;
  through.splice(to, 0, ...through.splice(from, 1));
  return isRound(stops) ? round(through) : through;
}

/**
 * What to head each part of a way with: its two stops, "Zermatt to Furi", and for the
 * last part of a round trip "Furi back to Zermatt". `names`: what each stop is called, its label unless given.
 */
export function partTitles(stops, names = stops.map((stop) => stop.label)) {
  return stops.slice(1).map((stop, i) => `${names[i]} ${isRound(stops) && i === stops.length - 2 ? 'back to' : 'to'} ${names[i + 1]}`);
}
