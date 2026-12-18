// What the stops of a trip are called where they are read one after another: in its list,
// in the headings of its parts, in its GPX file. A stop goes by its label (routing.js):
// the town it is in, or where it lies from the nearest one, "2 km south of Brig".
// In a heading that reads badly: a part between the corners of a round trip out of Brig
// would be "2 km south of Brig to 1 km east of Brig". There a stop in no town goes by its
// letter, as on the map: "Brig to B", "B to C", "C back to Brig".
// In the list two kinds of stop would say the start's town in every row, or a town that
// the trip does not go to: a stop that can only be told by the start's own town, and a
// corner of a round trip in no town. Those are told by where they lie from the start
// itself: "2.1 km south of A".
// What a stop is called depends on the stops alone, so a trip reads the same however it
// came about: found, set by hand, or opened from its address.
import { metres } from '../../core/util.js';
import { letter, isRound, lettersOf } from '../../core/round.js';

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Which way a bearing points, in words: 0 and 360 are north, 90 is east. */
export const compass = (bearing) => COMPASS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

/** How far `to` lies from `from` and which way, both { lon, lat }: "850 m north", "2.3 km south-east". */
export function whereFrom(from, to) {
  const north = (to.lat - from.lat) * 111_195;
  const east = (to.lon - from.lon) * 111_195 * Math.cos((from.lat + to.lat) * Math.PI / 360);
  const away = Math.hypot(north, east);
  return `${metres(away < 1000 ? Math.max(50, Math.round(away / 50) * 50) : away)} ${compass(Math.atan2(east, north) * 180 / Math.PI)}`;
}

/**
 * What each stop of a trip is called: [{ row, short, alone }].
 *   row     in the list of stops, beside its letter
 *   short   in the heading of a part: "Grindelwald to B"
 *   alone   where the rest of the trip is not in sight, as in a GPX file
 * stops    [{ id, label, lon, lat, place, named }]: `place` is the town a stop is called
 *          after and `named` whether it lies in it (routing.js)
 */
export function namesOf(stops) {
  const [start] = stops;
  const round = isRound(stops), letters = lettersOf(stops);
  return stops.map((stop, i) => {
    // told by the start's town only: another stop in that town, or one out of it that is called after it
    const sameTown = stop.place != null && stop.place === start.place && (start.named || !stop.named);
    const fromStart = stop.id !== start.id && (sameTown || (round && stop.named === false));
    const where = fromStart ? whereFrom(start, stop) : null;
    return {
      row: fromStart ? `${where} of ${letter(0)}` : stop.label,
      short: fromStart || stop.named === false ? letters[i] : stop.label,
      alone: fromStart && start.named ? `${where} of ${start.label}` : stop.label,
    };
  });
}
