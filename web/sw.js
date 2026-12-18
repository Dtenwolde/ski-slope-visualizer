// The service worker: lets the page open without a connection, or with a poor one, from
// what the browser has kept on an earlier visit. What the page has asked for once is
// kept. Nothing is fetched that the page will not ask for; the parts of the engine are
// fetched a moment ahead of it, side by side, when the page says so ('ahead', below).
//
//   this site's own files      the page: the newest the network gives within three seconds, else the copy kept.
//                              Every other file likewise, unless the copy kept is of the very deploy
//                              that the page came from: then that copy, and the network is not asked
//   data/…/*.parquet           not handled here: js/core/files.js keeps them by the hash of their content
//   the map library, DuckDB    kept for good: their addresses carry their version
//   map style and tile lists   the newest, else the copy kept
//   map tiles, fonts, symbols  kept as they are looked at, the oldest dropped beyond MAX_TILES
//   photos, the national map   likewise, in a store of their own: looking at them does not push the map out
//   an area that was kept      its tiles, fonts and symbols, in a store that is never trimmed, until the
//                              visitor drops the area (js/core/keep.js)
//   forecast and bulletin      the newest, else the last answer kept; the page says how old it is
//
// The names begin with "ski-" because every site at this origin shares one store. Change
// the number in a name to drop what an earlier version kept.
const SHELL = 'ski-shell-v2', LIBS = 'ski-libs-v1', MAP = 'ski-map-v1', TILES = 'ski-tiles-v1', PICTURES = 'ski-pictures-v1', WEATHER = 'ski-weather-v1';
const KEPT_BY_THE_PAGE = 'ski-data';            // js/core/files.js
// The areas a visitor has kept for use without a connection (js/core/keep.js): the map of
// a valley down to its finest level, fetched on purpose. What is looked at afterwards
// goes into TILES and PICTURES and is trimmed there; nothing is ever trimmed here. The
// page puts the list of the areas into this store too, and takes out what a dropped area held.
const AREAS = 'ski-areas-v1';
const MAX_TILES = 1500, MAX_PICTURES = 1500;
const WAIT_MS = 3000;

const scope = new URL(self.registration.scope);
const isMap = (host) => host === 'tiles.mapterhorn.com' || /^vectortiles\d*\.geo\.admin\.ch$/.test(host);
const isPicture = (host) => /^wmts\d*\.geo\.admin\.ch$/.test(host);   // js/core/base.js

/** How a request is answered: { cache, newest } or null to leave it to the browser. */
function rule(url) {
  if (url.origin === scope.origin) {
    if (!url.pathname.startsWith(scope.pathname) || /\/data\/([^/]+\/)*[^/]+\.parquet$/.test(url.pathname)) return null;
    return { cache: SHELL, newest: true };
  }
  if (['cdn.jsdelivr.net', 'extensions.duckdb.org', 'community-extensions.duckdb.org'].includes(url.hostname)) return { cache: LIBS };
  if (isMap(url.hostname)) return url.pathname.endsWith('.json') ? { cache: MAP, newest: true } : { cache: TILES, most: MAX_TILES };
  if (isPicture(url.hostname)) return { cache: PICTURES, most: MAX_PICTURES };
  if (['api.open-meteo.com', 'aws.slf.ch'].includes(url.hostname)) return { cache: WEATHER, newest: true, wait: 6000 };
  return null;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const mine = [SHELL, LIBS, MAP, TILES, PICTURES, WEATHER, KEPT_BY_THE_PAGE, AREAS];
  for (const name of await caches.keys()) {
    if (name.startsWith('ski-') && !mine.includes(name)) await caches.delete(name);
  }
  await self.clients.claim();                    // answer for the page that is open now, not only the next one
})()));

// Once the network has been too slow or absent, the copies kept are used straight away for a while.
let poorUntil = 0;

// GitHub Pages stamps every file of a deploy with the time of that deploy (Last-Modified).
// So once the network has given the page itself, a copy kept of any other file with the
// page's stamp is that file as the network would give it: it is used, and some fifty
// requests are not made on a return visit. After a deploy the stamps differ, and every
// file is asked for again. A server that sends no stamp (scripts/serve.mjs) is always asked.
let deploy = null;                               // the stamp of the page, as it was last answered
const stamp = (response) => response.headers.get('last-modified');

/** The newest from the network; the copy kept if the network fails, errs or takes too long. */
async function newest(request, name, wait, event) {
  const cache = await caches.open(name);
  const held = await cache.match(request);
  const page = request.mode === 'navigate';
  if (held && !page && name === SHELL && deploy && stamp(held) === deploy) return held;
  const fresh = fetch(request).then((response) => {
    if (response.ok) event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    if (response.ok && page) deploy = stamp(response);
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

const puts = {};                                 // how many answers each store has been given, to trim it now and then
// The libraries that are on their way, by address: whoever asks for the same file
// meanwhile gets a copy of that answer, and the file is fetched once. The page asks for
// the parts of the engine ahead of the engine (the 'ahead' message), which then asks for
// them itself.
const coming = new Map();
/**
 * The copy kept, if there is one; else from the network, and kept. `most`: how many the
 * store holds, if it is limited. What such a store does not hold, or no longer, an area
 * that was kept may: it is asked before the network is.
 */
async function kept(request, name, most, event) {
  const cache = await caches.open(name);
  const held = await cache.match(request) ?? (most ? await caches.match(request, { cacheName: AREAS, ignoreVary: true }) : undefined);
  if (held) return held;
  const shared = name === LIBS;
  let answer = shared ? coming.get(request.url) : null;
  if (!answer) {
    answer = fetch(request).then((response) => {
      // Only an answer that can be read is kept: one that cannot might be an error page.
      const stored = response.ok
        ? cache.put(request, response.clone()).then(() => most && (puts[name] = (puts[name] ?? 0) + 1) % 100 === 0 ? trim(cache, most) : null).catch(() => {})
        : Promise.resolve();
      event.waitUntil(stored.then(() => coming.delete(request.url)));
      return response;
    }, (error) => { coming.delete(request.url); throw error; });
    if (shared) coming.set(request.url, answer);
  }
  const response = await answer;
  return shared ? response.clone() : response;     // a shared answer stays unread itself, so that it can be copied again
}
/** Tiles are kept in the order they came; the oldest go first. */
async function trim(cache, most) {
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - most))) await cache.delete(request);
}

/**
 * One file of an area that is being kept: into the store of areas, out of the store it
 * was looked at through if it is there, and from the network if not. Resolves with what
 * became of it: { bytes, asked } (asked: the network was), { none } where there is no
 * such tile (beyond the edge of a picture), or { failed, status, full } (full: the
 * device has no room left).
 */
async function keepForArea(address) {
  const how = rule(new URL(address));
  if (!how?.most) return { none: true };          // only what a trimmed store holds needs keeping
  const size = async (response) => (await response.blob()).size;
  try {
    const areas = await caches.open(AREAS);
    const held = await areas.match(address, { ignoreVary: true });
    if (held) return { bytes: await size(held), asked: false };
    const seen = await caches.match(address, { cacheName: how.cache, ignoreVary: true });
    if (seen) {
      await areas.put(address, seen.clone());
      return { bytes: await size(seen), asked: false };
    }
    const response = await fetch(address);
    if (!response.ok) return [400, 404].includes(response.status) ? { none: true, asked: true } : { failed: true, status: response.status, asked: true };
    await areas.put(address, response.clone());
    return { bytes: await size(response), asked: true };
  } catch (error) {
    return { failed: true, full: error?.name === 'QuotaExceededError' };
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const how = rule(new URL(request.url));
  if (!how) return;
  event.respondWith(how.newest ? newest(request, how.cache, how.wait ?? WAIT_MS, event) : kept(request, how.cache, how.most, event));
});

// On a first visit the page has fetched its own files before this worker answered for it.
// It sends their addresses afterwards, and those that belong in a store are put there
// (out of the browser's ordinary cache, as a rule, not over the network again).
self.addEventListener('message', (event) => {
  // Files the page will ask for soon, fetched now and side by side (ahead() in js/core/offline.js).
  if (event.data?.type === 'ahead') {
    for (const address of event.data.urls) {
      const how = rule(new URL(address));
      if (how?.cache !== LIBS) continue;
      event.waitUntil(kept(new Request(address), LIBS, null, event).then((response) => response.body?.cancel(), () => {}));
    }
    return;
  }
  // A few files of an area that is being kept (intoAreas() in js/core/offline.js). The page
  // sends them a few at a time and waits for the answer: that is the pace of the fetching.
  if (event.data?.type === 'area') {
    const [answer] = event.ports;
    event.waitUntil(Promise.all(event.data.urls.map(keepForArea)).then((results) => answer?.postMessage({ results })));
    return;
  }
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
