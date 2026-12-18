// How the page starts (web/js/main.js, core/db.js, sw.js), in headless Chrome:
//   - the first picture stands before the spatial extension is loaded, and its numbers
//     are the ones the extension gives afterwards; opened on a part of the map, where
//     shapes lie across the view's edge, it waits for the extension and is right too
//   - every part of the engine is fetched once, though the page asks for them ahead of
//     the engine, and none is fetched that the engine does not ask for
//   - on a return visit, files of the deploy that the page comes from are not asked for
//     again; after another deploy they all are
// Prints what it saw.
//   node tests/walk/startup.mjs
// (How long it all takes: scripts/timing.mjs.)
import { chromium } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { standIn } from './forecast.mjs';

const deploy = { at: new Date('2026-01-01T06:00:00Z') };
const server = await serve('web', 0, { deploy });
const url = `http://127.0.0.1:${server.address().port}/`;
const asked = [];                              // what this server was asked for
server.on('request', (request) => asked.push(new URL(request.url, url).pathname));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
await standIn(context);
const problems = [], failures = [];
const expect = (condition, what) => { if (!condition) failures.push(what); };
const print = (title, value) => console.log(`\n## ${title}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);

// The parts of the engine: who asked for each, and how often the service worker fetched it.
const engine = new Map();
const isEngine = (address) => /^https:\/\/(cdn\.jsdelivr\.net\/npm\/@duckdb\/|(community-)?extensions\.duckdb\.org\/)/.test(address);
context.on('request', (request) => {
  if (!isEngine(request.url())) return;
  const part = engine.get(request.url()) ?? { asked: 0, fetched: 0 };
  if (request.serviceWorker()) part.fetched++; else part.asked++;
  engine.set(request.url(), part);
});

/** Opens the page and waits for its first picture. `visit.page` goes on to settle. */
async function open(address) {
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(address);
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 120_000 });
  const started = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!started.ready) throw new Error(`the page did not start: ${started.error}`);
  return page;
}
const settle = async (page) => {
  await page.waitForFunction(() => skiApp.settled && skiApp.offline !== undefined, null, { timeout: 180_000 });
  return page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark')
    .filter((mark) => mark.name.startsWith('ski:')).map((mark) => [mark.name.slice(4), Math.round(mark.startTime)])));
};
const number = (text) => Number(text.replaceAll(',', ''));
/** What the table of what is in view says in its last row, and what the spatial extension says of the same view. */
const inView = (page, exact) => page.evaluate(async (exact) => {
  const cells = [...document.querySelector('#stats tfoot tr').cells].map((cell) => cell.textContent);
  const b = skiApp.map.getBounds();
  const [row] = await skiApp.sql(exact.replace('BOX', `ST_MakeEnvelope(${b.getWest()}, ${b.getSouth()}, ${b.getEast()}, ${b.getNorth()})`));
  return { shown: cells, exact: row };
}, exact);
const SKI = "SELECT count(*) AS n, round(sum(length_m) / 1000, 1) AS km FROM runs WHERE downhill AND ST_Intersects(geometry, BOX)";
const HIKING = 'SELECT round(sum(length_m) / 1000, 1) AS km FROM edge WHERE ST_Intersects(geometry, BOX)';

let failed;
try {
  // ---- a first visit: the whole country
  let page = await open(url);
  const drawn = await page.evaluate(async () => (await skiApp.map.getSource('runs').getData()).features.length);
  const whole = await inView(page, SKI);
  let marks = await settle(page);
  print('A first visit', { marks, runsDrawn: drawn, inView: whole });
  expect(marks.tables < marks.first && marks.first < marks.spatial, 'the first picture stands before the spatial extension is loaded');
  expect(drawn > 9000, 'with the runs on the map');
  expect(number(whole.shown[1]) === whole.exact.n && number(whole.shown[2]) === whole.exact.km && whole.exact.n > 9000,
    'and the runs in view counted as the spatial extension counts them');
  await page.close();

  const parts = [...engine].map(([address, part]) => ({ part: address.split('/').pop(), ...part }));
  print('The parts of the engine', parts);
  expect(parts.length >= 6 && ['duckdb-base.wasm', 'parquet', 'spatial', 'json', 'duckpgq'].every((name) => parts.some((p) => p.part.startsWith(name))),
    'the engine and its Parquet, spatial, JSON and DuckPGQ extensions are fetched');
  expect(parts.every((part) => part.fetched === 1), 'each of them once');
  expect(parts.every((part) => part.asked >= 1), 'and none that the page or the engine did not ask for');

  // ---- opened on a part of the map: runs lie across the view's edge
  page = await open(`${url}#map=12.5/46.0/7.75`);
  const part = await inView(page, SKI);
  marks = await settle(page);
  print('Opened on Zermatt', { marks, inView: part });
  expect(marks.spatial < marks.first, 'a first picture with shapes across the edge of the view waits for the spatial extension');
  expect(number(part.shown[1]) === part.exact.n && number(part.shown[2]) === part.exact.km && part.exact.n > 50 && part.exact.n < 2000,
    'and counts the runs in view as the extension does');
  await page.close();

  // ---- another mode: its numbers at the first picture
  page = await open(`${url}#mode=hiking`);
  const stretches = await page.evaluate(async () => (await skiApp.map.getSource('net').getData()).features.length);
  const hiking = await inView(page, HIKING);
  marks = await settle(page);
  print('The hiking mode', { marks, stretchesDrawn: stretches, inView: hiking });
  expect(marks.first < marks.spatial && stretches > 15000, 'the hiking mode draws its network before the spatial extension is loaded');
  expect(number(hiking.shown[1]) === hiking.exact.km && hiking.exact.km > 10000, 'and adds up what is in view as the extension does');
  await page.close();

  // ---- return visits, and a deploy between them
  const visit = async () => {
    asked.length = 0;
    const again = await open(url);
    await settle(again);
    const seen = { files: asked.length, scripts: asked.filter((path) => path.startsWith('/js/')).length,
      lists: asked.filter((path) => path.endsWith('manifest.json')).length, page: asked.filter((path) => path === '/').length };
    await again.close();
    return seen;
  };
  const same = await visit();
  deploy.at = new Date('2026-01-02T06:00:00Z');
  const after = await visit();
  const sameAgain = await visit();
  print('Return visits: what the server was asked for', { 'of the same deploy': same, 'after another deploy': after, 'of that deploy again': sameAgain });
  expect(same.page === 1 && same.scripts === 0 && same.lists === 0, 'a return visit asks for the page, and for none of the scripts and lists it has of that deploy');
  expect(after.page === 1 && after.scripts > 40 && after.lists === 1, 'after another deploy it asks for all of them again');
  expect(sameAgain.page === 1 && sameAgain.scripts === 0 && sameAgain.lists === 0, 'and then no more');

  const quiet = problems.filter((text) => !/Failed to load resource/.test(text));
  if (quiet.length) print('Problems in the browser', [...new Set(quiet)].join('\n'));
  if (failures.length) print('FAILED', failures);
  failed = failures.length > 0 || quiet.length > 0;
} catch (error) {
  console.error(error);
  if (failures.length) print('FAILED so far', failures);
  failed = true;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? '\nStart-up walk-through FAILED' : '\nStart-up walk-through passed');
process.exit(failed ? 1 : 0);
