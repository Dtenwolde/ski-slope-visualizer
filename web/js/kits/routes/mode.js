// A mode of signposted routes: a network of them on the map, each with its stages, and
// rides or hikes planned over it. The cycling, the mountain bike and the hiking mode are
// this, with different data and different words (config.js). What a mode has to offer the
// page is listed in ../../modes.js.
import { $, points } from '../../core/util.js';
import { sql, aheadOf } from '../../core/db.js';
import { setData, setVisible } from '../../core/map.js';
import { status, say, firstLine } from '../../core/status.js';
import { showView, onView } from '../../core/panel.js';
import { initial, cameraGiven } from '../../core/url.js';
import { config, configure, usualTier } from './config.js';
import { state, sync } from './state.js';
import { openData, loadTables, late, fetchRest } from './tables.js';
import { addLayers } from './layers.js';
import { colourings } from './colourings.js';
import { wireNetwork, refresh, setColouring, setShow, shows } from './network.js';
import { wireRoutes, drawRoutes, showRoute, closeRoute, pickStage, setWay, cardGpx } from './routes-view.js';
import { wirePlan, setPicking, startGraph, restorePlan, updatePlan, shownPlan, setTier, findRounds, turnRound,
  addStop, placeStop, removeStop, moveStop, clearPlan, startFromHere, gpx } from './plan.js';
import { examples } from './examples.js';
import { find } from './search.js';
import { pointer } from './pointer.js';
import { views, LAYERS, tables } from './panel.js';
import { openWider, needCells, keepCells } from './wider.js';
import { readyGraph } from './routing.js';

// The checkboxes behind "Layers", and the layers on the map that each one shows and hides.
const TOGGLES = { places: ['places'] };

function wireLayers() {
  for (const [key, ids] of Object.entries(TOGGLES)) {
    const box = $(`layer-${key}`);
    box.checked = state.layers[key];
    box.addEventListener('change', () => {
      state.layers[key] = box.checked;
      setVisible(ids, box.checked);
      sync();
    });
  }
}

function mount() {
  wireRoutes();
  wireNetwork();
  wirePlan();
  wireLayers();
  onView((key, { byHand }) => {
    state.view = key;
    if (key !== 'plan' && state.picking) setPicking(false);   // a click on the map means a route again
    if (key === 'plan') startGraph();                          // a wider network is linked up only now
    // On the plan tab with nothing planned yet, the next clicks on the map set the two ends.
    if (byHand && key === 'plan' && state.stops.length < 2) setPicking(true);
    sync();
  });
}

/** Brings back what the address carries. What was planned follows later, once the network is linked up. */
async function restore() {
  if (initial.layers) {
    for (const key of Object.keys(state.layers)) {
      const box = $(`layer-${key}`);
      if (box.checked !== initial.layers.split(',').includes(key)) box.click();
    }
  }
  if (shows().some((show) => show.key === initial.show) && initial.show !== state.show) {
    await setShow(initial.show);
    await drawRoutes();
  }
  if (colourings()[initial.colour] && initial.colour !== state.colouring) await setColouring(initial.colour);
  if (initial.route) {
    const stage = /^\d+$/.test(initial.stage ?? '') ? Number(initial.stage) : null;
    await showRoute(initial.route, { fit: !cameraGiven, stage, back: initial.way === 'back' });
  }
  showView(initial.tab);          // the tab the link was made on, if it says
}

async function read() {
  status('Reading the routes…');
  await loadTables();
}

async function first() {
  addLayers();
  await Promise.all([drawRoutes(), refresh()]);
  await restore();
}

/** The places that stages begin and end at, as dots on the map. */
async function drawPlaces() {
  await late.places.start();
  setData('places', points(await sql('SELECT name, ele_m, stages, lon, lat FROM place')));
}

// None of this is needed for the first picture, so it comes after it. The files are all
// asked for at once, and the tables made of them one after the other: a link with
// stops in it gets the graph first, any other the tables a click is likeliest to need.
// The graph of a wider network is of the whole country: that one is made when someone
// turns to planning (mount), and not for a visitor who only looks. What it is made of is
// fetched all the same, and so kept by the browser: planning then works without a connection.
async function rest() {
  aheadOf('duckpgq');                      // what finds a way over the network
  fetchRest();
  const readRest = () => late.everything.start().catch((error) => say('data', `Not everything could be read: ${firstLine(error)}`, true));
  const linkUp = () => startGraph().then(restorePlan);
  if (config.wider) await needCells().catch(() => {});     // whoever zooms in hears of it
  if (initial.stops) await linkUp().then(readRest);
  else if (config.wider) await readRest().then(readyGraph).catch(() => {});      // whoever plans hears of it
  else await readRest().then(linkUp);
  await drawPlaces().catch((error) => say('data', `No places on the map: ${firstLine(error)}`, true));
}

/**
 * The mode's entry for ../../modes.js, out of what tells it from the other modes of its
 * kind (config.js lists the keys).
 */
export function routesMode(values) {
  configure(values);
  state.colouring = config.colouring;
  state.tier = usualTier();
  const arrived = openData();
  if (config.wider) openWider(arrived);          // its files are counted with the mode's own
  return {
    id: config.id,
    title: config.title,
    markup: {
      search: config.search,
      views: views(),
      layers: LAYERS,
      credits: config.credits,
      tables: tables(),
    },
    credits: ['<a href="https://open-meteo.com/" title="Forecast">Open-Meteo</a> (CC BY 4.0)',
      '<a href="https://www.bav.admin.ch/" title="Stops of public transport">Federal Office of Transport</a>'],
    examples: examples(),
    mount,
    read,
    first,
    rest,
    // a query in the console may be about any table, and about the graph
    everything: async () => { await late.everything.need(); if (config.wider) await needCells(); await startGraph(); },
    sync,
    find,
    pointer,
    arrived,
    keepArea: config.wider ? keepCells : undefined,     // its regions, for an area that is kept (core/keep.js)
    api: { state, showRoute, closeRoute, pickStage, setWay, cardGpx, setColouring, setShow,
      addStop, placeStop, removeStop, moveStop, updatePlan, clearPlan, startFromHere, gpx, shownPlan, setTier, findRounds, turnRound },
  };
}
