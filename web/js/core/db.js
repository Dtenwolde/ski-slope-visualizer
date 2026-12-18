// DuckDB-WASM: one database, one connection, in a worker.
//
// 1.33.1-dev136.0 is the npm "next" build and carries DuckDB v2.0.1. The "latest" build is
// still DuckDB v1.5.4, for which the DuckPGQ community extension has no WASM binary.
//
// The engine comes in parts: itself (6.6 MB as it travels), and extensions that it fetches
// when they are first used, one after the other, doing nothing else meanwhile: Parquet
// (0.8 MB), spatial (7.1 MB), JSON, DuckPGQ. Two things keep a first visit from waiting
// for that chain:
//   - The first picture needs no spatial extension. DuckDB itself reads a GEOMETRY out
//     of a Parquet file, gives it as well-known binary (ST_AsWKB) and tells whether the
//     boxes around two shapes overlap (&&). What is asked with plainSql() runs as soon
//     as the engine is up; sql() waits for the spatial extension, which is loaded behind
//     the first picture.
//   - The parts are asked for ahead of their use, side by side, through the service
//     worker (ahead() in offline.js): when the engine asks for one, it is there or on
//     its way. A mode says which others it will come to need (aheadOf).
import * as duckdb from 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev136.0/+esm';
import { ahead } from './offline.js';
import { mark } from './util.js';

// What the addresses of the engine's extensions are made of. They are asked for ahead
// of the engine, which is not there yet to say, or has better to do; needSpatial() checks
// that these two said right.
const VERSION = 'v2.0.1', PLATFORM = 'wasm_eh';
const COMMUNITY = new Set(['duckpgq']);
const extension = (name) =>
  `https://${COMMUNITY.has(name) ? 'community-' : ''}extensions.duckdb.org/${VERSION}/${PLATFORM}/${name}.duckdb_extension.wasm`;

let db, conn;
// Whether the service worker answered for the page when the engine's worker started, and
// so answers for that worker: only then is a part that was fetched ahead the one the
// engine gets, and not fetched a second time.
let shared = false;

/**
 * Starts the engine. Resolves when it answers plainSql() and reads Parquet files; the
 * spatial extension follows with needSpatial(). `controlled`: what takeControl() said (offline.js).
 */
export async function startDuckDB(controlled) {
  shared = Boolean(controlled);
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  if (shared) ahead([bundle.mainModule, bundle.mainWorker, extension('parquet')]);
  // A worker has to come from this page's origin: duckdb-worker.js fetches the CDN's script.
  const worker = new Worker(new URL(`duckdb-worker.js?script=${encodeURIComponent(bundle.mainWorker)}`, import.meta.url));
  db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  conn = await db.connect();
  mark('engine');
  // The engine's own download is over: the line is free for what the first picture does not wait for.
  aheadOf('spatial');
}

/** Has extensions fetched that will be loaded later ('json', 'duckpgq'), so that loading them is not a wait for a download. */
export function aheadOf(...names) {
  if (shared) ahead(names.map(extension));
}

let spatial = null, loaded = false;
/** Loads the spatial extension, once (again after a failure). Everything but plainSql() waits for it. */
export function needSpatial() {
  return (spatial ??= (async () => {
    await conn.query('INSTALL spatial; LOAD spatial;');
    await conn.query('SET geometry_always_xy = true');   // lon, lat: what the spheroid functions need
    loaded = true;
    mark('spatial');
    const [said] = await plainSql('SELECT version() AS version, (SELECT platform FROM pragma_platform()) AS platform');
    if (said.version !== VERSION || said.platform !== PLATFORM) {
      console.error(`core/db.js: the engine is ${said.version} for ${said.platform}, not ${VERSION} for ${PLATFORM}: its extensions were fetched ahead from the wrong addresses`);
    }
  })().catch((error) => { spatial = null; throw error; }));
}
/** Whether the spatial extension is there: whoever can do without it for now asks (view.js). */
export const spatialLoaded = () => loaded;

const plain = (v) => typeof v === 'bigint' ? Number(v) : v;
const rows = (result) => result.toArray().map((row) => {
  const o = row.toJSON();
  for (const k in o) o[k] = plain(o[k]);
  return o;
});

/**
 * Runs SQL that DuckDB answers without its spatial extension, and returns plain objects:
 * for the first picture, which does not wait for that extension. A statement that names
 * one of its functions all the same has DuckDB fetch and load it there and then.
 */
export async function plainSql(text, params) {
  if (!params) return rows(await conn.query(text));
  const statement = await conn.prepare(text);
  try {
    return rows(await statement.query(...params));
  } finally {
    await statement.close();
  }
}

/** Runs SQL and returns plain objects. With `params` it is a prepared statement. */
export async function sql(text, params) {
  await needSpatial();
  return plainSql(text, params);
}

/** Throws unless `text` is one statement that DuckDB can plan. */
export async function check(text) {
  await needSpatial();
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
  await needSpatial();
  const file = `${name}.json`;
  await db.registerFileText(file, JSON.stringify(objects));
  await conn.query(`CREATE OR REPLACE TABLE ${name} AS SELECT ${select} FROM read_json_auto('${file}')`);
  await db.dropFile(file);
}
