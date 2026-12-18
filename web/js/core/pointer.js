// The pointer on the map: a tip that says what lies under it, and a click that opens it.
import { $, h } from './util.js';
import { map } from './map.js';

const QUERY_LAYERS = ['query-point', 'query-line', 'query-fill'];   // what the SQL console drew lies on top

/** A row of a query's result: its first column, and the next few. */
function describeRow(properties) {
  return [String(Object.values(properties)[0] ?? 'Query result'),
    Object.entries(properties).slice(1, 5).map(([k, v]) => `${k}: ${v}`).join(', ')];
}

/**
 * layers    the mode's layers that answer to the pointer, the one that wins first
 * describe  (hit, point) => [title, about] for a feature of one of them
 * open      (hit) => true if a click on that feature opened something
 * opens     (hit) => true if a click on it would: the pointer turns into a hand there.
 *           Without it, every feature of a layer that is not passive counts
 * passive   layers that say what they are but are not there to be clicked
 * picking   () => true while a click on the map means a place and not a thing
 * pick      (lon, lat) => void, the place that was clicked while picking
 */
export function initPointer({ layers, describe, open, opens = () => true, passive = [], picking = () => false, pick = () => {} }) {
  const order = [...QUERY_LAYERS, ...layers];
  const topmost = (point) => {
    const hits = map.queryRenderedFeatures(point, { layers: order.filter((id) => map.getLayer(id)) });
    return order.map((id) => hits.find((f) => f.layer.id === id)).find(Boolean);
  };
  const about = (hit, point) => QUERY_LAYERS.includes(hit.layer.id) ? describeRow(hit.properties) : describe(hit, point);

  const tip = $('tip');
  const showTip = (hit, point) => {
    if (!hit) { tip.hidden = true; return; }
    const [title, text] = about(hit, point);
    tip.replaceChildren(h('strong', {}, title), h('span', {}, text));
    tip.hidden = false;
    // beside the pointer, and inside the map
    const { clientWidth, clientHeight } = map.getContainer();
    tip.style.left = `${Math.max(4, Math.min(point.x + 14, clientWidth - tip.offsetWidth - 4))}px`;
    tip.style.top = `${Math.max(4, Math.min(point.y + 14, clientHeight - tip.offsetHeight - 4))}px`;
  };
  map.on('mousemove', (event) => {
    const hit = picking() ? null : topmost(event.point);
    // a hand only where a click opens something: the tip says what the rest is
    map.getCanvas().style.cursor = hit && !passive.includes(hit.layer.id) && (QUERY_LAYERS.includes(hit.layer.id) || opens(hit)) ? 'pointer' : '';
    showTip(hit, event.point);
  });
  map.on('mouseout', () => { tip.hidden = true; });
  map.on('movestart', () => { tip.hidden = true; });
  map.on('click', (event) => {
    if (picking()) { pick(event.lngLat.lng, event.lngLat.lat); return; }
    const hit = topmost(event.point);
    const opened = hit && !QUERY_LAYERS.includes(hit.layer.id) && open(hit);
    if (!opened) showTip(hit, event.point);     // nothing to open: say what it is, which is all a finger gets to see of it
  });
}
