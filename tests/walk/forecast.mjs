// A forecast that stands in for Open-Meteo's in the walk-throughs:
//
//   FORECAST=made npm run smoke
//
// The service is free and allows a machine 10,000 calls a day; it counts every place of a
// request, and the ski mode asks for a hundred-odd areas when it starts. A day of work on
// the page, with the walk-throughs run a few dozen times, uses that up, and then every
// check of the forecast fails with "api.open-meteo.com answered 429" until the next day.
//
// With FORECAST=made the service is not asked at all: its address is answered here, in
// the shape it answers in, with a made-up forecast for the places, heights, values and
// days of each request. The numbers are plain and the same on every run, so what is
// checked is what the page does with a forecast, not the weather. Without it the
// walk-throughs ask the service as a visitor would: that is the run that says whether the
// service still answers as the page expects.
const made = process.env.FORECAST === 'made';

const pad = (n) => String(n).padStart(2, '0');
/** A date in Zurich, as the service writes it for that timezone: "2026-12-18T14:00". */
function zurich(date) {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:00`;
}
/** The day `by` days after a day, "2026-12-18". */
function dayAfter(day, by) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}

// What each value is at a place: `place` its number in the request, `height` in metres,
// `day` counted from today, `hour` of the day. It is colder higher up and at night, the
// 0 °C line lies among the runs, and it snows somewhere on every day.
const mean = ({ height, day }) => 11 - 6.5 * height / 1000 - day;
const VALUES = {
  temperature_2m: (at) => mean(at) + 3 * Math.sin((at.hour - 9) / 24 * 2 * Math.PI),
  temperature_2m_max: (at) => mean(at) + 3,
  temperature_2m_min: (at) => mean(at) - 3,
  freezing_level_height: ({ day, hour }) => 1900 - 150 * day + 250 * Math.sin((hour - 9) / 24 * 2 * Math.PI),
  weather_code: ({ place, day }) => [1, 3, 73, 2, 0, 61][(place + day + 6) % 6],
  wind_gusts_10m: ({ height }) => 15 + height / 100,
  wind_gusts_10m_max: ({ height, day }) => 22 + height / 100 + 4 * ((day + 6) % 3),
  snowfall_sum: ({ place, day }) => ((place * 7 + (day + 6) * 3) % 11) * 1.4,
  precipitation_sum: ({ place, day }) => ((place * 5 + (day + 6) * 2) % 7) * 0.8,
};
const valueOf = (name, at) => Math.round((VALUES[name]?.(at) ?? 0) * 10) / 10;

/** What the service would answer to a request: one forecast for each place asked for, or the forecast itself if there is one place. */
export function answerTo(address, now = new Date()) {
  const asked = new URL(address).searchParams;
  const list = (key) => (asked.get(key) ?? '').split(',').filter(Boolean);
  const heights = list('elevation').map(Number), lons = list('longitude').map(Number);
  const current = zurich(now), today = current.slice(0, 10), hourNow = Number(current.slice(11, 13));
  const past = Number(asked.get('past_days') ?? 0), ahead = Number(asked.get('forecast_days') ?? 7);
  const days = Array.from({ length: past + ahead }, (_, i) => i - past);
  const places = list('latitude').map(Number).map((latitude, place) => {
    const height = heights[place] ?? 1500;
    const answer = { latitude, longitude: lons[place], elevation: height, timezone: 'Europe/Zurich' };
    if (asked.has('current')) {
      answer.current = { time: current, interval: 900 };
      for (const name of list('current')) answer.current[name] = valueOf(name, { place, height, day: 0, hour: hourNow });
    }
    if (asked.has('hourly')) {
      const hours = days.flatMap((day) => Array.from({ length: 24 }, (_, hour) => ({ day, hour })));
      answer.hourly = { time: hours.map(({ day, hour }) => `${dayAfter(today, day)}T${pad(hour)}:00`) };
      for (const name of list('hourly')) answer.hourly[name] = hours.map(({ day, hour }) => valueOf(name, { place, height, day, hour }));
    }
    if (asked.has('daily')) {
      answer.daily = { time: days.map((day) => dayAfter(today, day)) };
      for (const name of list('daily')) answer.daily[name] = days.map((day) => valueOf(name, { place, height, day, hour: 12 }));
    }
    return answer;
  });
  return places.length === 1 ? places[0] : places;
}

const SERVICE = /api\.open-meteo\.com/;
const answer = (route) => route.fulfill({ json: answerTo(route.request().url()), headers: { 'access-control-allow-origin': '*' } });

/**
 * Has every page of a browser context get the made forecast, the service worker's
 * requests too, if FORECAST=made; else does nothing. Call it for a context before its
 * pages are opened. A page or a context that is kept from the service by a route of its
 * own stays kept from it: the route set last answers first.
 */
export async function standIn(context) {
  if (made) await context.route(SERVICE, answer);
}
/** Gives a context the made forecast whatever FORECAST says: where a check is of how a forecast is laid out, not of what it says. */
export const madeFor = (context) => context.route(SERVICE, answer);
/** Takes the made forecast away again: for a context that goes without a connection, where the service would not answer either. */
export async function standDown(context) {
  if (made) await context.unroute(SERVICE, answer);
}
