// The page's state in the address, after the "#", so that a link reopens the same view.
//   map=…    the camera. MapLibre keeps it there itself and reads that part raw, so it is
//            passed through untouched; everything else is percent-encoded.
//   mode=…   the mode the page is in (js/modes.js). Left out for the default one.
//   the rest what the mode keeps there (writeState) and what the page keeps for itself
//            whatever the mode, such as the SQL console's query (keep). Of this, only what
//            means the same in every mode goes along to another one: the basemap.

const isCamera = (part) => part.startsWith('map=');
const split = (hash) => hash.replace(/^#/, '').split('&').filter(Boolean);

/** The keys and values in an address's fragment, the camera left out. */
export function parse(hash) {
  const state = {};
  for (const part of split(hash)) {
    const at = part.indexOf('=');
    if (at < 1 || isCamera(part)) continue;
    try {
      state[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1));
    } catch { /* a mangled value: ignore it */ }
  }
  return state;
}

/** A fragment (without its "#") that keeps the camera of `hash` and says `state`. Keys without a value are left out. */
export function format(hash, state) {
  const next = split(hash).filter(isCamera);
  for (const [key, value] of Object.entries(state)) {
    if (value != null && value !== '') next.push(`${key}=${encodeURIComponent(value)}`);
  }
  return next.join('&');
}

const fragment = () => globalThis.location?.hash ?? '';

/** What the address carried when the page was opened. */
export const initial = parse(fragment());
export const cameraGiven = split(fragment()).some(isCamera);

let mode = null;            // the mode, if the address is to name it
let ofTheMode = {};
const ofThePage = {};
const carried = new Set();  // the keys of the page that go along to another mode

// Until the mode has said what it shows, the address still carries what the page was
// opened with, and the mode has yet to read some of it: that stays as it is.
let begun = false;

function write() {
  const next = format(fragment(), { ...(begun ? { mode, ...ofTheMode } : parse(fragment())), ...ofThePage });
  if (`#${next}` === fragment() || (!next && !fragment())) return;
  history.replaceState(history.state, '', next ? `#${next}` : location.pathname + location.search);
}

/** Says which mode the page is in. `id` is null for the default mode, which the address does not name. */
export function openedAs(id) {
  mode = id;
}

/** What the mode keeps in the address: all of its keys at once. */
export function writeState(state) {
  ofTheMode = state;
  begun = true;
  write();
}

/** One key the page keeps in the address whatever the mode writes. `everyMode`: it goes along when another mode is opened. */
export function keep(key, value, { everyMode = false } = {}) {
  ofThePage[key] = value;
  if (everyMode) carried.add(key);
  write();
}

/**
 * The fragment that opens another mode on the same part of the map. What one mode keeps
 * means nothing to the next; what the page keeps for every mode goes along.
 */
export const fragmentFor = (id) => format(fragment(), { mode: id, ...Object.fromEntries([...carried].map((key) => [key, ofThePage[key]])) });
