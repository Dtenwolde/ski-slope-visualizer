// How the page's code is put together: every import finds its file and the names it asks
// for, the shared part never names a mode, a kit names none either, and every mode offers
// what the page works with.
// The page has no build step that would notice a broken import; this does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lists } from '../../scripts/preload.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const js = join(root, 'web/js');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.js') ? [join(dir, entry.name)] : []);
const files = walk(js);
const source = new Map(files.map((file) => [file, readFileSync(file, 'utf8')]));
const name = (file) => relative(js, file);

/** The static imports of a file: [{ from, names }], and the files it imports on demand. */
function imports(text) {
  const found = [];
  for (const [, clause, from] of text.matchAll(/^import\s+([^'"]*?)\s*from\s*['"]([^'"]+)['"]/gm)) {
    const braces = /\{([^}]*)\}/s.exec(clause);
    const names = braces ? braces[1].split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter(Boolean) : [];
    found.push({ from, names, whole: /\*\s+as\s/.test(clause) });
  }
  const onDemand = [...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
  return { found, onDemand };
}
/** The names a file exports. */
function exportsOf(text) {
  const names = new Set();
  for (const [, declared] of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(declared);
  for (const [, list] of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of list.split(',')) names.add(part.trim().split(/\s+as\s+/).at(-1));
  }
  // `export const a = 1, b = 2;` on one line
  for (const [, line] of text.matchAll(/^export\s+const\s+([^;\n]+)/gm)) {
    for (const [, also] of line.matchAll(/,\s*([A-Za-z_$][\w$]*)\s*=/g)) names.add(also);
  }
  return names;
}
const isLocal = (from) => from.startsWith('.');

test('every import finds its file, and the names it asks for are exported there', () => {
  for (const [file, text] of source) {
    const { found, onDemand } = imports(text);
    for (const { from, names } of found.filter((entry) => isLocal(entry.from))) {
      const target = resolve(dirname(file), from);
      assert.ok(source.has(target), `${name(file)} imports ${from}, which is not there`);
      const offered = exportsOf(source.get(target));
      for (const wanted of names) assert.ok(offered.has(wanted), `${name(file)} imports ${wanted} from ${from}, which does not export it`);
    }
    for (const from of onDemand.filter(isLocal)) {
      assert.ok(source.has(resolve(dirname(file), from)), `${name(file)} imports ${from} on demand, which is not there`);
    }
  }
});

test('the shared part names no mode and no kit, a kit builds on the shared part alone, and a mode keeps to itself, the kits and the shared part', () => {
  for (const [file, text] of source) {
    const here = name(file);
    const targets = [...imports(text).found.map((entry) => entry.from), ...imports(text).onDemand]
      .filter(isLocal).map((from) => name(resolve(dirname(file), from)));
    const kit = /^kits\/([^/]+)\//.exec(here)?.[1];
    const mode = /^modes\/([^/]+)\//.exec(here)?.[1];
    for (const target of targets) {
      if (here.startsWith('core/')) assert.ok(target.startsWith('core/'), `${here} is shared and must not import ${target}`);
      if (kit) assert.ok(target.startsWith('core/') || target.startsWith(`kits/${kit}/`), `${here} is part of a kit and must not import ${target}`);
      if (mode) {
        assert.ok(target.startsWith('core/') || target.startsWith('kits/') || target.startsWith(`modes/${mode}/`), `${here} must not import ${target}`);
      }
      // the page opens the modes through the list in modes.js, on demand
      if (here === 'main.js') assert.ok(!/^(modes|kits)\//.test(target), `main.js must not import ${target} directly`);
    }
    if (here.startsWith('core/')) assert.doesNotMatch(text, /\b(modes|kits)\/[a-z]/, `${here} is shared and must not name a mode's or a kit's folder`);
    if (kit) assert.doesNotMatch(text, /\bmodes\/[a-z]/, `${here} is part of a kit and must not name a mode's folder`);
  }
});

const CONTRACT = ['id', 'title', 'markup', 'credits', 'examples', 'mount', 'first', 'rest', 'everything', 'sync', 'find', 'pointer', 'arrived', 'api'];
const MARKUP = ['search', 'views', 'layers', 'credits', 'tables'];

/**
 * What a mode's index.js exports by default, as text, and the name it gives itself. It is
 * written out there, `export default { … }`, with the name in state.js; or a kit makes
 * it, `export default make({ id: '…', … })`, out of an object the kit's function returns.
 */
function offeredBy(id) {
  const index = source.get(join(js, 'modes', id, 'index.js'));
  const literal = /export default \{([\s\S]*)\};?\s*$/.exec(index)?.[1];
  if (literal) {
    return { offered: literal, said: /export const ID = '([a-z0-9]+)'/.exec(source.get(join(js, 'modes', id, 'state.js')) ?? '')?.[1] };
  }
  const made = /export default ([A-Za-z_$][\w$]*)\(\{([\s\S]*)\}\);?\s*$/.exec(index);
  assert.ok(made, `modes/${id}/index.js ends with its default export: an object, or what a kit makes of one`);
  const [, maker, given] = made;
  const from = imports(index).found.find((entry) => entry.names.includes(maker))?.from;
  assert.ok(from, `modes/${id}/index.js imports ${maker}`);
  const kit = source.get(resolve(join(js, 'modes', id), from));
  const body = new RegExp(`export function ${maker}\\b[\\s\\S]*?\\n  return \\{\\n([\\s\\S]*?)\\n  \\};\\n\\}`).exec(kit)?.[1];
  assert.ok(body, `${from} has ${maker} return the mode as an object`);
  // the kit's function is indented one step further than a default export written out
  return { offered: body.replaceAll(/^ {2}/gm, ''), said: /^\s*id: '([a-z0-9]+)'/m.exec(given)?.[1] };
}

test('every mode in the list has a folder, and its index.js offers what the page works with', () => {
  const list = source.get(join(js, 'modes.js'));
  const listed = [...list.matchAll(/^\s+([a-z][a-z0-9]*):\s*\{\s*label:\s*'[^']+',\s*load:\s*\(\)\s*=>\s*import\('\.\/modes\/([a-z0-9]+)\/index\.js'\)/gm)];
  assert.ok(listed.length >= 1, 'modes.js lists at least one mode');
  const folders = readdirSync(join(js, 'modes'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.deepEqual(listed.map(([, id]) => id).sort(), folders.sort(), 'the list in modes.js and the folders under js/modes/ are the same');
  for (const [, id, folder] of listed) {
    assert.equal(folder, id, `the mode ${id} lives in a folder of its own name`);
    const { offered, said } = offeredBy(id);
    for (const key of CONTRACT) assert.match(offered, new RegExp(`^\\s{2}${key}\\b`, 'm'), `the mode ${id} offers ${key}`);
    for (const key of MARKUP) assert.match(offered, new RegExp(`^\\s{4}${key}\\b`, 'm'), `the mode ${id} has markup.${key}`);
    // its name is the same everywhere: in the list, in its folder, in what it says of itself, and in its build
    assert.equal(said, id, `the mode ${id} calls itself by that name`);
    assert.ok(existsSync(join(root, 'scripts', id)), `the mode ${id} has its build in scripts/${id}/`);
  }
});

test('index.html asks at once for the modules the page starts with: its own and those of the mode it opens in, and no others', async () => {
  const { found, wanted, modules } = await lists();
  assert.equal(found, wanted, 'the list in web/index.html is not current: npm run preload');
  const all = new Set(files.map((file) => name(file)));
  for (const [id, needed] of Object.entries(modules.modes)) {
    assert.ok(needed.includes(`modes/${id}/index.js`), `the list of the mode ${id} has its index.js`);
    for (const file of needed) assert.ok(all.has(file), `the list of the mode ${id} names ${file}, which is not there`);
    for (const file of needed) assert.ok(!/^modes\//.test(file) || file.startsWith(`modes/${id}/`), `the list of the mode ${id} names another mode's ${file}`);
  }
});
