// Runs SQL in a bare DuckDB-WASM inside headless Chrome, served from web/ so that
// relative Parquet paths work. For trying a build or an extension without the page.
//   node scripts/probe.mjs <duckdb-wasm version> "<sql>" ["<sql>" ...]
// BASE/ in a statement stands for the server's address (BASE/data/runs.parquet).
// PROBE_TIMEOUT=<seconds> gives up on a statement after that long (120 by default).
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const [version, ...statements] = process.argv.slice(2);
const limit = Number(process.env.PROBE_TIMEOUT ?? 120) * 1000;   // per statement
if (!version || !statements.length) {
  console.error('usage: node scripts/probe.mjs <duckdb-wasm version> "<sql>" ...');
  process.exit(2);
}
const server = await serve('web', 0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${base}data/`);   // any page of this origin will do; this one is a 404
  await page.evaluate(async (version) => {
    const duckdb = await import(`https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${version}/+esm`);
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
    const worker = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }));
    const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.ERROR), new Worker(worker));
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    window.conn = await db.connect();
  }, version);
  for (const text of statements) {
    const answer = page.evaluate(async (text) => {
      const started = performance.now();
      try {
        const rows = (await window.conn.query(text)).toArray().map((r) => r.toJSON());
        const shown = JSON.stringify(rows.slice(0, 12), (k, v) => typeof v === 'bigint' ? Number(v) : v);
        return `${rows.length} rows, ${Math.round(performance.now() - started)} ms: ${shown.slice(0, 1200)}`;
      } catch (e) {
        return 'ERROR: ' + String(e.message ?? e).split('\n').slice(0, 2).join(' ').slice(0, 400);
      }
    }, text.replaceAll('BASE/', base));
    const out = await Promise.race([answer, new Promise((done) => setTimeout(() => done('TIMEOUT'), limit))]);
    console.log(`> ${text.replace(/\s+/g, ' ').slice(0, 160)}\n  ${out}`);
    if (out === 'TIMEOUT') break;   // the connection is still busy with that statement
  }
} finally {
  await browser.close();
  server.close();
}
