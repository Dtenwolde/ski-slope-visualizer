// Use on the mountain: with the service worker (../../sw.js) the page opens without a
// connection, from what the browser kept on an earlier visit.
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
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) navigator.storage?.persist?.().catch(() => {});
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

/** Tells, through `tell`, when the device has no connection, and takes it back when it has one again. */
export function watchConnection(tell) {
  const update = () => tell(navigator.onLine ? ''
    : 'No connection. This is what your device has kept: the map shows the places you have looked at before.');
  addEventListener('online', update);
  addEventListener('offline', update);
  update();
}
