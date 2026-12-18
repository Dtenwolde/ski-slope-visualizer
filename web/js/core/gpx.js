// A route as a GPX file, for a watch or a map app.
import { h, shapeOf } from './util.js';

const xml = (text) => String(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The height at `m` metres along a stretch, from its list of [metres, height]. Null where a height is not known. */
export function heightAt(points, m) {
  let i = 1;
  while (i < points.length - 1 && points[i][0] < m) i++;
  const [m0, z0] = points[i - 1], [m1, z1] = points[i];
  if (z0 == null || z1 == null) return null;
  return z0 + (z1 - z0) * Math.max(0, Math.min(1, (m - m0) / ((m1 - m0) || 1)));
}

/** How far along its line each corner of a line lies, from 0 to 1. */
export function shares(coordinates) {
  const squeeze = Math.cos(coordinates[0][1] * Math.PI / 180);
  const run = [0];
  for (let i = 1; i < coordinates.length; i++) {
    run.push(run[i - 1] + Math.hypot((coordinates[i][0] - coordinates[i - 1][0]) * squeeze, coordinates[i][1] - coordinates[i - 1][1]));
  }
  return run.map((d) => d / (run.at(-1) || 1));
}

/**
 * The corners of a way as [lon, lat, height], out of its stretches one after the other.
 * hops     [{ shape: a GeoJSON LineString as text, length_m }]
 * heights  for each hop its list of [metres along the hop, height], or nothing if no heights are known
 */
export function trackPoints(hops, heights) {
  const points = [];
  hops.forEach((hop, n) => {
    const line = hop.shape ? shapeOf(hop.shape) : null;
    if (line?.type !== 'LineString') return;
    const along = shares(line.coordinates);
    line.coordinates.forEach(([lon, lat], c) => {
      const last = points.at(-1);
      if (last && last[0] === lon && last[1] === lat) return;                           // hops share their ends
      points.push([lon, lat, heights ? heightAt(heights[n], along[c] * hop.length_m) : null]);
    });
  });
  return points;
}

/**
 * GPX 1.1: a waypoint per stop and a track per part of the way. Every point carries its
 * height, where one is known.
 * creator  who made the file;  name  what the whole is called
 * stops    [{ label, lon, lat, height }];  tracks  [{ name, points: [[lon, lat, height]] }]
 */
export function gpxText({ creator, name, stops, tracks }) {
  const ele = (z) => z == null ? '' : `<ele>${z.toFixed(0)}</ele>`;
  const at = ([lon, lat]) => `lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"`;
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${xml(creator)}" xmlns="http://www.topografix.com/GPX/1/1">`,
    `  <metadata><name>${xml(name)}</name></metadata>`,
    ...stops.map((stop) => `  <wpt ${at([stop.lon, stop.lat])}>${ele(stop.height)}<name>${xml(stop.label)}</name></wpt>`),
    ...tracks.map((track) => [`  <trk><name>${xml(track.name)}</name><trkseg>`,
      ...track.points.map((point) => `    <trkpt ${at(point)}>${ele(point[2])}</trkpt>`), '  </trkseg></trk>'].join('\n')),
    '</gpx>', ''].join('\n');
}

/** Hands a text to the browser as a file to save. */
export function download(text, filename, type = 'application/gpx+xml') {
  const link = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
