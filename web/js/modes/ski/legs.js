// What a way over lifts and runs is made of, worked out from its hops. Nothing here asks
// the database or the page: these are plain functions (tests/unit/legs.test.mjs).

/**
 * Neighbouring pieces of one lift or run become one leg. So do neighbouring runs of one
 * name and colour (OpenStreetMap often maps a piste in several parts) and the pieces of
 * track of one train ride, which have no names at all. A few steps on foot are left out.
 */
export function legs(hops) {
  const out = [];
  const train = (hop) => hop.lift_type === 'railway' && !hop.name;
  for (const hop of hops.filter((h) => h.kind !== 'walk' || h.length_m >= 20)) {
    const last = out.at(-1);
    const same = last && (last.feature_id === hop.feature_id && last.kind === hop.kind
      || (hop.kind === 'run' && last.kind === 'run' && hop.name && last.name === hop.name && last.colour === hop.colour)
      || (train(hop) && train(last)));
    if (same) {
      last.length_m += hop.length_m;
      last.seconds += hop.seconds;
      last.down_m += down(hop);
      last.up_m += up(hop);
      last.shapes.push(hop.shape);
      if (hop.kind === 'ride down') last.kind = 'ride down';   // a train ride with a stretch downhill
    } else {
      // the shapes: to point at the leg on the map
      out.push({ ...hop, down_m: down(hop), up_m: up(hop), shape: undefined, shapes: [hop.shape] });
    }
  }
  return out;
}
// Metres of height lost or gained over a hop, from the heights of its two ends.
const down = (hop) => Math.max(0, (hop.z0 ?? 0) - (hop.z1 ?? 0));
const up = (hop) => Math.max(0, (hop.z1 ?? 0) - (hop.z0 ?? 0));

/**
 * How high the way lies, hop by hop: for each hop a list of [metres along the hop, height],
 * in the direction of travel. A run's heights come out of its profile; a lift is a straight
 * line between its stations; a few steps on foot stay level.
 * profile: Map of a run's id to the heights along its line as mapped, evenly spread.
 */
export function heightsOf(hops, profile) {
  let level = hops.find((hop) => hop.z0 != null)?.z0 ?? null;
  return hops.map((hop) => {
    const heights = profile.get(hop.feature_id);
    let points;
    if (hop.kind === 'run' && heights?.length > 1 && hop.m1 > hop.m0) {
      // the heights are spread evenly along the run's line; the hop covers those from a to b
      const last = heights.length - 1, a = hop.m0 / 1e6 * last, b = hop.m1 / 1e6 * last;
      const at = (p) => {
        const i = Math.min(Math.floor(p), last - 1);
        return heights[i] + (p - i) * (heights[i + 1] - heights[i]);
      };
      const places = [a];
      for (let i = Math.floor(a) + 1; i < b; i++) places.push(i);
      places.push(b);
      points = places.map((p) => [(p - a) / (b - a) * hop.length_m, at(p)]);
      if (hop.backwards) points = points.map(([m, z]) => [hop.length_m - m, z]).reverse();
    } else {
      const start = hop.z0 ?? level;
      points = [[0, start], [hop.length_m, hop.z1 ?? start]];
    }
    level = points.at(-1)[1];
    return points;
  });
}
