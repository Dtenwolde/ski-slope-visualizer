// The page. It opens in one mode (modes.js); what is in this file and in core/ is the
// same in all of them. Every number and every shape on the page comes out of a SQL query
// that DuckDB-WASM runs in this tab.
import { MODES, DEFAULT, chosen } from './modes.js';
import { initial, openedAs, keep, fragmentFor } from './core/url.js';
import { startDuckDB, sql } from './core/db.js';
import { map, mapLoaded, addBaseLayers, credit, setData, fitTo } from './core/map.js';
import { status, say, fact } from './core/status.js';
import { mountPanel, showView } from './core/panel.js';
import { initConsole } from './core/console.js';
import { initSearch } from './core/search.js';
import { initPointer } from './core/pointer.js';
import { wireLayout } from './core/layout.js';
import { takeControl, keepLoaded, watchConnection } from './core/offline.js';
import { bounds, fmt } from './core/util.js';

const id = chosen(initial.mode);
openedAs(id === DEFAULT ? null : id);
/** Opens another mode on the same part of the map. The page starts afresh: tables, layers and controls are the mode's. */
function go(other) {
  location.hash = fragmentFor(other === DEFAULT ? null : other);
  location.reload();
}

// For the browser's console and for the walk-throughs: `await skiApp.sql('FROM runs LIMIT 5')`.
let api = { map, sql, showView, mode: id };

try {
  watchConnection((text) => say('connection', text));
  status('Starting…');
  // The engine starts once the service worker answers for the page, so that it is kept
  // too. The mode's code is fetched meanwhile.
  const controlled = takeControl();
  const engine = controlled.then(startDuckDB);
  engine.catch(() => {});                  // told below, where it is awaited
  const mode = (await MODES[id].load()).default;

  mountPanel(mode, { modes: MODES, current: id, go });
  credit(mode.credits);
  const sqlConsole = initConsole({
    examples: mode.examples,
    draw(features, fit) {
      setData('query', { type: 'FeatureCollection', features });
      const box = fit && bounds(features);
      if (box) fitTo(box, { padding: 80, maxZoom: 14.5 });
    },
    clear() { setData('query'); },
    resized() { map.resize(); },
    ran(query) { keep('sql', query); },
    before: mode.everything,                // a query may be about any table
  });
  mode.mount();
  const search = initSearch(mode.find);
  initPointer(mode.pointer);
  wireLayout({ beforeCopy: mode.sync });
  api = { ...api, ...mode.api, arrived: mode.arrived, search, sqlConsole };

  await Promise.all([engine, mapLoaded]);
  addBaseLayers();
  const [{ version }] = await sql('SELECT version() AS version');
  fact('engine', `Every number and shape on this page comes out of a SQL query run in this tab by DuckDB-WASM ${version} with the spatial and DuckPGQ extensions`);
  if (initial.sql) keep('sql', initial.sql);
  await mode.first();
  if (initial.sql) sqlConsole.offer(initial.sql, 'This link came with a query. Press Run to execute it.');
  window.skiApp = { ...api, ready: true, settled: false };

  await mode.rest();
  const files = Object.values(mode.arrived);
  fact('files', `${fmt(files.reduce((sum, f) => sum + f.bytes, 0) / 1e6, 1)} MB of data in ${files.length} files, ${files.filter((f) => f.kept).length} of them held by this browser from an earlier visit`);
  window.skiApp.settled = true;
  // For the next visit, with or without a connection. `kept`: how many files that added, null without a service worker.
  window.skiApp.offline = { controlled: await controlled, kept: await keepLoaded() };
} catch (error) {
  console.error(error);
  status(`Could not start: ${error.message ?? error}`, true);
  window.skiApp = { ...api, ready: false, settled: true, error: String(error.message ?? error) };
}
