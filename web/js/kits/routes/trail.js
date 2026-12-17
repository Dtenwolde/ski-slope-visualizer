// The order a stage is ridden in. The file gives a stage as the edges it is ridden over,
// each with the way round it is ridden, in no order at all. Nothing here asks the
// database or the page: these are plain functions (tests/unit/trail.test.mjs).

/** The junction to set off from: the one given, else one that more arcs leave than reach, else any that an arc leaves. */
function begin(leaving, start) {
  if (start != null && leaving.get(start)?.length) return start;
  const balance = new Map();
  for (const [node, list] of leaving) {
    for (const arc of list) {
      balance.set(node, (balance.get(node) ?? 0) + 1);
      balance.set(arc.to, (balance.get(arc.to) ?? 0) - 1);
    }
  }
  for (const [node, more] of balance) if (more > 0) return node;
  for (const [node, list] of leaving) if (list.length) return node;
  return null;
}

/**
 * Puts arcs into an order in which each begins where the one before ended, using every
 * arc once (Hierholzer's way of walking an Euler trail). A stage that passes a junction
 * twice, or goes up a dead end and comes back, has several such orders: this takes one.
 *   arcs    [{ from, to, … }]: junction to junction, in the direction of travel
 *   start   the junction the stage begins at, if that is known
 * Returns the arcs in runs: one run where the stage hangs together, more where it does not.
 */
export function trail(arcs, start) {
  const leaving = new Map();
  for (const arc of arcs) {
    if (!leaving.has(arc.from)) leaving.set(arc.from, []);
    leaving.get(arc.from).push(arc);
  }
  for (const list of leaving.values()) list.reverse();       // taken from the end: the first listed leaves first
  const runs = [];
  for (let from = begin(leaving, start); from != null; from = begin(leaving)) {
    const walk = [[from, null]], ridden = [];
    while (walk.length) {
      const [node, arc] = walk.at(-1);
      const next = leaving.get(node)?.pop();
      if (next) {
        walk.push([next.to, next]);
      } else {
        walk.pop();
        if (arc) ridden.push(arc);
      }
    }
    runs.push(ridden.reverse());
  }
  return runs;
}

/**
 * The heights along part of an edge, as [metres from where the part begins, height], in
 * the direction of travel.
 *   heights   the edge's heights, evenly spread from its start to its end
 *   f0, f1    the part, as shares of the edge from 0 to 1
 *   length_m  how long the part is
 *   backward  the part is travelled against the edge's direction
 *   stride    take every so-many-th height only; the two ends always
 */
export function heightsOver(heights, f0, f1, length_m, backward = false, stride = 1) {
  const last = heights.length - 1;
  if (last < 1 || !(f1 > f0)) return [[0, heights[0] ?? null], [length_m, heights.at(-1) ?? null]];
  const a = f0 * last, b = f1 * last;
  const at = (p) => {
    const i = Math.min(Math.floor(p), last - 1);
    return heights[i] + (p - i) * (heights[i + 1] - heights[i]);
  };
  const places = [a];
  for (let i = Math.floor(a) + 1; i < b; i++) if (i % stride === 0) places.push(i);
  places.push(b);
  const points = places.map((p) => [(p - a) / (b - a) * length_m, at(p)]);
  return backward ? points.map(([m, z]) => [length_m - m, z]).reverse() : points;
}

/** Metres climbed and dropped over a list of [metres, height]. */
export function climb(points) {
  let up = 0, down = 0;
  for (let i = 1; i < points.length; i++) {
    const rise = points[i][1] - points[i - 1][1];
    if (rise > 0) up += rise; else down -= rise;
  }
  return { up, down };
}

/**
 * What a ride is made of, for its steps. Stretches that follow one signposted route
 * become one leg; so do stretches on which a train, a boat or a cable car carries the
 * bike, and stretches that belong to no route: of those, the ones that follow each other
 * and are signposted alike (`category`, where the mode knows it).
 *   hops   [{ routes: [ids], carried, surface, category, length_m, up_m, down_m, seconds, shape }]
 * A leg's `routes` are the routes all of its stretches share; its `category` is that of
 * its first stretch, which says something only of a leg on no route.
 */
export function legs(hops) {
  const out = [];
  for (const hop of hops) {
    const last = out.at(-1);
    const shared = last ? last.routes.filter((id) => hop.routes.includes(id)) : [];
    const same = last && last.carried === hop.carried
      && (hop.carried ? last.surface === hop.surface
        : shared.length > 0 || (!last.routes.length && !hop.routes.length && last.category === hop.category));
    if (same) {
      last.routes = shared;
      last.length_m += hop.length_m;
      last.up_m += hop.up_m;
      last.down_m += hop.down_m;
      last.seconds += hop.seconds;
      last.shapes.push(hop.shape);
    } else {
      out.push({ carried: hop.carried, surface: hop.surface, category: hop.category, routes: [...hop.routes], length_m: hop.length_m,
        up_m: hop.up_m, down_m: hop.down_m, seconds: hop.seconds, shapes: [hop.shape] });
    }
  }
  return out;
}

/** A list of numbers that came out of the database as text: "431.2 433 …". */
export const numbers = (text) => text ? text.split(' ').map(Number) : [];
