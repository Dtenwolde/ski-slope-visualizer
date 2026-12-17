// The service worker: lets the page open without a connection, or with a poor one, from
// what the browser has kept on an earlier visit. Nothing is fetched ahead of need; what
// the page has asked for once is kept.
//
//   this site's own files      the newest the network gives within three seconds, else the copy kept
//   data/…/*.parquet           not handled here: js/core/files.js keeps them by the hash of their content
//   the map library, DuckDB    kept for good: their addresses carry their version
//   map style and tile lists   the newest, else the copy kept
//   map tiles, fonts, symbols  kept as they are looked at, the oldest dropped beyond MAX_TILES
//   forecast and bulletin      the newest, else the last answer kept; the page says how old it is
//
// The names begin with "ski-" because every site at this origin shares one store. Change
// the number in a name to drop what an earlier version kept.
const SHELL = 'ski-shell-v2', LIBS = 'ski-libs-v1', MAP = 'ski-map-v1', TILES = 'ski-tiles-v1', WEATHER = 'ski-weather-v1';
const KEPT_BY_THE_PAGE = 'ski-data';            // js/core/files.js
const MAX_TILES = 1500;
const WAIT_MS = 3000;

const scope = new URL(self.registration.scope);
const isMap = (host) => host === 'tiles.mapterhorn.com' || /^vectortiles\d*\.geo\.admin\.ch$/.test(host);

/** How a request is answered: { cache, newest } or null to leave it to the browser. */
function rule(url) {
  if (url.origin === scope.origin) {
    if (!url.pathname.startsWith(scope.pathname) || /\/data\/([^/]+\/)*[^/]+\.parquet$/.test(url.pathname)) return null;
    return { cache: SHELL, newest: true };
  }
  if (['cdn.jsdelivr.net', 'extensions.duckdb.org', 'community-extensions.duckdb.org'].includes(url.hostname)) return { cache: LIBS };
  if (isMap(url.hostname)) return url.pathname.endsWith('.json') ? { cache: MAP, newest: true } : { cache: TILES, capped: true };
  if (['api.open-meteo.com', 'aws.slf.ch'].includes(url.hostname)) return { cache: WEATHER, newest: true, wait: 6000 };
  return null;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const mine = [SHELL, LIBS, MAP, TILES, WEATHER, KEPT_BY_THE_PAGE];
  for (const name of await caches.keys()) {
    if (name.startsWith('ski-') && !mine.includes(name)) await caches.delete(name);
  }
  await self.clients.claim();                    // answer for the page that is open now, not only the next one
})()));

// Once the network has been too slow or absent, the copies kept are used straight away for a while.
let poorUntil = 0;

/** The newest from the network; the copy kept if the network fails, errs or takes too long. */
async function newest(request, name, wait, event) {
  const cache = await caches.open(name);
  const held = await cache.match(request);
  const fresh = fetch(request).then((response) => {
    if (response.ok) event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    return response;
  });
  if (!held) return fresh;
  event.waitUntil(fresh.catch(() => {}));        // a late answer is still kept for next time
  if (Date.now() < poorUntil) return held;
  const late = new Promise((resolve) => setTimeout(resolve, wait, null));
  const response = await Promise.race([fresh.catch(() => null), late]);
  if (response?.ok) return response;
  poorUntil = Date.now() + 30_000;
  return held;
}

let puts = 0;
/** The copy kept, if there is one; else from the network, and kept. */
async function kept(request, name, capped, event) {
  const cache = await caches.open(name);
  const held = await cache.match(request);
  if (held) return held;
  const response = await fetch(request);
  // Only an answer that can be read is kept: one that cannot might be an error page.
  if (response.ok) {
    event.waitUntil(cache.put(request, response.clone()).then(() => capped && ++puts % 100 === 0 ? trim(cache) : null).catch(() => {}));
  }
  return response;
}
/** Tiles are kept in the order they came; the oldest go first. */
async function trim(cache) {
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const how = rule(new URL(request.url));
  if (!how) return;
  event.respondWith(how.newest ? newest(request, how.cache, how.wait ?? WAIT_MS, event) : kept(request, how.cache, how.capped, event));
});

// On a first visit the page has fetched its own files before this worker answered for it.
// It sends their addresses afterwards, and those that belong in a store are put there
// (out of the browser's ordinary cache, as a rule, not over the network again).
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'keep') return;
  event.waitUntil((async () => {
    let added = 0;
    for (const address of event.data.urls) {
      const how = rule(new URL(address));
      if (!how || how.cache === WEATHER) continue;
      const cache = await caches.open(how.cache);
      if (await cache.match(address)) continue;
      try {
        const response = await fetch(address);
        if (response.ok) { await cache.put(address, response); added++; }
      } catch { /* not this time */ }
    }
    event.source?.postMessage({ type: 'kept', added });
  })());
});
