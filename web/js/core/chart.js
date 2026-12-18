// One line against one axis, with a crosshair that reads values under the pointer or
// the arrow keys. Used for a run's elevation profile and an area's freezing level.
import { svg, fmt } from './util.js';

/** How strong the wash is under the spans of a chart: every other one darker. */
const SPAN_TONES = [0.3, 0.08];

/**
 * points:  [{ x, y, ... }] in x order
 * colour:  the line's ink
 * wash:    fill under the line (for a line anchored to the bottom of its range)
 * refs:    [{ y, label }] horizontal reference lines
 * xTicks:  [{ x, label, anchor }]
 * read:    (point) => [headline, detail]   the tooltip's two lines
 * aria:    a sentence describing the chart
 * onPoint: (point | null) => void          the point under the crosshair, for whoever shows it elsewhere
 * spans:   [{ x0, x1, label }] stretches of the x axis that follow each other, told apart by a
 *          wash that is darker under every other one, a line where one ends and its label on top
 * height:  of the drawing, against a width of 388
 * It is drawn as wide as its box, so that its words have the size the stylesheet gives them.
 */
export function lineChart(box, { points, colour, wash = false, refs = [], xTicks = [], spans = [], read, aria, onPoint, height = 190 }) {
  box.replaceChildren();
  if (points.length < 2) return;
  const W = Math.max(260, Math.round(box.clientWidth) || 388), H = Math.round(height * W / 388), m = { top: spans.length ? 20 : 12, right: 14, bottom: 26, left: 58 };
  const plotW = W - m.left - m.right, plotH = H - m.top - m.bottom;
  const x0 = points[0].x, x1 = points.at(-1).x;
  const values = [...points.map((p) => p.y), ...refs.map((r) => r.y)];
  const lo = Math.min(...values), hi = Math.max(...values);
  const step = [10, 20, 50, 100, 200, 500, 1000, 2000].find((s) => (hi - lo) / s <= 4) ?? 2000;
  const y0 = Math.floor(lo / step) * step, y1 = Math.max(Math.ceil(hi / step) * step, y0 + step);
  const x = (v) => m.left + ((v - x0) / (x1 - x0)) * plotW;
  const y = (v) => m.top + (1 - (v - y0) / (y1 - y0)) * plotH;

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0,
    'aria-label': `${aria} Use the arrow keys to read values.` });
  const grid = svg('g', { class: 'grid' }), axis = svg('g', { class: 'axis' }), ref = svg('g', { class: 'ref' });
  for (let v = y0; v <= y1; v += step) {
    grid.append(svg('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }));
    axis.append(svg('text', { x: m.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, `${fmt(v)} m`));
  }
  for (const t of xTicks) {
    axis.append(svg('text', { x: x(t.x), y: H - 8, 'text-anchor': t.anchor ?? 'middle' }, t.label));
  }
  for (const r of refs) {
    ref.append(svg('line', { x1: m.left, x2: W - m.right, y1: y(r.y), y2: y(r.y) }));
    // Above the line, unless that would leave the plot.
    const above = y(r.y) - 4 > m.top + 10;
    ref.append(svg('text', { x: W - m.right - 2, y: above ? y(r.y) - 4 : y(r.y) + 12, 'text-anchor': 'end' }, r.label));
  }
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  root.append(grid, axis);
  if (spans.length) {
    // Under the line, each span's own stretch of it: every other one darker (SPAN_TONES).
    const parted = svg('g', { class: 'spans' });
    spans.forEach((span, n) => {
      const own = points.filter((p) => p.x >= span.x0 && p.x <= span.x1);
      if (own.length > 1) {
        const under = own.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
        parted.append(svg('path', { d: `${under}L${x(own.at(-1).x).toFixed(1)},${y(y0)}L${x(own[0].x).toFixed(1)},${y(y0)}Z`,
          fill: colour, 'fill-opacity': SPAN_TONES[n % 2] }));
      }
      if (n) parted.append(svg('line', { x1: x(span.x0), x2: x(span.x0), y1: m.top - 4, y2: m.top + plotH }));
      // its label, where the span is wide enough to carry it
      if (x(span.x1) - x(span.x0) >= 7 * String(span.label).length + 4) {
        parted.append(svg('text', { x: (x(span.x0) + x(span.x1)) / 2, y: m.top - 7, 'text-anchor': 'middle' }, span.label));
      }
    });
    root.append(parted);
  } else if (wash) {
    root.append(svg('path', { d: `${path}L${x(x1)},${y(y0)}L${x(x0)},${y(y0)}Z`, fill: colour, 'fill-opacity': 0.1 }));
  }
  root.append(ref, svg('path', { d: path, fill: 'none', stroke: colour, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

  // Crosshair: the pointer picks an x, never the 2 px line itself.
  const hair = svg('line', { y1: m.top, y2: m.top + plotH, stroke: '#666666', 'stroke-width': 1, visibility: 'hidden' });
  const dot = svg('circle', { r: 4, fill: colour, stroke: '#ffffff', 'stroke-width': 2, visibility: 'hidden' });
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.hidden = true;
  const headline = document.createElement('strong'), detail = document.createElement('span');
  tip.append(headline, detail);
  let current = -1;
  const show = (i) => {
    current = Math.max(0, Math.min(points.length - 1, i));
    const p = points[current];
    hair.setAttribute('x1', x(p.x)); hair.setAttribute('x2', x(p.x));
    dot.setAttribute('cx', x(p.x)); dot.setAttribute('cy', y(p.y));
    hair.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    [headline.textContent, detail.textContent] = read(p, current);
    tip.hidden = false;
    // Beside the crosshair, on the side with more room, and never past the chart's edges.
    const wide = root.getBoundingClientRect().width, scale = wide / W;
    const at = x(p.x) * scale, own = tip.offsetWidth;
    const left = at > wide / 2 ? at - 10 - own : at + 10;
    tip.style.top = `${m.top * scale}px`;
    tip.style.left = `${Math.max(0, Math.min(left, wide - own))}px`;
    onPoint?.(p);
  };
  const hide = () => {
    current = -1; tip.hidden = true;
    hair.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden');
    onPoint?.(null);
  };
  const nearest = (v) => {
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i].x - v) < Math.abs(points[best].x - v)) best = i;
    return best;
  };
  root.addEventListener('pointermove', (event) => {
    const rect = root.getBoundingClientRect();
    show(nearest(x0 + ((event.clientX - rect.left) / rect.width * W - m.left) / plotW * (x1 - x0)));
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('blur', hide);
  root.addEventListener('focus', () => show(0));
  root.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') show(current + 1);
    else if (event.key === 'ArrowLeft') show(current - 1);
    else return;
    event.preventDefault();
  });
  root.append(hair, dot);
  box.append(root, tip);
}
