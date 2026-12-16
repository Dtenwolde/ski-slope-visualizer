// Weather and snow from services that a browser may read directly:
//   Open-Meteo    forecast per ski area, at the height of its top and of its base
//   SLF           today's avalanche bulletin for Switzerland
// The answers become DuckDB tables (area_weather, avalanche, area_danger), so the rest of
// the page, and the SQL console, join them like any other table.
import { sql, tableFromRows } from './db.js';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const BULLETIN = 'https://aws.slf.ch/api/bulletin/caaml/en/geojson';
const ZURICH = 'timezone=Europe%2FZurich';

const WMO = [
  [0, 'Clear'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'],
  [57, 'Drizzle'], [65, 'Rain'], [67, 'Freezing rain'], [75, 'Snow'], [77, 'Snow grains'],
  [82, 'Rain showers'], [86, 'Snow showers'], [99, 'Thunderstorm'],
];
/** A WMO weather code in a word or two. */
export const sky = (code) => code == null ? '–' : (WMO.find(([upTo]) => code <= upTo) ?? WMO.at(-1))[1];

async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response.json();
}

/** Asks once per `minutes` and keeps the answer in the browser: the service is free, so go easy on it. */
async function cached(store, key, url, minutes) {
  try {
    const kept = JSON.parse(store.getItem(key) ?? 'null');
    if (kept && kept.url === url && Date.now() - kept.at < minutes * 60_000) return kept.data;
  } catch { /* unreadable: ask again */ }
  const data = await getJSON(url);
  try {
    store.setItem(key, JSON.stringify({ url, at: Date.now(), data }));
  } catch { /* storage full or switched off */ }
  return data;
}

const sum = (list) => list.reduce((a, b) => a + (b ?? 0), 0);

/** The country at a glance: one request for every ski area with 10 km of runs or more. */
export async function loadOverview() {
  const areas = await sql(`
    SELECT id, round(lat, 4) AS lat, round(lon, 4) AS lon, round(top_m)::INTEGER AS top
    FROM ski_areas
    WHERE downhill_km >= 10 AND name IS NOT NULL AND top_m IS NOT NULL
    ORDER BY downhill_km DESC`);
  const list = (key) => areas.map((a) => a[key]).join(',');
  const url = `${OPEN_METEO}?latitude=${list('lat')}&longitude=${list('lon')}&elevation=${list('top')}`
    + '&current=temperature_2m,weather_code,wind_gusts_10m,freezing_level_height'
    + `&daily=snowfall_sum&past_days=3&forecast_days=3&${ZURICH}`;
  const answer = [].concat(await cached(localStorage, 'ski-forecast-overview', url, 60));
  const rows = areas.map((area, i) => {
    const { current, daily } = answer[i];
    return {
      ski_area_id: area.id,
      temperature_c: current.temperature_2m,
      gusts_kmh: current.wind_gusts_10m,
      weather_code: current.weather_code,
      freezing_level_m: current.freezing_level_height,
      snow_past_cm: sum(daily.snowfall_sum.slice(0, 3)),
      snow_next_cm: sum(daily.snowfall_sum.slice(3)),
      observed_at: current.time,
    };
  });
  await tableFromRows('area_weather', rows, `
    ski_area_id, temperature_c::DOUBLE AS temperature_c, gusts_kmh::DOUBLE AS gusts_kmh,
    weather_code::INTEGER AS weather_code, freezing_level_m::DOUBLE AS freezing_level_m,
    round(snow_past_cm::DOUBLE, 1) AS snow_past_cm, round(snow_next_cm::DOUBLE, 1) AS snow_next_cm,
    observed_at::VARCHAR AS observed_at`);
  await markFrost();
  return { areas: rows.length, at: rows[0]?.observed_at };
}

/**
 * Where each run lies against the 0 °C line. A column of `runs`, so the filter can use it.
 * Said again when more runs have been read; before there is a forecast it changes nothing.
 */
export async function markFrost() {
  await sql(`
    UPDATE runs SET frost = CASE
        WHEN runs.bottom_m >= w.freezing_level_m THEN 'above'
        WHEN runs.top_m < w.freezing_level_m THEN 'below'
        ELSE 'crossing' END
    FROM area_weather w
    WHERE w.ski_area_id = runs.ski_area_id AND w.freezing_level_m IS NOT NULL
      AND runs.top_m IS NOT NULL AND runs.bottom_m IS NOT NULL`);
}

/** One ski area in detail: the next five days at its top and at its base. */
export async function loadForecast(area) {
  const top = Math.round(area.top_m), base = Math.round(area.bottom_m ?? area.top_m);
  const lat = Number(area.lat).toFixed(4), lon = Number(area.lon).toFixed(4);
  const url = `${OPEN_METEO}?latitude=${lat},${lat}&longitude=${lon},${lon}&elevation=${top},${base}`
    + '&current=temperature_2m,weather_code,wind_gusts_10m,freezing_level_height'
    + '&hourly=freezing_level_height,temperature_2m'
    + '&daily=weather_code,snowfall_sum,temperature_2m_max,temperature_2m_min,wind_gusts_10m_max'
    + `&forecast_days=5&${ZURICH}`;
  const [high, low] = await cached(sessionStorage, `ski-forecast-${area.id}`, url, 30);
  const now = high.current.time.slice(0, 13);            // "2026-12-15T14"
  const hours = high.hourly.time
    .map((time, i) => ({
      time, x: i,
      level: high.hourly.freezing_level_height[i],
      top: high.hourly.temperature_2m[i],
      base: low.hourly.temperature_2m[i],
    }))
    .filter((hour) => hour.time.slice(0, 13) >= now && hour.level != null);
  const days = high.daily.time.map((date, i) => ({
    date,
    code: high.daily.weather_code[i],
    snow: high.daily.snowfall_sum[i],
    topMin: high.daily.temperature_2m_min[i], topMax: high.daily.temperature_2m_max[i],
    baseMin: low.daily.temperature_2m_min[i], baseMax: low.daily.temperature_2m_max[i],
    gusts: high.daily.wind_gusts_10m_max[i],
  }));
  return {
    top, base, hours, days,
    now: {
      time: high.current.time,
      code: high.current.weather_code,
      top: high.current.temperature_2m,
      base: low.current.temperature_2m,
      gusts: high.current.wind_gusts_10m,
      level: high.current.freezing_level_height,
    },
  };
}

const LEVELS = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };

/** Today's avalanche bulletin: one polygon per region, and the level at each ski area. */
export async function loadBulletin() {
  const bulletin = await getJSON(BULLETIN);
  const height = (text) => /^\d+$/.test(text ?? '') ? Number(text) : null;
  const features = bulletin.features.map((f) => {
    const p = f.properties;
    const rating = (p.dangerRatings ?? [])
      .map((r) => ({ level: LEVELS[r.mainValue] ?? 0, name: r.mainValue.replace('_', ' ') }))
      .sort((a, b) => b.level - a.level)[0];
    // A region's level is given for part of it, the "core zone": the avalanche problems
    // rated at that level say above or below which height. Where one of them names no
    // height, the level holds at every height.
    const zones = (p.avalancheProblems ?? []).filter((x) => rating && LEVELS[x.dangerRatingValue] === rating.level)
      .map((x) => ({ above: height(x.elevation?.lowerBound), below: height(x.elevation?.upperBound), text: x.customData?.CH?.coreZoneText }));
    const bound = (side, pick) => zones.length && zones.every((z) => z[side] != null) ? pick(...zones.map((z) => z[side])) : null;
    return {
      type: 'Feature',
      geometry: f.geometry,
      properties: {
        region_id: (p.regions ?? []).map((r) => r.regionID).join(', '),
        region: (p.regions ?? []).map((r) => r.name).join(', '),
        level: rating?.level ?? 0,
        danger: rating?.name ?? 'no rating',
        valid_from: p.validTime?.startTime ?? null,
        valid_until: p.validTime?.endTime ?? null,
        problems: (p.avalancheProblems ?? []).map((x) => x.customData?.CH?.coreZoneText ?? x.problemType).join(' '),
        core: [...new Set(zones.map((z) => z.text).filter(Boolean))].join(' '),
        core_above_m: bound('above', Math.min),
        core_below_m: bound('below', Math.max),
      },
    };
  });
  // Without a connection the answer may be one kept from an earlier day. A bulletin that
  // has run out is no bulletin: better none than yesterday's danger level given as today's.
  const last = features.map((f) => f.properties.valid_until).filter(Boolean).sort().at(-1);
  if (last && Date.parse(last) < Date.now() - 2 * 3_600_000) {
    const ran = new Date(last).toLocaleString('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    throw new Error(`the last one this device has ran out on ${ran}`);
  }
  await tableFromRows('avalanche',
    features.map((f) => ({ ...f.properties, shape: JSON.stringify(f.geometry) })), `
    region_id::VARCHAR AS region_id, region::VARCHAR AS region, level::INTEGER AS level, danger::VARCHAR AS danger,
    valid_from::VARCHAR AS valid_from, valid_until::VARCHAR AS valid_until, problems::VARCHAR AS problems,
    core::VARCHAR AS core, core_above_m::INTEGER AS core_above_m, core_below_m::INTEGER AS core_below_m,
    ST_GeomFromGeoJSON(shape) AS geometry`);
  // Which region is each ski area in? A point-in-polygon join.
  await sql(`
    CREATE OR REPLACE TABLE area_danger AS
    SELECT a.id AS ski_area_id, max(b.level) AS level, arg_max(b.danger, b.level) AS danger,
           arg_max(b.region, b.level) AS region, arg_max(b.valid_until, b.level) AS valid_until
    FROM ski_areas a JOIN avalanche b ON ST_Contains(b.geometry, ST_Point(a.lon, a.lat))
    GROUP BY a.id`);
  await markDanger();
  const until = features.map((f) => f.properties.valid_until).filter(Boolean).sort().at(-1);
  return { collection: { type: 'FeatureCollection', features }, until, regions: features.length };
}

// Does run `r` reach the heights that region `a`'s level is given for?
const REACHES = `(a.core_above_m IS NULL OR r.top_m IS NULL OR r.top_m >= a.core_above_m)
             AND (a.core_below_m IS NULL OR r.bottom_m IS NULL OR r.bottom_m <= a.core_below_m)`;

/**
 * The danger level that holds for each downhill run: the highest among the regions it
 * crosses whose level is given for heights the run reaches. A column of `runs`, like frost.
 * Said again when more runs have been read; before there is a bulletin it changes nothing.
 */
export async function markDanger() {
  await sql('UPDATE runs SET avalanche_level = NULL WHERE avalanche_level IS NOT NULL');
  await sql(`
    UPDATE runs SET avalanche_level = d.level
    FROM (SELECT r.id, max(a.level) AS level
          FROM runs r JOIN avalanche a ON ST_Intersects(a.geometry, r.geometry)
          WHERE r.downhill AND a.level > 0 AND ${REACHES}
          GROUP BY r.id) d
    WHERE d.id = runs.id`);
}

/** What the bulletin says for where one run lies: the region whose level holds for it, else the one with the highest. */
export async function dangerOn(runId) {
  const [found] = await sql(`
    SELECT a.level, a.region, a.valid_until, a.core, ${REACHES} AS reaches
    FROM runs r JOIN avalanche a ON ST_Intersects(a.geometry, r.geometry)
    WHERE r.id = ? AND a.level > 0
    ORDER BY reaches DESC, a.level DESC
    LIMIT 1`, [runId]);
  return found ?? null;
}

/** The tables exist from the start, empty, so that queries never meet a missing table. */
export async function createEmptyTables() {
  await sql(`
    CREATE TABLE area_weather (ski_area_id VARCHAR, temperature_c DOUBLE, gusts_kmh DOUBLE, weather_code INTEGER,
                               freezing_level_m DOUBLE, snow_past_cm DOUBLE, snow_next_cm DOUBLE, observed_at VARCHAR);
    CREATE TABLE avalanche (region_id VARCHAR, region VARCHAR, level INTEGER, danger VARCHAR, valid_from VARCHAR,
                            valid_until VARCHAR, problems VARCHAR, core VARCHAR, core_above_m INTEGER, core_below_m INTEGER,
                            geometry GEOMETRY);
    CREATE TABLE area_danger (ski_area_id VARCHAR, level INTEGER, danger VARCHAR, region VARCHAR, valid_until VARCHAR);`);
}
