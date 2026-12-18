// How long the page takes to open, and what it fetches meanwhile: each mode in headless
// Chrome, once as a first visit (nothing kept) and once as a second one in the same
// browser. Prints when the first picture stood and when the page had settled, the page's
// own marks (performance.mark, "ski:…") and what was fetched, by where it came from.
//   node scripts/timing.mjs [address] [mode …]
//     address   the page to open; this folder's web/, served here, if none is given
//     mode      ski, cycling, mtb, hiking; all four if none is given
//   SLOW=<megabits per second>[,<milliseconds of latency>]   a slower line: everything the
//     browser fetches goes through a proxy here that lets that much through, shared by
//     all connections, and holds each answer back by the latency
//   RUNS=<n>    opens each mode n times and prints the median of each number (1 by default)
//   LIST=1      every request of the first visit, in the order they ended
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const args = process.argv.slice(2);
const given = args[0]?.startsWith('http') ? args.shift() : null;
const modes = args.length ? args : ['ski', 'cycling', 'mtb', 'hiking'];
const [mbit, latency = 40] = (process.env.SLOW ?? '').split(',').filter(Boolean).map(Number);
const runs = Number(process.env.RUNS ?? 1);

/**
 * A proxy on this machine that passes on what the browser asks for and lets the answers
 * through at `rate` bytes a second in all, each connection in its turn, `delay` ms late.
 */
function slowLine(rate, delay) {
  const TICK = 10, SLICE = 2048, HELD = 256 * 1024;
  const lines = new Set();
  /** What comes out of `from` goes into `to`, as the line allows. */
  function hold(from, to) {
    const line = { queue: [], bytes: 0, to, from };
    from.on('data', (chunk) => setTimeout(() => {
      line.queue.push(chunk);
      line.bytes += chunk.length;
      lines.add(line);
      if (line.bytes > HELD) from.pause();
    }, delay));
    from.on('end', () => setTimeout(() => { line.ended = true; if (!line.bytes) to.end(); }, delay));
    const drop = () => { lines.delete(line); from.destroy(); to.destroy(); };
    from.on('error', drop);
    to.on('error', drop);
    to.on('close', drop);
  }
  let last = performance.now(), budget = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    budget = Math.min(budget + rate * (now - last) / 1000, rate * 0.05);   // what was not used is not saved up for long
    last = now;
    while (budget > 0 && lines.size) {
      for (const line of lines) {
        const chunk = line.queue[0];
        const part = chunk.subarray(0, SLICE);
        if (part.length === chunk.length) line.queue.shift(); else line.queue[0] = chunk.subarray(SLICE);
        line.bytes -= part.length;
        budget -= part.length;
        line.to.write(part);
        if (line.bytes <= HELD) line.from.resume();
        if (!line.bytes) { lines.delete(line); if (line.ended) line.to.end(); }
        if (budget <= 0) break;
      }
    }
  }, TICK);
  const proxy = createServer((asked, answer) => {              // http://…: this machine's own server
    const onward = httpRequest(asked.url, { method: asked.method, headers: asked.headers }, (response) => {
      answer.writeHead(response.statusCode, response.headers);
      hold(response, answer);
    });
    onward.on('error', () => answer.destroy());
    asked.pipe(onward);
  });
  proxy.on('connect', (asked, client, head) => {               // https://…: a tunnel, its content unseen
    const [host, port] = asked.url.split(':');
    const there = connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      there.write(head);
      client.pipe(there);
      hold(there, client);
    });
    there.on('error', () => client.destroy());
    client.on('error', () => there.destroy());
  });
  return new Promise((done) => proxy.listen(0, '127.0.0.1', () => done({
    address: `http://127.0.0.1:${proxy.address().port}`,
    close() { clearInterval(timer); proxy.close(); proxy.closeAllConnections(); },
  })));
}

// Served as GitHub Pages serves it: every file stamped with the time of one deploy, which
// is what lets the service worker skip the page's own files on a return visit (web/sw.js).
const server = given ? null : await serve('web', 0, { deploy: { at: new Date() } });
const base = given ?? `http://127.0.0.1:${server.address().port}/`;
const line = mbit ? await slowLine(mbit * 125_000, latency) : null;
// <-loopback>: this machine's own server goes through the proxy too
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  ...(line && { proxy: { server: line.address, bypass: '<-loopback>' } }) });

const KINDS = [
  ['the page', (u) => u.href.startsWith(base) && !u.pathname.includes('/data/')],
  ['data', (u) => u.href.startsWith(base)],
  ['DuckDB', (u) => u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('duckdb') || u.hostname.endsWith('duckdb.org')],
  ['map library', (u) => u.hostname === 'cdn.jsdelivr.net'],
  ['map', (u) => /geo\.admin\.ch$|mapterhorn\.com$/.test(u.hostname)],
  ['weather', () => true],
];
const kindOf = (address) => { const u = new URL(address); return KINDS.find(([, is]) => is(u))[0]; };

/** Opens the page and waits until it has settled. Returns the times, in ms from the start of the navigation. */
async function visit(context, address) {
  const page = await context.newPage();
  const requests = new Map();
  let began = 0;
  context.on('requestfinished', async (request) => {
    const timing = request.timing();
    const sizes = await request.sizes().catch(() => null);
    const response = await request.response().catch(() => null);
    const url = request.url();
    const entry = {
      url, kind: kindOf(url),
      ended: timing.startTime + Math.max(timing.responseEnd, 0) - began,
      took: Math.max(timing.responseEnd, 0),
      bytes: sizes ? sizes.responseBodySize + sizes.responseHeadersSize : 0,
      worker: response?.fromServiceWorker() ?? false,
    };
    // Through a service worker a request is seen twice: the page's, and the worker's own.
    const before = requests.get(url);
    if (!before || entry.bytes > before.bytes) requests.set(url, { ...entry, ended: Math.max(entry.ended, before?.ended ?? 0) });
  });

  began = Date.now();
  await page.goto(address, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.skiApp !== undefined, null, { timeout: 300_000, polling: 20 });
  const first = Date.now() - began;
  const started = await page.evaluate(() => ({ ready: skiApp.ready, error: skiApp.error }));
  if (!started.ready) throw new Error(`the page did not start: ${started.error}`);
  await page.waitForFunction(() => skiApp.settled, null, { timeout: 300_000, polling: 20 });
  const settled = Date.now() - began;
  await page.waitForFunction(() => skiApp.offline !== undefined, null, { timeout: 120_000 }).catch(() => {});
  const marks = await page.evaluate(() => performance.getEntriesByType('mark')
    .filter((mark) => mark.name.startsWith('ski:')).map((mark) => [mark.name.slice(4), Math.round(mark.startTime)]));
  const facts = await page.evaluate(() => document.querySelector('#engine')?.textContent ?? '');
  await page.close();
  context.removeAllListeners('requestfinished');
  return { first, settled, marks, facts, requests: [...requests.values()] };
}

const median = (numbers) => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)];
const mb = (bytes) => (bytes / 1e6).toFixed(2).padStart(6);
const seconds = (ms) => (ms / 1000).toFixed(2).padStart(6);

function fetchedBy(requests, until = Infinity) {
  const kinds = new Map(KINDS.map(([name]) => [name, { n: 0, bytes: 0 }]));
  for (const request of requests) {
    if (request.ended > until) continue;
    const kind = kinds.get(request.kind);
    kind.n++;
    kind.bytes += request.bytes;
  }
  return kinds;
}

try {
  console.log(`${base}${mbit ? `, held to ${mbit} Mbit/s with ${latency} ms of latency` : ''}${runs > 1 ? `, median of ${runs}` : ''}`);
  for (const mode of modes) {
    const address = `${base}#mode=${mode}`;
    const firsts = [], seconds2 = [];
    for (let run = 0; run < runs; run++) {
      const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
      firsts.push(await visit(context, address));
      seconds2.push(await visit(context, address));
      await context.close();
    }
    console.log(`\n## ${mode}`);
    for (const [name, visits] of [['first visit', firsts], ['second visit', seconds2]]) {
      const shown = visits[0];
      console.log(`${name.padEnd(13)} first picture ${seconds(median(visits.map((v) => v.first)))} s   settled ${seconds(median(visits.map((v) => v.settled)))} s`);
      if (shown.marks.length) {
        const names = shown.marks.map(([mark]) => mark);
        console.log(`  marks (ms)  ${names.map((mark) => `${mark} ${median(visits.map((v) => v.marks.find(([m]) => m === mark)?.[1] ?? NaN))}`).join(' · ')}`);
      }
      for (const [until, label] of [[shown.first, 'by the first picture'], [Infinity, 'in all']]) {
        const kinds = fetchedBy(shown.requests, until);
        const total = [...kinds.values()].reduce((sum, kind) => ({ n: sum.n + kind.n, bytes: sum.bytes + kind.bytes }), { n: 0, bytes: 0 });
        console.log(`  fetched ${label.padEnd(20)} ${mb(total.bytes)} MB in ${String(total.n).padStart(3)} requests: `
          + [...kinds].filter(([, kind]) => kind.n).map(([kind, { n, bytes }]) => `${kind} ${mb(bytes).trim()} (${n})`).join(', '));
      }
    }
    if (process.env.LIST) {
      for (const request of firsts[0].requests.toSorted((a, b) => a.ended - b.ended)) {
        console.log(`  ${seconds(request.ended)} s  ${String(Math.round(request.took)).padStart(5)} ms ${mb(request.bytes)} MB  ${request.worker ? 'sw ' : '   '}${request.url.replace(base, '').slice(0, 110)}`);
      }
    }
    console.log(`  ${firsts[0].facts.replace(/\s+/g, ' ').trim().slice(0, 600)}`);
  }
} finally {
  await browser.close();
  server?.close();
  line?.close();
}
