// Open-Meteo, a forecast service that a browser may ask directly.
export const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
export const ZURICH = 'timezone=Europe%2FZurich';

const WMO = [
  [0, 'Clear'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'],
  [57, 'Drizzle'], [65, 'Rain'], [67, 'Freezing rain'], [75, 'Snow'], [77, 'Snow grains'],
  [82, 'Rain showers'], [86, 'Snow showers'], [99, 'Thunderstorm'],
];
/** A WMO weather code in a word or two. */
export const sky = (code) => code == null ? '–' : (WMO.find(([upTo]) => code <= upTo) ?? WMO.at(-1))[1];

export async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response.json();
}

/**
 * Asks once per `minutes` and keeps the answer in the browser: the service is free, so go
 * easy on it. `store` is localStorage or sessionStorage. Every site at this origin shares
 * them, so `key` begins with "ski-".
 */
export async function cached(store, key, url, minutes) {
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
