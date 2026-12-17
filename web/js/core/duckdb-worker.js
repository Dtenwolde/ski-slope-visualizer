// The worker DuckDB-WASM runs in. Its script lives on the CDN, and a worker has to start
// from this site's own address; so this file starts, and fetches the script.
//
// It is a file rather than a few lines made up in the page (a blob) so that the service
// worker (../sw.js) answers for everything the worker fetches: the engine and its
// extensions are then kept, and the page opens without a connection. And it reads the
// script with a request whose answer it can check, where importScripts() of an address
// on another site would take whatever came.
const source = new URL(self.location.href).searchParams.get('script') ?? '';
if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/@duckdb\/duckdb-wasm@[\w.-]+\/dist\/[\w.-]+\.js$/.test(source)) {
  throw new Error('duckdb-worker.js: not a DuckDB-WASM worker script');
}
const request = new XMLHttpRequest();
request.open('GET', source, false);              // a worker may wait
request.send();
if (request.status !== 200) throw new Error(`duckdb-worker.js: the CDN answered ${request.status}`);
const script = URL.createObjectURL(new Blob([request.responseText], { type: 'text/javascript' }));
importScripts(script);
URL.revokeObjectURL(script);
