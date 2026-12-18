// The stops of a way across the map: their list in the panel, a pin for each on the map,
// and the button that makes the next click on the map a stop. A stop is dragged to
// another place on the map by its pin, and to another place in the order by its grip in
// the list. Finding the way through them is the mode's business. A way whose last stop is
// its first is a round trip (core/round.js): that stop is listed as the way back to the
// start, with no letter and no pin of its own, and goes where the start goes.
import { $, h } from './util.js';
import { map, pin, CLICK } from './map.js';
import { showView } from './panel.js';
import { firstLine } from './status.js';
import { letter, isRound, places, withStop, withoutStop, withMoved } from './round.js';

/**
 * The mode's view has, by these ids: ol#stops, button#add-stop.end holding a <b> and a
 * <span>, button#from-here, #route-result (where it says what went wrong), button#route-clear.
 *
 * view         the key of the view all this is in
 * stops        the list itself, kept by the mode: [{ id, label, lon, lat }]
 * max          how many stops a way may have
 * nearest      async (lon, lat) => such a stop, or null if nothing lies near enough
 * called       (stops) => what each of them is called in the list; their labels, unless given
 * far          what to say then;  farFromHere  the same, when the point is where the device is.
 *              Either may be a function that gives the words, for a mode that knows them only later.
 * picking      (on) => void: the map starts or stops taking clicks for stops
 * changed      async ({ fit }) => void: the stops have changed, find the way again
 */
export function stopList({ view, stops, max = 8, nearest, called = (list) => list.map((stop) => stop.label), far, farFromHere, picking = () => {}, changed }) {
  const pins = [];
  let on = false;

  /** The button under the stops: what the next click on it, or on the map, does. */
  function drawAdd() {
    const count = stops.length;
    const button = $('add-stop');
    button.firstElementChild.textContent = letter(places(stops));
    button.lastElementChild.textContent = on
      ? `${CLICK} the map to set ${['the start', 'the end'][count] ?? 'the next stop'}`
      : ['Add a start', 'Add an end'][count] ?? 'Add another stop';
    button.classList.toggle('active', on);
    button.hidden = count >= max;
    $('from-here').hidden = count > 0 || !('geolocation' in navigator);
  }

  /** While picking, a click on the map adds a stop. */
  async function setPicking(next) {
    on = next;
    $('map').classList.toggle('picking', on);
    drawAdd();
    await picking(on);
  }

  /** Puts these stops in the place of all there were. */
  const put = (list) => stops.splice(0, stops.length, ...list);

  function draw() {
    const count = stops.length, lettered = places(stops), names = called(stops);
    const out = (i, title, say) => h('button', { type: 'button', class: 'out', title, 'aria-label': say, onclick: () => remove(i) }, '×');
    $('stops').replaceChildren(
      ...stops.slice(0, lettered).map((stop, i) => h('li', {},
        lettered > 1 ? grip(i, names[i]) : null, h('b', {}, letter(i)), h('span', {}, names[i]),
        out(i, 'Take this stop out', `Take stop ${letter(i)} out`))),
      // the way back of a round trip: no stop of its own; taken out, the way is one way only
      // (in the grip's place it has one that is not there, which keeps it in line with the rows above)
      ...(isRound(stops) ? [h('li', { class: 'back' },
        h('button', { type: 'button', class: 'grip', disabled: true, 'aria-hidden': 'true' }), h('b', {}, letter(0)), h('span', {}, 'Back to the start'),
        out(count - 1, 'One way only: do not come back to the start', 'Take the way back to the start out'))] : []));
    stops.forEach((stop, i) => {
      pins[i] ??= pin(letter(i), (lon, lat) => place(i, lon, lat));
      if (i < lettered) pins[i].show(stop.lon, stop.lat); else pins[i].hide();
    });
    pins.slice(count).forEach((marker) => marker.hide());
    drawAdd();
    $('route-clear').hidden = count === 0;
    if (count) $(`tab-${view}`).dataset.count = lettered; else delete $(`tab-${view}`).dataset.count;
  }

  /**
   * Puts stop `index` at the place nearest to a point. An index one past the last stop adds
   * one: at the end of the way, or in a round trip before the way back.
   */
  async function place(index, lon, lat, { fit = false, far: tooFar = far } = {}) {
    showView(view);
    let stop;
    try {
      stop = await nearest(lon, lat);
    } catch (error) {
      $('route-result').textContent = firstLine(error);
      return;
    }
    if (!stop) {
      $('route-result').textContent = typeof tooFar === 'function' ? tooFar() : tooFar;
      draw();                              // a dragged pin goes back to where it was
      return;
    }
    put(withStop(stops, index, stop));
    draw();
    await setPicking(on && stops.length === 1);     // after the start, the next click is the end
    await changed({ fit });
  }
  const add = (lon, lat, options) => place(stops.length, lon, lat, options);

  /** The start at the place nearest to the device. The position goes no further than this tab. */
  function fromHere() {
    const result = $('route-result');
    result.textContent = 'Asking your device where you are…';
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      result.textContent = '';
      await setPicking(true);                                // the next click on the map sets the end
      await place(0, coords.longitude, coords.latitude, { far: farFromHere });
      const [start] = stops;
      if (start) map.easeTo({ center: [start.lon, start.lat], zoom: Math.max(map.getZoom(), 13) });
    }, (error) => {
      result.textContent = error.code === 1                  // PERMISSION_DENIED
        ? 'This page may not see where you are. Allow it in the browser to start from there.'
        : 'Your device could not tell where it is.';
    }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 });
  }

  /** Takes stop `index` out. In a round trip the last one is the way back: without it the way is one way only. */
  function remove(index) {
    put(withoutStop(stops, index));
    draw();
    return changed({});
  }

  /** Puts these stops in the place of all there were, and has the way found. */
  async function set(list, { fit = false } = {}) {
    showView(view);
    put(list.slice(0, max));
    draw();
    await setPicking(false);
    await changed({ fit });
  }

  /** Puts stop `from` at place `to` in the order, and has the way found again. A round trip stays one. */
  function move(from, to) {
    const next = withMoved(stops, from, to);
    if (next === stops) return Promise.resolve();
    put(next);
    draw();
    return changed({});
  }

  /**
   * What a stop is moved up and down the list by: dragged, with the mouse or a finger, or
   * with the arrow keys. While it is dragged the rows only shift on the screen: the order
   * changes, and the way is found again, when it is let go. The way back of a round trip
   * is not a row to move, or to move another past.
   */
  function grip(from, name) {
    const handle = h('button', { type: 'button', class: 'grip', title: 'Drag to change the order',
      'aria-label': `Move stop ${letter(from)}, ${name}, up or down: drag it, or press the up or down arrow` });
    handle.addEventListener('keydown', (event) => {
      const to = from + ({ ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0);
      if (to === from || to < 0 || to >= places(stops)) return;
      event.preventDefault();
      move(from, to);
      $('stops').children[to].querySelector('.grip').focus();     // the keys keep hold of the stop they moved
    });
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const rows = [...$('stops').children].slice(0, places(stops)), row = rows[from];
      const boxes = rows.map((each) => each.getBoundingClientRect());
      const middle = (i) => boxes[i].top + boxes[i].height / 2;
      const room = boxes[from].height + (boxes[1].top - boxes[0].bottom);      // a row and the gap beside it
      let to = from;
      const over = new AbortController();                    // takes this drag's listeners off the grip
      event.preventDefault();                                // no text is selected on the way
      handle.setPointerCapture(event.pointerId);
      row.classList.add('moving');
      const shift = ({ clientY }) => {
        const by = Math.max(boxes[0].top - boxes[from].top, Math.min(clientY - event.clientY, boxes.at(-1).bottom - boxes[from].bottom));
        // it takes the place of every row whose middle its own edge has passed
        to = from + rows.filter((each, i) => i > from && boxes[from].bottom + by > middle(i)).length
                  - rows.filter((each, i) => i < from && boxes[from].top + by < middle(i)).length;
        rows.forEach((each, i) => {
          const aside = i > from && i <= to ? -room : i < from && i >= to ? room : 0;
          each.style.transform = i === from ? `translateY(${by}px)` : aside ? `translateY(${aside}px)` : '';
        });
      };
      const done = (dropped) => {
        over.abort();
        row.classList.remove('moving');
        for (const each of rows) each.style.transform = '';
        if (dropped) move(from, to);
      };
      handle.addEventListener('pointermove', shift, { signal: over.signal });
      handle.addEventListener('pointerup', () => done(true), { signal: over.signal });
      handle.addEventListener('pointercancel', () => done(false), { signal: over.signal });
    });
    return handle;
  }

  function clear() {
    stops.length = 0;
    draw();
    setPicking(false);
    return changed({});
  }

  /** Brings back the stops an address carries: "lon,lat;lon,lat". Does not find the way. */
  async function restore(text) {
    for (const part of (text ?? '').split(';').slice(0, max)) {
      const [lon, lat] = part.split(',').map(Number);
      const stop = Number.isFinite(lon) && Number.isFinite(lat) ? await nearest(lon, lat) : null;
      if (stop) stops.push(stop);
    }
    draw();
  }

  /** Wires the buttons, once the markup is in the page. */
  function wire() {
    $('add-stop').addEventListener('click', () => setPicking(!on));
    $('from-here').addEventListener('click', fromHere);
    $('route-clear').addEventListener('click', clear);
    drawAdd();
  }

  return { wire, draw, setPicking, place, add, set, fromHere, remove, move, clear, restore };
}
