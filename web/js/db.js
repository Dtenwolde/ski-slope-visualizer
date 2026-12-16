// DuckDB-WASM: one database, one connection, in a worker.
//
// 1.33.1-dev136.0 is the npm "next" build and carries DuckDB v2.0.1. The "latest" build is
// still DuckDB v1.5.4, for which the DuckPGQ community extension has no WASM binary.
import * as duckdb from 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev136.0/+esm';

let db, conn;

export async function startDuckDB() {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  // A worker has to come from this page's origin: duckdb-worker.js fetches the CDN's script.
  const worker = new Worker(new URL(`duckdb-worker.js?script=${encodeURIComponent(bundle.mainWorker)}`, import.meta.url));
  db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  conn = await db.connect();
  await conn.query('INSTALL spatial; LOAD spatial;');
  await conn.query('SET geometry_always_xy = true');   // lon, lat: what the spheroid functions need
}

const plain = (v) => typeof v === 'bigint' ? Number(v) : v;
const rows = (result) => result.toArray().map((row) => {
  const o = row.toJSON();
  for (const k in o) o[k] = plain(o[k]);
  return o;
});

/** Runs SQL and returns plain objects. With `params` it is a prepared statement. */
export async function sql(text, params) {
  if (!params) return rows(await conn.query(text));
  const statement = await conn.prepare(text);
  try {
    return rows(await statement.query(...params));
  } finally {
    await statement.close();
  }
}

/** Throws unless `text` is one statement that DuckDB can plan. */
export async function check(text) {
  await (await conn.prepare(text)).close();
}

/** Runs `use(path)` while DuckDB can read `bytes` as a file of that name, and forgets the file afterwards. */
export async function withFile(name, bytes, use) {
  await db.registerFileBuffer(name, bytes);
  try {
    return await use(name);
  } finally {
    await db.dropFile(name);
  }
}

/** Makes a table out of JavaScript objects. `select` shapes and casts the columns. */
export async function tableFromRows(name, objects, select = '*') {
  const file = `${name}.json`;
  await db.registerFileText(file, JSON.stringify(objects));
  await conn.query(`CREATE OR REPLACE TABLE ${name} AS SELECT ${select} FROM read_json_auto('${file}')`);
  await db.dropFile(file);
}
