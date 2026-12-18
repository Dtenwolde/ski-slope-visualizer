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

/** Whether two legs, or a leg and a stretch, go under one name: carried by the same means, on a route they share, or on no route and signposted alike. */
function alike(a, b) {
  if (a.carried !== b.carried) return false;
  if (a.carried) return a.surface === b.surface;
  return a.routes.length || b.routes.length ? a.routes.some((id) => b.routes.includes(id)) : a.category === b.category;
}

/** One leg out of several that follow each other: every number added up, and the lines of all of them. */
const joined = (named, ...parts) => ({ ...named,
  length_m: parts.reduce((sum, leg) => sum + leg.length_m, 0), up_m: parts.reduce((sum, leg) => sum + leg.up_m, 0),
  down_m: parts.reduce((sum, leg) => sum + leg.down_m, 0), seconds: parts.reduce((sum, leg) => sum + leg.seconds, 0),
  shapes: parts.flatMap((leg) => leg.shapes) });

/** A step shorter than this, in metres, is not worth a line of its own. */
export const SHORT_M = 300;
/** Unless one is carried over it: a ferry across a river is a step at a hundred metres. Under this, a route only touches a bus line. */
export const TOUCH_M = 50;
const tooShort = (leg, short) => leg.length_m < (leg.carried ? Math.min(short, TOUCH_M) : short);

/**
 * Folds the short legs into their neighbours. A way that is the shortest leaves a route
 * for forty metres to cut a corner, and crosses another for ten: as steps of their own
 * these bury the ones that say where the way goes. The rule, shortest leg first: a leg
 * shorter than `short` (a carried one: than TOUCH_M) joins the legs before and after it into one where those two go
 * under one name, and becomes part of the longer of them where they do not.
 *
 * Nothing is lost by it: the legs that come out add up to the same length, climb, descent
 * and time as the ones that went in, and hold the same lines in the same order. A leg
 * keeps the name of the longer of what it is made of; two that were joined over a short
 * one keep the routes they share. No two that follow each other go under one name.
 */
export function fold(list, short = SHORT_M) {
  const out = list.map((leg) => ({ ...leg, routes: [...leg.routes], shapes: [...leg.shapes] }));
  while (out.length > 1) {
    let i = -1;
    for (let j = 0; j < out.length; j++) if (tooShort(out[j], short) && (i < 0 || out[j].length_m < out[i].length_m)) i = j;
    if (i < 0) break;
    const before = out[i - 1], small = out[i], after = out[i + 1];
    if (before && after && alike(before, after)) {
      const named = before.length_m >= after.length_m ? before : after;
      out.splice(i - 1, 3, joined({ ...named, routes: before.routes.filter((id) => after.routes.includes(id)) }, before, small, after));
    } else if (!after || (before && before.length_m >= after.length_m)) {
      out.splice(i - 1, 2, joined(before, before, small));
    } else {
      out.splice(i, 2, joined(after, small, after));
    }
  }
  return out;
}

/**
 * What a ride is made of, for its steps. Stretches that follow one signposted route
 * become one leg; so do stretches on which a train, a boat or a cable car carries the
 * bike, and stretches that belong to no route: of those, the ones that follow each other
 * and are signposted alike (`category`, where the mode knows it). The legs too short to
 * be a step are then folded into their neighbours (fold).
 *   hops   [{ routes: [ids], carried, surface, category, length_m, up_m, down_m, seconds, shape }]
 *   short  what too short is, in metres; 0 for every leg as it is
 * A leg's `routes` are the routes all of its stretches share; its `category` is that of
 * its first stretch, which says something only of a leg on no route.
 */
export function legs(hops, short = SHORT_M) {
  const out = [];
  for (const hop of hops) {
    const last = out.at(-1);
    if (last && alike(last, hop)) {
      last.routes = last.routes.filter((id) => hop.routes.includes(id));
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
  return fold(out, short);
}

/** A list of numbers that came out of the database as text: "431.2 433 …". */
export const numbers = (text) => text ? text.split(' ').map(Number) : [];
