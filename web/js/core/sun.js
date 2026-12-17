// Where the sun stands at a time of day in Switzerland, and how it strikes a slope.
// Nothing here knows the terrain: a slope is judged by its own tilt and bearing only.

const RAD = Math.PI / 180;

/**
 * The sun seen from a place at an instant: azimuth in degrees from north, clockwise, and
 * elevation in degrees above the horizon. The low-precision formulae of the Astronomical
 * Almanac, good to a few hundredths of a degree; no refraction.
 */
export function sunPosition(instant, lat, lon) {
  const d = (instant - Date.UTC(2000, 0, 1, 12)) / 86_400_000;            // days since J2000.0
  const anomaly = (357.528 + 0.9856003 * d) * RAD;
  const longitude = (280.460 + 0.9856474 * d + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.0000004 * d) * RAD;                             // of the Earth's axis
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const hour = (280.46061837 + 360.98564736629 * d + lon) * RAD - ascension;   // hour angle: local sidereal time less right ascension
  const phi = lat * RAD;
  const elevation = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(phi) - Math.sin(phi) * Math.cos(hour));
  return { azimuth: (azimuth / RAD + 360) % 360, elevation: elevation / RAD };
}

const zurich = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** An instant on the Swiss clock: { date: '2026-12-16', minutes: 630 } is 10:30 that day. */
export function swissClock(instant = Date.now()) {
  const part = Object.fromEntries(zurich.formatToParts(instant).map((p) => [p.type, p.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, minutes: Number(part.hour) * 60 + Number(part.minute) };
}

/** The other way round. Swiss time is one or two hours ahead of UTC; which, is read off that day's noon. */
export function swissInstant(date, minutes) {
  const ahead = swissClock(Date.parse(`${date}T12:00:00Z`)).minutes - 720;
  return Date.parse(`${date}T00:00:00Z`) + (minutes - ahead) * 60_000;
}

/** The first and the last quarter of an hour of a day with the sun above the horizon, in minutes of the Swiss day. */
export function daylight(date, lat, lon) {
  let rise = null, set = null;
  for (let minutes = 0; minutes < 1440; minutes += 15) {
    if (sunPosition(swissInstant(date, minutes), lat, lon).elevation > 0) { rise ??= minutes; set = minutes; }
  }
  return rise == null ? null : { rise, set };
}

export const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// How squarely the sun strikes a slope: the cosine of the angle between the sun and the
// slope's normal. 1 is straight on, 0 is along the surface, below 0 the slope faces away.
// The same sum three times over: in JavaScript, as SQL for DuckDB, and as an expression
// for MapLibre. A stretch whose bearing is unknown counts as level.
export const SUN_STEPS = [1e-6, 0.25, 0.5];        // where the four classes begin: shade, grazing sun, sun, full sun
export const sunClass = (share) => SUN_STEPS.filter((step) => share >= step).length;

export function sunShare(sun, slopePct, aspectDeg) {
  if (sun.elevation <= 0) return -1;
  const tilt = Math.atan(slopePct / 100);
  const towards = aspectDeg == null ? 0 : Math.cos((sun.azimuth - aspectDeg) * RAD);
  return Math.sin(sun.elevation * RAD) * Math.cos(tilt) + Math.cos(sun.elevation * RAD) * Math.sin(tilt) * towards;
}

/** Over a table with slope_pct and aspect_deg, such as run_segments. */
export function sunShareSql(sun) {
  if (sun.elevation <= 0) return '-1';
  const up = Math.sin(sun.elevation * RAD), along = Math.cos(sun.elevation * RAD);
  return `(${up} * cos(atan(slope_pct / 100)) + ${along} * sin(atan(slope_pct / 100)) * coalesce(cos(radians(${sun.azimuth} - aspect_deg)), 0))`;
}

/** Over features with those two properties. */
export function sunShareExpression(sun) {
  if (sun.elevation <= 0) return -1;
  const tilt = ['atan', ['/', ['get', 'slope_pct'], 100]];
  const towards = ['case', ['has', 'aspect_deg'], ['cos', ['*', ['-', sun.azimuth, ['to-number', ['get', 'aspect_deg'], sun.azimuth + 90]], RAD]], 0];
  return ['+', ['*', Math.sin(sun.elevation * RAD), ['cos', tilt]],
               ['*', Math.cos(sun.elevation * RAD), ['sin', tilt], towards]];
}
