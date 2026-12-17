// The data files: fetched once, and kept by the browser for as long as their content
// stays the same.
//
// GitHub Pages lets a browser keep a file for ten minutes and stamps every file with the
// time of the deploy. Left to that, a returning visitor fetches all of the data again
// after each daily build, though on most days only a file or two have changed. Each
// mode has a folder data/<mode>/ with a manifest.json that lists every file with a hash
// of its bytes (scripts/<mode>/export.sql). The page asks for that short list on every
// visit, and for a file only if it does not hold one with that hash already. A folder
// inside a mode's folder (data/<mode>/<more>/) is a folder of its own, with its own list.
const STORE = 'ski-data';                 // one store for every mode; "ski-" because the origin is shared with other sites
const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The files of one folder, data/<folder>/: a mode's, or one inside a mode's. Returns
 *   ahead(name)  starts fetching <name>.parquet, for a file that will be wanted soon
 *   file(name)   its bytes, for one use
 *   arrived      how each file came: { name: { bytes, kept } }
 * `arrived` may be given: a folder inside a mode's then adds to the mode's list.
 */
export function dataFiles(folder, arrived = {}) {
  const root = new URL('data/', location.href);
  const base = new URL(`${folder}/`, root);

  const listed = fetch(new URL('manifest.json', base), { cache: 'no-cache' })
    .then((response) => response.ok ? response.json() : null)
    .then((files) => files && new Map(files.map((entry) => [entry.file, entry])))
    .catch(() => null);                               // no list: the files are fetched the ordinary way
  // Not in a private window of some browsers, nor on a page that is not served over https.
  const store = listed
    .then((list) => list && globalThis.crypto?.subtle ? globalThis.caches?.open(STORE) : null)
    .catch(() => null);

  const address = (entry) => new URL(`${entry.file}?v=${entry.hash}`, base).href;

  // What is held of this folder's files that have changed since goes; so do files from
  // before the modes had a folder each. What other folders hold is theirs to look after:
  // other modes', and folders inside this one.
  Promise.all([listed, store]).then(async ([list, kept]) => {
    if (!kept) return;
    const current = new Set([...list.values()].map(address));
    const straightIn = (url, within) => url.startsWith(within.href) && !url.slice(within.href.length).includes('/');
    const old = (url) => straightIn(url, base) ? !current.has(url) : straightIn(url, root);
    for (const request of await kept.keys()) if (old(request.url)) kept.delete(request);
  }).catch(() => {});

  async function fetched(name) {
    const entry = (await listed)?.get(`${name}.parquet`);
    const kept = entry && await store;
    const url = entry ? address(entry) : new URL(`${name}.parquet`, base).href;
    const held = await kept?.match(url).catch(() => undefined);
    if (held) {
      const bytes = new Uint8Array(await held.arrayBuffer());
      arrived[name] = { bytes: bytes.length, kept: true };
      return bytes;
    }
    const response = await fetch(url, entry ? {} : { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${name}.parquet: HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    // Kept only if it is the file the list speaks of: around a deploy the two can be a few
    // minutes apart. Failing to keep it (no room) costs a download next time, nothing else.
    if (kept && hex(await crypto.subtle.digest('SHA-256', buffer)) === entry.hash) {
      kept.put(url, new Response(buffer.slice(0), { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    }
    arrived[name] = { bytes: buffer.byteLength, kept: false };
    return new Uint8Array(buffer);
  }

  const asked = new Map(), taken = new Set();
  /** Does nothing if the file is under way or has been used. */
  function ahead(name) {
    if (asked.has(name) || taken.has(name)) return;
    const bytes = fetched(name);
    bytes.catch(() => {});                   // whoever takes the file hears of it
    asked.set(name, bytes);
  }
  /** DuckDB takes the bytes over: asking again fetches again. */
  function file(name) {
    const bytes = asked.get(name) ?? fetched(name);
    asked.delete(name);
    taken.add(name);
    return bytes;
  }
  return { ahead, file, arrived };
}
