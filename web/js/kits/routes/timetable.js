// What is asked about a way by public transport, and how the answer reads: SBB's
// timetable page, filled in, and the next connections as transport.opendata.ch gives
// them. Words and numbers only; transit.js asks and shows.
//
// A stop is { number, name }: its number in the register of stops, which the timetable
// service knows it by, and its name there, which SBB's page knows it by. That page takes
// a number for a postcode.
const SBB = 'https://www.sbb.ch/en/buying/pages/fahrplan/fahrplan.xhtml';
const CONNECTIONS = 'https://transport.opendata.ch/v1/connections';

/** How far from the end it serves a stop has to lie, as the crow flies, for the way to it to be worth a word. */
export const ASIDE_M = 300;
/**
 * Whether one of the stops that are named ({ away_m }, or null where there is none) lies
 * some way from its end: then the way there may be a good deal longer than the distance
 * given, and that is said. Of a stop across the street it is not.
 */
export const aside = (stops) => stops.some((stop) => stop?.away_m > ASIDE_M);

const query = (fields) => Object.entries(fields).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');

/**
 * SBB's timetable from one stop to another, searched at once. With one of the two left
 * out (null), its form with the other filled in: for whoever sets out from home.
 */
export const timetable = (from, to) => `${SBB}?${query({
  ...(from ? { von: from.name } : {}), ...(to ? { nach: to.name } : {}), ...(from && to ? { suche: 'true' } : {}) })}`;

/** The address that the next `limit` connections from one stop to another are asked at: no more of each than is shown. */
export function connectionsUrl(from, to, limit) {
  const fields = ['from/departure', 'from/station/name', 'to/arrival', 'to/station/name', 'duration', 'transfers'];
  return `${CONNECTIONS}?from=${from.number}&to=${to.number}&limit=${limit}&${fields.map((field) => `fields[]=connections/${field}`).join('&')}`;
}

/** "00d01:12:00" in seconds. */
const lasting = (text) => {
  const [, days, hours, minutes, seconds] = /^(\d+)d(\d+):(\d+):(\d+)$/.exec(text ?? '') ?? [];
  return days == null ? null : ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
};
/** The instant of a time as the service writes it, "2026-07-04T16:47:00+0200". */
const instant = (time) => Date.parse(String(time).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
const ZURICH_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });      // 2026-07-04

/**
 * The connections of an answer that have not left at `now`, at most `most` of them:
 * [{ leaves, arrives, day, seconds, changes, from, to }]. The times are as a Swiss clock
 * shows them; `day` is the weekday where that is not today; `from` and `to` name the
 * stops it runs between where those are not the two asked for: the station a few steps
 * from the bus stop.
 */
export function upcoming(answer, from, to, { now = Date.now(), most = 3 } = {}) {
  const today = ZURICH_DAY.format(new Date(now));
  return (answer?.connections ?? [])
    .filter((c) => c.from?.departure && c.to?.arrival && instant(c.from.departure) > now)
    .slice(0, most)
    .map((c) => {
      const date = c.from.departure.slice(0, 10);
      return {
        leaves: c.from.departure.slice(11, 16), arrives: c.to.arrival.slice(11, 16),
        day: date === today ? null : new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
        seconds: lasting(c.duration), changes: c.transfers ?? 0,
        from: c.from.station?.name && c.from.station.name !== from.name ? c.from.station.name : null,
        to: c.to.station?.name && c.to.station.name !== to.name ? c.to.station.name : null,
      };
    });
}
