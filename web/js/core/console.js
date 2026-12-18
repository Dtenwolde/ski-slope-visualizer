// The SQL console under the map. Whatever a query returns is shown as a grid, and if a
// column is a GEOMETRY its shapes are drawn on the terrain.
import { sql } from './db.js';
import { $, h, fmt, shapeOf } from './util.js';

const MAX_ROWS = 5000;   // read from DuckDB and drawn
const SHOWN = 200;       // listed in the grid

const quote = (name) => `"${name.replaceAll('"', '""')}"`;

/** How to hand a column to JavaScript, by its DuckDB type; null if as it is. */
function readable(name, type) {
  const column = quote(name);
  if (type.startsWith('GEOMETRY')) return `ST_AsWKB(${column}) AS ${column}`;
  if (/^(DECIMAL|HUGEINT|UHUGEINT|UBIGINT)/.test(type)) return `${column}::DOUBLE AS ${column}`;
  if (/^(DATE|TIME|INTERVAL|UUID|BLOB|BIT|ENUM)/.test(type)) return `${column}::VARCHAR AS ${column}`;
  if (/^(STRUCT|MAP|UNION)|\]$/.test(type)) return `to_json(${column})::VARCHAR AS ${column}`;
  return null;
}

async function run(text) {
  const query = text.trim().replace(/;\s*$/, '');
  let described = null;
  try {
    described = await sql(`DESCRIBE (${query}\n)`);
  } catch { /* several statements, not a query, or a mistake: run it as written */ }
  if (!described) {
    const rows = await sql(query);
    return { rows, columns: Object.keys(rows[0] ?? {}).map((name) => ({ name, type: '' })), more: false };
  }
  const columns = described.map((c) => ({ name: c.column_name, type: c.column_type }));
  const replace = columns.map((c) => readable(c.name, c.type)).filter(Boolean);
  const rows = await sql(`
    SELECT * ${replace.length ? `REPLACE (${replace.join(', ')})` : ''}
    FROM (${query}\n)
    LIMIT ${MAX_ROWS + 1}`);
  const more = rows.length > MAX_ROWS;
  return { rows: more ? rows.slice(0, MAX_ROWS) : rows, columns, more };
}

const isGeometry = (column) => column.type.startsWith('GEOMETRY');
const isNumber = (column) => /^(U?(TINY|SMALL|BIG|HUGE)?INT|INTEGER|DOUBLE|FLOAT|DECIMAL)/.test(column.type);

function shapeSummary(value) {
  try {
    const shape = shapeOf(value);
    const count = JSON.stringify(shape.coordinates ?? []).split('[').length;
    return `${shape.type}${count > 3 ? ` · ${fmt(Math.round((count - 1) / 2))} points` : ''}`;
  } catch {
    return 'shape';
  }
}

function cell(value, column) {
  if (value == null) return h('td', { style: 'color: var(--text-secondary)' }, 'NULL');
  if (isGeometry(column)) return h('td', { style: 'color: var(--text-secondary)' }, shapeSummary(value));
  if (typeof value === 'number') return h('td', { class: 'num' }, String(Number.isInteger(value) ? value : +value.toFixed(6)));
  if (typeof value === 'object') return h('td', {}, JSON.stringify(value, (k, v) => typeof v === 'bigint' ? Number(v) : v));
  return h('td', { title: String(value) }, String(value));
}

function grid({ rows, columns }) {
  const box = $('result');
  box.replaceChildren();
  if (!columns.length) {
    box.append(h('p', {}, 'Done. The statement returned no rows.'));
    return;
  }
  const body = h('tbody');
  for (const row of rows.slice(0, SHOWN)) {
    body.append(h('tr', {}, ...columns.map((c) => cell(row[c.name], c))));
  }
  box.append(h('table', {},
    h('thead', {}, h('tr', {}, ...columns.map((c) => h('th', { title: c.type, class: isNumber(c) ? 'num' : null }, c.name)))), body));
  if (rows.length > SHOWN) box.append(h('p', {}, `The first ${SHOWN} of ${fmt(rows.length)} rows are listed.`));
}

/** GeoJSON features from the first geometry column; the other plain values ride along. */
function features({ rows, columns }) {
  const shape = columns.find(isGeometry);
  if (!shape) return null;
  const others = columns.filter((c) => !isGeometry(c));
  return rows.filter((row) => row[shape.name]).map((row) => ({
    type: 'Feature',
    geometry: shapeOf(row[shape.name]),
    properties: Object.fromEntries(others.map((c) => [c.name, row[c.name]]).filter(([, v]) => v == null || typeof v !== 'object')),
  }));
}

/**
 * examples: [{ label, text }]  where text is a string or an async function returning one
 * draw:     (features, fit) => void     clear: () => void
 * resized:  () => void                  ran: (query) => void
 * before:   async () => void, awaited before a query runs
 */
export function initConsole({ examples, draw, clear, resized, ran, before = async () => {} }) {
  const box = $('console'), input = $('sql'), status = $('console-status');
  const say = (text, isError = false) => { status.textContent = text; status.classList.toggle('error', isError); status.title = text; };

  const open = (yes = true) => {
    box.classList.toggle('closed', !yes);
    $('console-toggle').setAttribute('aria-expanded', String(yes));
    resized();
  };
  $('console-toggle').addEventListener('click', () => open(box.classList.contains('closed')));

  for (const [i, example] of examples.entries()) $('examples').append(h('option', { value: i }, example.label));
  $('examples').addEventListener('change', async (event) => {
    const example = examples[event.target.value];
    event.target.value = '';
    if (!example) return;
    input.value = typeof example.text === 'function' ? await example.text() : example.text;
    execute();
  });

  async function execute({ fit = true } = {}) {
    const text = input.value;
    if (!text.trim()) return null;
    say('Running…');
    try {
      await before();                       // every table is there before a query runs; its time is not the query's
      const started = performance.now();
      const result = await run(text);
      const ms = performance.now() - started;
      grid(result);
      const shapes = features(result);
      if (shapes) draw(shapes, fit);
      $('console-clear').hidden = !shapes;
      say(`${fmt(result.rows.length)}${result.more ? '+' : ''} ${result.rows.length === 1 ? 'row' : 'rows'} in ${fmt(ms)} ms`
        + (shapes ? ` · ${fmt(shapes.length)} ${shapes.length === 1 ? 'shape' : 'shapes'} drawn on the map` : '')
        + (result.more ? ` · stopped at ${fmt(MAX_ROWS)} rows` : ''));
      ran(text);
      return { rows: result.rows.length, shapes: shapes?.length ?? 0 };
    } catch (error) {
      $('result').replaceChildren(h('p', { class: 'error' }, String(error.message ?? error)));
      say('The query failed', true);
      return { error: String(error.message ?? error) };
    }
  }
  $('console-run').addEventListener('click', () => execute());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); execute(); }
  });
  $('console-clear').addEventListener('click', () => { clear(); $('console-clear').hidden = true; });

  return {
    open,
    execute,
    /** Puts a query in the box without running it: a query from a link waits for a click. */
    offer(text, note) { open(); input.value = text; say(note); },
    examples,
  };
}
