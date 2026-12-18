// Trips kept on this device: a planned ride, hike or ski route under a name, to bring
// back later, on the mountain too. A trip is all in its address (the mode, the stops,
// what its maker accepts), so that is what is kept, with what to call it; bringing one
// back opens that address. They are in localStorage: on this device and nowhere else.
import { $, h } from './util.js';
import { parse, format } from './url.js';

const KEY = 'ski-saved', MOST = 30;
/** What of an address makes a trip. The rest is how the page happened to look: the camera, the basemap, a query in the console. */
const KEYS = ['mode', 'tab', 'stops', 'tier'];

/** The trip in an address's fragment, as an address of its own. */
export function tripIn(hash) {
  const all = parse(hash);
  return format('', Object.fromEntries(KEYS.filter((key) => all[key]).map((key) => [key, all[key]])));
}

/** `list` with `trip` first, once, and no longer than it may be. */
export function withTrip(list, trip, most = MOST) {
  return [trip, ...list.filter((each) => each.address !== trip.address)].slice(0, most);
}

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(list) ? list.filter((each) => each?.address && each.name) : [];
  } catch {
    return [];              // no storage, or not what was put there
  }
}
function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;           // a browser that keeps nothing
  }
}

/**
 * The mode's view has, by these ids: button#route-save, and details#saved holding a
 * <summary> and a <ul>.
 *
 * describe   () => { name, about, kind } for the trip that is planned, or null if there is
 *            none: what to call it, how long it is, and what kind of trip ("hiking")
 *
 * Gives draw(), to be called whenever the trip changes. The list shows the trips of every
 * mode: one of another mode opens that mode.
 */
export function savedTrips({ describe }) {
  const button = $('route-save'), box = $('saved');
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const open = (trip) => {
    location.hash = trip.address;       // without a camera: the page shows the whole trip
    location.reload();
  };

  function draw() {
    const list = read(), trip = describe(), here = tripIn(location.hash);
    const kept = list.some((each) => each.address === here);
    button.hidden = !trip;
    button.disabled = kept;
    button.textContent = kept ? 'Saved' : 'Save';
    box.hidden = !list.length;
    box.querySelector('summary').textContent = `Saved on this device (${list.length})`;
    box.querySelector('ul').replaceChildren(...list.map((each) => h('li', { 'aria-current': each.address === here ? 'true' : null },
      h('a', { href: `#${each.address}`, onclick: (event) => { event.preventDefault(); open(each); } }, each.name),
      h('small', {}, [each.kind, each.about, each.at ? day.format(new Date(each.at)) : null].filter(Boolean).join(' · ')),
      h('button', { type: 'button', class: 'out', title: 'Forget this one', 'aria-label': `Forget ${each.name}`,
        onclick: () => { write(read().filter((other) => other.address !== each.address)); draw(); } }, '×'))));
  }

  button.addEventListener('click', () => {
    const trip = describe();
    if (!trip) return;
    if (write(withTrip(read(), { ...trip, address: tripIn(location.hash), at: new Date().toISOString() }))) {
      draw();
    } else {
      button.textContent = 'This browser keeps nothing';
    }
  });
  box.open = true;          // at the foot of the view, where it is in nobody's way; whoever closes it finds it closed
  draw();
  return { draw };
}
