// What differs between the modes made of signposted routes: set once by the mode, before
// anything else here runs (mode.js).
//   id          the mode's name, and the folder its data is in
//   title       the page's title and heading
//   routes      what its routes are called: "cycling routes"
//   search      the search box's placeholder
//   source      where the routes come from, for the map's ⓘ; credits: the panel's last line
//   classes     the classes of route it has, of those in classes.js
//   technique   the routes are graded for skill as well as for fitness
//   singleTrails  single trails are told apart from other unpaved ways
//   gradient    four gradients in per cent that part the network into five classes
//   colouring   how the network is coloured to begin with: a key of colourings.js
//   categories  the categories its ways are signposted in, where they are known, or null:
//               { label, head, note, none, classes: [{ key, label, colour, caution }] } for a
//               colouring of its own; `key` is the number in the data, `none` what a way
//               without one is, `caution` what a trip over such a way is told, if anything
//   tiers       what a visitor may accept of those categories on a trip, from least to
//               most, or null: { usual, steps: [{ key, upTo, label, adds }] }. `upTo` is the
//               hardest category a step takes, `key` what the address calls it, `label`
//               what it is called after "I accept", `adds` what it takes that the step
//               before does not; `usual` is the key of the step a trip begins with. The
//               last step takes every way.
//   loops       round trips are found from a start, or null: { hours, usual }, the lengths
//               to choose from in hours and the one to begin with
//   wider       a wider network than the routes' own, of every signposted way, that trips
//               are planned over and that is read region by region (wider.js), or null:
//               { folder, zoom, piece, one, over, source }: the folder inside the mode's
//               that it is in, the zoom from which the map shows it, the length of its
//               pieces in metres, what one of its ways is called ("signposted trail") and
//               what a trip runs over ("every signposted hiking trail"), where it comes from
//   trip        what a way from A to B is called: "ride", "hike"
//   moving      what one does on it: "riding", "walking"
//   speed       for the time a trip takes: { flat_kmh, climb_m_per_h }, and descent_m_per_h
//               where going down takes time of its own
//   timed       the file says how long each stage takes (stage.hours_out, hours_back)
//   caveat      what a visitor has to know of the network before planning over it, or ''
//   creator     who a GPX file says made it;  file: the start of a GPX file's name
//   town        a town on the network, for the SQL console's graph example
export const config = {};
const KEYS = ['id', 'title', 'routes', 'search', 'source', 'credits', 'classes', 'technique', 'singleTrails', 'gradient',
  'colouring', 'categories', 'tiers', 'loops', 'wider', 'trip', 'moving', 'speed', 'timed', 'caveat', 'creator', 'file', 'town'];

/** Takes what a mode says of itself. A mode that leaves something out does not start. */
export function configure(values) {
  const missing = KEYS.filter((key) => !Object.hasOwn(values, key));
  if (missing.length) throw new Error(`A mode of signposted routes has to say its ${missing.join(', ')}.`);
  return Object.assign(config, values);
}

/** What a visitor may accept on a trip, from least to most: none where the mode has no such choice. */
export const tierSteps = () => config.tiers?.steps ?? [];
/** Which of those steps a trip begins with: its place among them. */
export const usualTier = () => Math.max(0, tierSteps().findIndex((step) => step.key === config.tiers?.usual));
/** The place of the step that the address calls `key`, or the usual one. */
export function tierNamed(key) {
  const found = tierSteps().findIndex((step) => step.key === key);
  return found < 0 ? usualTier() : found;
}

/**
 * Roughly how long a stretch takes: its length at the speed on the flat, plus its climb
 * and, where the mode says so, its descent. A train or a cable car at 30 km/h.
 */
export function seconds({ length_m, up_m = 0, down_m = 0, carried = false }) {
  if (carried) return length_m / (30 / 3.6);
  const { flat_kmh, climb_m_per_h, descent_m_per_h } = config.speed;
  return length_m / (flat_kmh / 3.6) + 3600 * (up_m / climb_m_per_h + (descent_m_per_h ? down_m / descent_m_per_h : 0));
}

/** The rule behind `seconds`, in words. */
export function pace() {
  const { flat_kmh, climb_m_per_h, descent_m_per_h } = config.speed;
  const n = (value) => value.toLocaleString('en');
  return descent_m_per_h
    ? `${n(flat_kmh)} km/h on the flat, and on top of that an hour for every ${n(climb_m_per_h)} m up and every ${n(descent_m_per_h)} m down`
    : `${n(flat_kmh)} km/h on the flat and ${n(climb_m_per_h)} m of climbing an hour on top of that`;
}
