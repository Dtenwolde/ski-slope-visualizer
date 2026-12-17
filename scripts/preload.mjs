// Keeps the list in web/index.html of the modules the page starts with: its own
// (js/main.js and what that imports) and the first mode's.
//
// The page has no bundler, so a browser learns of a module only when it has read the one
// that imports it: six rounds of requests before the last one is there, and the data
// files are not asked for until then. With the list it asks for all of them at once:
// where a request takes 300 ms to be answered, a return visit shows its first picture
// after 1.8 s and not 2.9 s.
//
//   node scripts/preload.mjs          rewrites the list (npm run preload)
//   node scripts/preload.mjs --check  says whether it is current, and fails if not
//
// Only the first mode's modules are in the list. With a second mode it wants one list
// per mode and a line of script in index.html to pick between them: as it is, another
// mode's modules would be found round by round, and the first mode's fetched for nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '../web');
const PAGE = join(web, 'index.html');
const OPEN = '<!-- preload -->', CLOSE = '<!-- /preload -->';

/** The files a module imports with `import … from`, `export … from` or `import '…'`. */
const importedBy = (file) =>
  [...readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\s[^'";]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm)]
    .map(([, from, bare]) => resolve(dirname(file), from ?? bare));

/** A module and everything it imports, directly or not. What is imported on demand is not followed. */
function graph(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const file of importedBy(entry)) graph(file, seen);
  return seen;
}

/** The modules the page starts with, as index.html names them: ['js/main.js', 'js/core/…', …]. */
export async function startsWith() {
  const { DEFAULT } = await import(join(web, 'js/modes.js'));
  const files = graph(join(web, 'js/main.js'));
  graph(join(web, 'js/modes', DEFAULT, 'index.js'), files);
  return [...files].map((file) => relative(web, file).replaceAll('\\', '/')).sort();
}

/** The list as it stands in index.html between its two marks, and as it should be. */
export async function lists() {
  const page = readFileSync(PAGE, 'utf8');
  const from = page.indexOf(OPEN), to = page.indexOf(CLOSE);
  if (from < 0 || to < from) throw new Error(`web/index.html has no ${OPEN} … ${CLOSE}`);
  const wanted = (await startsWith()).map((file) => `<link rel="modulepreload" href="${file}">`).join('\n');
  return { page, from: from + OPEN.length, to, found: page.slice(from + OPEN.length, to).trim(), wanted };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { page, from, to, found, wanted } = await lists();
  const count = wanted.split('\n').length;
  if (found === wanted) {
    console.log(`web/index.html lists the ${count} modules the page starts with`);
  } else if (process.argv.includes('--check')) {
    console.error('web/index.html does not list the modules the page starts with: npm run preload');
    process.exitCode = 1;
  } else {
    writeFileSync(PAGE, `${page.slice(0, from)}\n${wanted}\n${page.slice(to)}`);
    console.log(`web/index.html now lists the ${count} modules the page starts with`);
  }
}
