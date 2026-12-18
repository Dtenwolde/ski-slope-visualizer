// The modes of the page: what the map is for. One is open at a time. The address says
// which (mode=…); without that, or with a name that is none of them, it is the first.
//
// A mode's code is fetched only when it is opened. Its module's default export is what
// the page works with (main.js, core/panel.js, core/pointer.js, core/search.js):
//
//   id          its name here, in the address and of its folder under data/
//   title       the page's title and heading
//   markup      what it puts into the page, written by hand, no data in it:
//                 search    the search box's placeholder
//                 views     [{ key, label, html }], one tab each; the first is shown at the start
//                 layers    the checkboxes behind "Layers"
//                 cards     what it lays over the map, such as a key to a layer (optional)
//                 credits   the panel's last line: where the data comes from
//                 tables    the tables it makes, for the SQL console's placeholder
//   credits     for the map's ⓘ: what it fetches besides the shapes on the map
//   winter      true where the national map is to be the winter edition, with ski routes (optional)
//   examples    [{ label, text }] for the SQL console; text is SQL, or an async function that returns some
//   mount()     the markup is in the page: wire it up. Nothing can be queried yet.
//   read()      the engine is ready, the map perhaps not yet: read the tables the first
//               picture is drawn from. The spatial extension is not loaded yet: plainSql()
//   first()     the map is ready too, and read() is done: draw the first picture, and bring
//               back what the address carries. What the picture itself takes is asked with
//               plainSql() (core/db.js), so that it does not wait for the spatial extension
//   rest()      everything that can wait until after the first picture
//   everything()  resolves once every table is there: a query in the console may be about any
//   sync()      writes what the page shows into the address (core/url.js)
//   find(text)  for the search box, see core/search.js
//   pointer     what on the map answers to the pointer, see core/pointer.js
//   arrived     how each of its data files came, see core/files.js
//   keepArea(box)  only where the mode reads some of its data region by region: has the
//               browser keep what there is of it for a box, [[west, south], [east, north]],
//               for whoever keeps that area for use without a connection (core/keep.js).
//               Resolves once it is kept, rejects if it cannot be had (optional)
//   api         what it adds to window.skiApp, for the browser's console and the walk-throughs
//
// To add a mode: a folder js/modes/<id>/ whose index.js exports such an object, a line
// here, and a build that writes data/<id>/ (scripts/<id>/). core/ never names a mode.
//
// Modes of one kind share their code in js/kits/<kind>/: the cycling, the mountain bike
// and the hiking mode are all kits/routes/ with a few words of their own. A kit builds on core/
// and on nothing else, and names no mode.
export const MODES = {
  ski: { label: 'Ski', load: () => import('./modes/ski/index.js') },
  cycling: { label: 'Cycling', load: () => import('./modes/cycling/index.js') },
  mtb: { label: 'Mountain bike', load: () => import('./modes/mtb/index.js') },
  hiking: { label: 'Hiking', load: () => import('./modes/hiking/index.js') },
};

export const DEFAULT = Object.keys(MODES)[0];

/** The mode an address asks for, if it is one; else the default. */
export const chosen = (asked) => Object.hasOwn(MODES, asked ?? '') ? asked : DEFAULT;
