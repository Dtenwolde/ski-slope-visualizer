// Keeps the list in web/index.html of the modules the page starts with: its own
// (js/main.js and what that imports) and those of the mode it opens in.
//
// The page has no bundler, so a browser learns of a module only when it has read the one
// that imports it: six rounds of requests before the last one is there, and the data
// files are not asked for until then. With the list it asks for all of them at once:
// where a request takes 300 ms to be answered, a return visit shows its first picture
// after 1.8 s and not 2.9 s.
//
// The page's own modules are plain <link rel="modulepreload"> elements. Which mode it
// opens in is in the address, so a line of script picks that mode's list out of one per
// mode and adds its links: the modules of the other modes are not fetched.
//
//   node scripts/preload.mjs          rewrites the list (npm run preload)
//   node scripts/preload.mjs --check  says whether it is current, and fails if not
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

const named = (files, from) => [...files].map((file) => relative(from, file).replaceAll('\\', '/')).sort();

/**
 * The modules the page starts with: { page, modes }. `page` is what every mode needs, as
 * index.html names them: ['js/main.js', 'js/core/…', …]. `modes` has for each mode what
 * it needs on top of that, from js/: { ski: ['core/chart.js', 'modes/ski/index.js', …], … },
 * the first mode first.
 */
export async function startsWith() {
  const { MODES } = await import(join(web, 'js/modes.js'));
  const page = graph(join(web, 'js/main.js'));
  const modes = {};
  for (const id of Object.keys(MODES)) {
    const all = graph(join(web, 'js/modes', id, 'index.js'));
    modes[id] = named([...all].filter((file) => !page.has(file)), join(web, 'js'));
  }
  return { page: named(page, web), modes };
}

/** What stands between the two marks in index.html: the page's links, and the script that adds the mode's. */
function block({ page, modes }) {
  return [
    ...page.map((file) => `<link rel="modulepreload" href="${file}">`),
    '<script>',
    '// The modules of the mode the address asks for; of the first mode if it asks for none, as js/modes.js has it.',
    '(() => {',
    `  const modules = ${JSON.stringify(modes)};`,
    '  const asked = /(?:^#|&)mode=([^&]*)/.exec(location.hash)?.[1];',
    '  for (const file of Object.hasOwn(modules, asked ?? \'\') ? modules[asked] : Object.values(modules)[0]) {',
    '    document.head.append(Object.assign(document.createElement(\'link\'), { rel: \'modulepreload\', href: `js/${file}` }));',
    '  }',
    '})();',
    '</script>',
  ].join('\n');
}

/** The list as it stands in index.html between its two marks, and as it should be. */
export async function lists() {
  const page = readFileSync(PAGE, 'utf8');
  const from = page.indexOf(OPEN), to = page.indexOf(CLOSE);
  if (from < 0 || to < from) throw new Error(`web/index.html has no ${OPEN} … ${CLOSE}`);
  const modules = await startsWith();
  return { page, from: from + OPEN.length, to, found: page.slice(from + OPEN.length, to).trim(), wanted: block(modules), modules };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { page, from, to, found, wanted, modules } = await lists();
  const counts = `${modules.page.length} modules of the page, and ${Object.entries(modules.modes).map(([id, files]) => `${files.length} of ${id}`).join(', ')}`;
  if (found === wanted) {
    console.log(`web/index.html lists the modules the page starts with: ${counts}`);
  } else if (process.argv.includes('--check')) {
    console.error('web/index.html does not list the modules the page starts with: npm run preload');
    process.exitCode = 1;
  } else {
    writeFileSync(PAGE, `${page.slice(0, from)}\n${wanted}\n${page.slice(to)}`);
    console.log(`web/index.html now lists the modules the page starts with: ${counts}`);
  }
}
