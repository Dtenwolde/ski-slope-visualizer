// The ski mode: runs, lifts and ski areas, the weather on them, and routes from lift to
// lift. What a mode has to offer the page is listed in ../../modes.js.
import { $, h, when, swissTime } from '../../core/util.js';
import { plainSql, aheadOf } from '../../core/db.js';
import { setData, setVisible } from '../../core/map.js';
import { status, say, fact, firstLine } from '../../core/status.js';
import { showView, onView } from '../../core/panel.js';
import { initial, cameraGiven } from '../../core/url.js';
import { swissClock } from '../../core/sun.js';
import { ID, state, sync } from './state.js';
import { loadTables, late, fetchRest, arrived } from './tables.js';
import { addLayers } from './layers.js';
import { COLOURINGS } from './colourings.js';
import { DANGER } from './danger.js';
import { loadOverview, loadBulletin, markDanger } from './weather.js';
import { wireRuns, drawLifts, refresh, applyWhere, setColouring, setSun } from './runs.js';
import { wireRunCard, showRun, showRunById, closeRun, drawRunDanger } from './run-card.js';
import { wireAreas, drawAreas, drawSnowCircles, selectArea, closeArea } from './areas.js';
import { wireRoute, setPicking, startGraph, restoreRoute, updateRoute, shownRoute,
  addStop, placeStop, removeStop, moveStop, clearRoute, startFromHere, gpx } from './route-view.js';
import { EXAMPLES } from './examples.js';
import { find } from './search.js';
import { pointer } from './pointer.js';
import { VIEWS, LAYERS, CARDS, CREDITS } from './panel.js';

// The checkboxes behind "Layers", and the layers on the map that each one shows and hides.
const TOGGLES = { lifts: ['lift-casing', 'lifts'], snow: ['snow'], danger: ['danger', 'danger-edge'] };

function wireLayers() {
  $('danger-legend').replaceChildren(...DANGER.map((d) =>
    h('li', { title: d.name }, h('span', { class: 'swatch', style: `background: ${d.colour}` }), String(d.level), h('span', { class: 'name' }, ` · ${d.name}`))));
  for (const [key, ids] of Object.entries(TOGGLES)) {
    const box = $(`layer-${key}`);
    box.checked = state.layers[key];
    box.addEventListener('change', () => {
      state.layers[key] = box.checked;
      setVisible(ids, box.checked);
      if (key === 'danger') $('danger-key').hidden = !box.checked;    // its key, while it is on
      sync();
    });
  }
}

function mount() {
  wireRuns();
  wireRunCard();
  wireAreas();
  wireRoute();
  wireLayers();
  onView((key, { byHand }) => {
    state.view = key;
    if (key !== 'route' && state.picking) setPicking(false);   // a click on the map means a run again
    // On the route tab with no route yet, the next clicks on the map set its two ends.
    if (byHand && key === 'route' && state.stops.length < 2) setPicking(true);
    sync();
  });
}

/** Brings back what the address carries. The route follows later, once lifts and runs are linked up. */
async function restore() {
  if (initial.layers) {
    for (const key of Object.keys(state.layers)) {
      const box = $(`layer-${key}`);
      if (box.checked !== initial.layers.split(',').includes(key)) box.click();
    }
  }
  if (initial.where) await applyWhere(initial.where);
  const sunGiven = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)$/.exec(initial.sun ?? '');
  if (sunGiven && !Number.isNaN(Date.parse(sunGiven[1]))) state.sun = { date: sunGiven[1], minutes: Number(sunGiven[2]) * 60 + Number(sunGiven[3]) };
  // "mode" is what the address called the colouring before the page had modes
  const colouring = initial.colour ?? initial.mode;
  if (COLOURINGS[colouring] && colouring !== state.colouring) await setColouring(colouring);
  if (initial.area) await selectArea(initial.area, { fly: !cameraGiven });
  if (initial.run) await showRunById(initial.run, { fit: !cameraGiven && !initial.area });
  showView(initial.tab);          // the tab the link was made on, if it says
}

async function read() {
  status('Reading the runs, lifts and ski areas…');
  await loadTables();
}

async function first() {
  addLayers();
  // The depths are a snapshot from the day the data was built: say which day.
  const [snow] = await plainSql("SELECT strftime(max(snow_measured_on), '%-d %B %Y') AS day FROM ski_areas");
  if (snow.day) $('areas').tHead.rows[0].cells[3].title += `, on ${snow.day}`;
  await Promise.all([drawLifts(), drawAreas(), refresh()]);
  await restore();
}

async function startWeather() {
  try {
    const overview = await loadOverview();
    fact('weather', `forecast for ${overview.areas} ski areas as of ${when(overview.at, { hour: '2-digit', minute: '2-digit' })}`);
    await Promise.all([drawAreas(), drawSnowCircles()]);
    await refresh();                       // the runs now know where they lie against 0 °C
    // Without a connection the forecast is the last one this device was given: say how old it is.
    const now = swissClock(), age = (Date.parse(`${now.date}T00:00Z`) - Date.parse(`${overview.at}Z`)) / 60_000 + now.minutes;
    say('weather', age > 180
      ? `The forecast is from ${when(overview.at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: no newer one could be fetched.`
      : '');
  } catch (error) {
    say('weather', `No forecast: ${firstLine(error)}`, true);
  }
  try {
    const bulletin = await loadBulletin();
    setData('danger', bulletin.collection);
    // the itineraries now know their danger level: on the card that is open, on the route that is shown
    await drawRunDanger();
    if (shownRoute()?.parts.some((part) => part.found && part.hops.some((hop) => hop.colour === 'yellow'))) await updateRoute();
    $('layers-note').textContent = bulletin.until
      ? `SLF bulletin, valid until ${swissTime(bulletin.until, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.`
      : 'SLF bulletin.';
    fact('bulletin', `avalanche bulletin for ${bulletin.regions} regions`);
  } catch (error) {
    $('layers-note').textContent = `No avalanche bulletin: ${firstLine(error)}`;
  }
}

// None of this is needed for the first picture, so it comes after it. The files are all
// asked for at once, and the tables made of them one after the other: a link with a
// route in it gets the places first, any other the tables a click is likeliest to need.
async function rest() {
  aheadOf('json', 'duckpgq');              // the forecast is read as JSON, the graph is DuckPGQ's
  fetchRest();
  const linkUp = () => startGraph().then(restoreRoute);
  const tables = () => late.everything.start().catch((error) => say('data', `Not everything could be read: ${firstLine(error)}`, true));
  const routeFirst = Boolean(initial.stops ?? initial.from);
  await Promise.all([routeFirst ? linkUp().then(tables) : tables().then(linkUp), startWeather()]);
}

export default {
  id: ID,
  title: 'Swiss ski runs',
  markup: {
    search: 'Search a ski area or a run',
    views: VIEWS,
    layers: LAYERS,
    cards: CARDS,
    credits: CREDITS,
    tables: 'Tables: runs, lifts, ski_areas, run_profile, run_segments, node, hop, area_weather, avalanche, snow_station; property graph: ski.',
  },
  credits: [
    '<a href="https://open-meteo.com/" title="Forecast">Open-Meteo</a> (CC BY 4.0)',
    '<a href="https://www.slf.ch" title="Avalanche bulletin and measured snow depths: WSL Institute for Snow and Avalanche Research SLF">SLF</a> (CC BY 4.0)',
  ],
  winter: true,
  examples: EXAMPLES,
  mount,
  read,
  first,
  rest,
  everything: () => late.everything.need(),
  sync,
  find,
  pointer,
  arrived,
  api: { state, markDanger, showRun, showRunById, closeRun, selectArea, closeArea, setColouring, setSun, applyWhere,
    addStop, placeStop, removeStop, moveStop, updateRoute, clearRoute, startFromHere, gpx },
};
