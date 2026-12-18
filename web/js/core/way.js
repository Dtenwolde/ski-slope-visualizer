// A way across the map: stretches one after the other, each with its line and, where
// they are known, the heights along it. Its heights as one chart, and the whole as a GPX file.
//   part   { found, hops, heights }: the way from one stop to the next
//   hops   [{ shape: a GeoJSON LineString as text, length_m, … }] in the order they are travelled
//   heights  for each hop its list of [metres along the hop, height]
import { fmt, metres, locator, shapeOf } from './util.js';
import { hover, mark, ACCENT } from './map.js';
import { lineChart } from './chart.js';
import { trackPoints, gpxText } from './gpx.js';
import { isRound, partTitles } from './round.js';

/**
 * The heights along the parts as one chart in `box`. A point on it is a place on the map.
 * what   (hop) => what to call the stretch under the crosshair
 * noun   what the whole is: "route", "stage"
 * label  (part) => what to write over a part, to tell the parts apart along the chart; without it they are not
 */
export function wayProfile(box, parts, { what, noun = 'route', height = 150, label }) {
  const points = [], spans = [];
  let before = 0;
  for (const part of parts.filter((p) => p.found && p.heights)) {
    const from = before;
    part.hops.forEach((hop, n) => {
      for (const [m, z] of part.heights[n]) {
        if (z == null) continue;
        const last = points.at(-1);
        if (last && last.x === before + m) continue;         // hops share their ends
        points.push({ x: before + m, y: z, hop, share: m / (hop.length_m || 1) });
      }
      before += hop.length_m;
    });
    if (label) spans.push({ x0: from, x1: before, label: label(part) });
  }
  box.hidden = points.length < 2;
  if (box.hidden) { box.replaceChildren(); return; }
  const total = points.at(-1).x;
  const spots = new Map();                                   // hop -> where a share of it lies on the map
  const where = ({ hop, share }) => {
    if (!spots.has(hop)) {
      const line = hop.shape ? shapeOf(hop.shape) : null;
      spots.set(hop, line?.type === 'LineString' ? locator(line.coordinates) : null);
    }
    return spots.get(hop)?.(share);
  };
  lineChart(box, {
    points, colour: ACCENT, wash: true, height, spans: spans.length > 1 ? spans : [],
    onPoint: (point) => { const at = point && where(point); hover(at && [mark('dot', at)]); },
    xTicks: [{ x: 0, label: '0', anchor: 'start' }, { x: total, label: metres(total), anchor: 'end' }],
    read: (point) => [`${fmt(point.y)} m`, `${metres(point.x)} along the ${noun}: ${what(point.hop)}`],
    aria: `Elevation along the ${noun}, from ${fmt(points[0].y)} m to ${fmt(points.at(-1).y)} m over ${metres(total)}, `
      + `between ${fmt(Math.min(...points.map((p) => p.y)))} m and ${fmt(Math.max(...points.map((p) => p.y)))} m.`,
  });
}

/**
 * The way as GPX: a waypoint per stop and a track per part that was found. Every point
 * has its height, where the heights are known.
 * stops   [{ label, lon, lat }], one more than there are parts
 */
export function wayGpx({ creator, stops, parts }) {
  // a stop is as high as the part that leaves it starts, or as the part that reaches it ends
  const stopHeight = (i) => parts[i]?.heights?.[0]?.[0]?.[1] ?? parts[i - 1]?.heights?.at(-1)?.at(-1)?.[1] ?? null;
  return gpxText({
    creator,
    name: isRound(stops) ? `Round trip from ${stops[0].label}` : `${stops[0].label} to ${stops.at(-1).label}`,
    stops: stops.map((stop, i) => ({ ...stop, height: stopHeight(i) })),
    tracks: parts.map((part, i) => part.found
      ? { name: partTitles(stops)[i], points: trackPoints(part.hops, part.heights) }
      : null).filter(Boolean),
  });
}
