// Use on the mountain: with the service worker (../../sw.js) the page opens without a
// connection, from what the browser kept on an earlier visit, and from the areas the
// visitor has kept on purpose (keep.js).
const workers = navigator.serviceWorker;

/**
 * Registers the service worker and waits, briefly, until it answers for this page: what
 * is fetched after that (the engine, its extensions) is kept on this very visit. Where
 * service workers are not to be had, the page works as before, with a connection.
 */
export function takeControl() {
  if (!workers) return Promise.resolve(false);
  const registered = workers.register(new URL('../../sw.js', import.meta.url));
  if (workers.controller) {
    registered.catch(() => {});
    return Promise.resolve(true);
  }
  const taken = new Promise((resolve) => workers.addEventListener('controllerchange', () => resolve(true), { once: true }));
  // A worker that is on its way takes the page over (sw.js claims it). One that is there
  // already and has not done so will not: the page was reloaded past it, so do not wait.
  const coming = registered.then((registration) => workers.controller ? true
    : registration?.installing || registration?.waiting || registration?.active?.state === 'activating' ? taken : false)
    .catch(() => false);
  const tooLong = new Promise((resolve) => setTimeout(resolve, 1500, false));
  return Promise.race([taken, coming, tooLong]);
}

/**
 * Has the service worker fetch files that will be asked for soon, all at once: the parts
 * of the engine, which the engine itself fetches one after the other, each when it comes
 * to need it. A request for one that is on its way gets that same answer (sw.js). Where
 * no service worker answers for the page, nothing is fetched ahead.
 */
export function ahead(urls) {
  workers?.controller?.postMessage({ type: 'ahead', urls });
}

/**
 * Once the page has loaded: has the service worker keep the files that were fetched
 * before it answered for the page, and asks the browser not to clear this site's storage
 * if the page has been put on a home screen. Resolves with how many files were added.
 */
export function keepLoaded() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) persist();
  const worker = workers?.controller;
  if (!worker) return Promise.resolve(null);
  const urls = [location.href.split('#')[0], ...performance.getEntriesByType('resource').map((entry) => entry.name)]
    .filter((url) => url.startsWith('http'));
  return new Promise((resolve) => {
    const answered = (event) => {
      if (event.data?.type !== 'kept') return;
      workers.removeEventListener('message', answered);
      resolve(event.data.added);
    };
    workers.addEventListener('message', answered);
    setTimeout(() => resolve(null), 60_000);
    worker.postMessage({ type: 'keep', urls: [...new Set(urls)] });
  });
}

/**
 * Asks the browser not to clear what this site has stored when the device runs short of
 * room: for a page on a home screen, and for whoever has kept an area. Resolves with
 * whether it agreed; some browsers ask the visitor, some decide by themselves.
 */
export function persist() {
  return navigator.storage?.persist?.().catch(() => false) ?? Promise.resolve(false);
}

/** Resolves once a service worker is there for this site; never where there is none to be had. */
export const workerReady = () => workers?.ready ?? new Promise(() => {});

/**
 * Looks for a newer service worker than the one that is there, and waits a while until it
 * has taken over: after a deploy the page can be ahead of its worker for a moment.
 */
export async function newerWorker(wait = 8000) {
  const registration = await workerReady();
  await registration.update().catch(() => {});
  const coming = registration.installing ?? registration.waiting;
  if (!coming) return;
  await new Promise((resolve) => {
    coming.addEventListener('statechange', () => { if (coming.state === 'activated') resolve(); });
    setTimeout(resolve, wait);
  });
}

/**
 * Has the service worker put files into the store of kept areas (sw.js, 'area'), all of
 * them at once: tiles, fonts and symbols, by their addresses. Resolves with what became
 * of each, in their order (keepForArea() in sw.js), or with null if no worker answers
 * within `wait` milliseconds: one from before areas could be kept does not.
 */
export async function intoAreas(urls, wait = 60_000) {
  const worker = (await workerReady()).active;
  if (!worker) return null;
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const late = setTimeout(resolve, wait, null);
    port1.onmessage = (event) => { clearTimeout(late); resolve(event.data.results); };
    worker.postMessage({ type: 'area', urls }, [port2]);
  });
}

/** Tells, through `tell`, when the device has no connection, and takes it back when it has one again. */
export function watchConnection(tell) {
  const update = () => tell(navigator.onLine ? ''
    : 'No connection. This is what your device has kept: the map shows the areas you have kept and the places you have looked at before.');
  addEventListener('online', update);
  addEventListener('offline', update);
  update();
}
