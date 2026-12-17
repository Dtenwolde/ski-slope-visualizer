// The weather along a ride: Open-Meteo's forecast for the next five days where it starts
// and at its highest point, which on a pass is another season.
import { OPEN_METEO, ZURICH, cached } from '../../core/forecast.js';

/**
 * key     names what the forecast is for: one request per key and half hour
 * start, top   { lon, lat, height } of the two places
 * Returns [{ date, code, wet, start: [min, max], top: [min, max], gusts }]: `code` is the
 * sky at the start, `wet` the millimetres at the wetter place, `gusts` the stronger of the two.
 */
export async function loadOutlook(key, start, top) {
  const places = [start, top];
  const list = (value) => places.map(value).join(',');
  const url = `${OPEN_METEO}?latitude=${list((p) => p.lat.toFixed(4))}&longitude=${list((p) => p.lon.toFixed(4))}`
    + `&elevation=${list((p) => Math.round(p.height))}`
    + '&daily=weather_code,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_gusts_10m_max'
    + `&forecast_days=5&${ZURICH}`;
  const [low, high] = [].concat(await cached(sessionStorage, `ski-outlook-${key}`, url, 30));
  const most = (a, b) => a == null ? b : b == null ? a : Math.max(a, b);
  return low.daily.time.map((date, i) => ({
    date,
    code: low.daily.weather_code[i],
    wet: most(low.daily.precipitation_sum[i], high.daily.precipitation_sum[i]),
    start: [low.daily.temperature_2m_min[i], low.daily.temperature_2m_max[i]],
    top: [high.daily.temperature_2m_min[i], high.daily.temperature_2m_max[i]],
    gusts: most(low.daily.wind_gusts_10m_max[i], high.daily.wind_gusts_10m_max[i]),
  }));
}
