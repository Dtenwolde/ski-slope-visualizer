// What a mode of signposted routes puts into the page (core/panel.js). Markup only: the
// modules of the views fill it and wire it up. The plan view carries the ids that
// core/stops.js works with.
import { config } from './config.js';

const gradeHeads = () => `<th data-sort="fitness" title="How fit one has to be: easy, medium or hard">Fitness</th>${
  config.technique ? '<th data-sort="technique" title="How much skill it takes: easy, medium or hard">Skill</th>' : ''}`;

const routes = () => `<p id="map-keys" class="keys" hidden></p>
<div id="route-list">
  <div class="field"><span id="shows-label">Show</span>
    <div id="shows" class="chips" role="group" aria-labelledby="shows-label"></div>
  </div>
  <table id="routes" class="list">
    <thead><tr>
      <th data-sort="id" title="Sort by number">Nr</th>
      <th data-sort="name" class="name" title="Sort by name">Route</th>
      <th data-sort="km" title="Length in kilometres">km</th>
      <th data-sort="ascent_m" title="Metres of climbing from start to end">Climb</th>
      ${gradeHeads()}
    </tr></thead>
    <tbody></tbody>
  </table>
  <p class="note"><span id="routes-count"></span> Climb in metres, in the direction the route is described. Click a route for its stages, its heights and the weather along it.</p>
</div>

<div id="card" hidden>
  <h2><span id="card-name"></span><button id="card-close" type="button">All routes</button></h2>
  <p id="card-way" class="lead"></p>
  <div id="card-ways" class="segmented" role="radiogroup" aria-label="Direction" hidden>
    <button type="button" role="radio" data-way="out" aria-checked="true">Way out</button>
    <button type="button" role="radio" data-way="back" aria-checked="false">Way back</button>
  </div>
  <p id="card-status" class="note" role="status" hidden></p>
  <dl id="card-facts"></dl>
  <div id="card-stages-box" hidden>
    <h3>Stages</h3>
    <table id="card-stages" class="list">
      <thead><tr><th class="name">Stage</th><th>km</th><th title="Metres of climbing">Up</th><th title="Metres of descent">Down</th>${
        config.timed ? `<th title="Hours of ${config.moving} without breaks, as SchweizMobil gives them">Time</th>` : ''}${
        gradeHeads().replaceAll(/ data-sort="\w+"/g, '')}</tr></thead>
      <tbody></tbody>
    </table>
    <p class="note">Click a stage for its heights, its forecast and its GPX file; click it again for the whole route.</p>
  </div>
  <h3>Heights and surface</h3>
  <p id="card-shown" class="note" hidden></p>
  <div id="card-bar" class="split" role="img"></div>
  <p id="card-keys" class="keys"></p>
  <div id="card-chart" class="chart"></div>
  <p id="card-loop" class="note" hidden>A round trip: shown from the town it is named after where that lies on it, else from its lowest point.</p>
  <h3>Weather</h3>
  <p id="outlook-note" class="note"></p>
  <table id="outlook" hidden>
    <thead><tr><th>Day</th><th>Sky</th><th title="Rain or snow over the day in mm, at the wetter of the two places">mm</th><th title="Lowest and highest temperature at the start">Start</th><th title="Lowest and highest temperature at the highest point">Top</th><th title="Strongest gust of the day at either place, km/h">Gusts</th></tr></thead>
    <tbody></tbody>
  </table>
  <div id="card-transit" class="transit" hidden></div>
  <div id="card-actions" class="actions">
    <button id="card-gpx" type="button" hidden title="As a GPX track, for a GPS device or a map app">Download GPX</button>
  </div>
</div>`;

const network = () => `<div class="field"><span id="colouring-label">Colour the network by</span>
  <div id="colourings" class="segmented" role="radiogroup" aria-labelledby="colouring-label"></div>
</div>
<h3>Network in view</h3>
${config.wider ? '<p class="note" id="stats-of"></p>' : ''}
<table id="stats"><thead><tr></tr></thead><tbody></tbody><tfoot></tfoot></table>
<p class="note" id="colouring-note"></p>
<p class="note">Click a stretch on the map for the route on it. Where routes share a stretch, click again for the next one.</p>`;

const plan = () => `<p class="note">${config.wider
  ? `From one point to another, through as many stops as you like, over ${config.wider.over}: along the numbered routes and away from them.`
  : 'From one point on the network to another, through as many stops as you like, along the routes as they are signposted.'}${
  config.caveat ? ` ${config.caveat}` : ''}</p>
<ol id="stops"></ol>
<button id="add-stop" type="button" class="end"><b>A</b><span>Add a start</span></button>
<button id="from-here" type="button" hidden title="The point on the network nearest to you. Your position stays in this browser.">Start from where I am</button>
${config.tiers ? '<label class="field"><span>I accept</span>\n  <select id="tier"></select>\n</label>' : ''}
${config.loops ? `<div id="loop" class="field" hidden><span id="loop-label"></span>
  <div class="pair"><select id="loop-hours" aria-labelledby="loop-label"></select><button id="loop-find" type="button">Find round trips</button></div>
</div>
<div id="loop-nav" class="pager" hidden>
  <button id="loop-before" type="button" title="The round trip before this one" aria-label="The round trip before this one">‹</button>
  <span id="loop-which" role="status"></span>
  <button id="loop-next" type="button" title="The next round trip" aria-label="The next round trip">›</button>
</div>` : ''}
<div id="route-result" role="status"></div>
<div id="route-bar" class="split" role="img" hidden></div>
<p id="route-keys" class="keys" hidden></p>
${config.categories ? '<div id="route-cats" class="split" role="img" hidden></div>\n<p id="route-cat-keys" class="keys" hidden></p>\n<p id="route-caution" class="danger" hidden></p>' : ''}
<div id="route-chart" class="chart" hidden></div>
<div id="route-steps"></div>
<p id="route-note" class="note" hidden></p>
<div id="route-transit" class="transit" hidden></div>
<div id="route-actions" class="actions">
  <button id="route-gpx" type="button" hidden title="The ${config.trip} as a GPX track, for a GPS device or a map app">Download GPX</button>
  <button id="route-save" type="button" hidden title="Keeps this ${config.trip} on this device, to bring it back later">Save</button>
  <button id="route-clear" type="button" hidden>Clear the ${config.trip}</button>
</div>
<details id="saved" hidden><summary></summary><ul></ul></details>`;

export const views = () => [
  { key: 'routes', label: 'Routes', html: routes() },
  { key: 'network', label: 'Network', html: network() },
  { key: 'plan', label: 'Plan', html: plan() },
];

export const LAYERS = '<label class="check"><input type="checkbox" id="layer-places" checked> Places where stages begin and end</label>';

/** What the SQL console says there is to ask. */
export const tables = () => config.wider
  ? 'Tables: route, stage, stage_edge, edge, piece, profile, junction, place; of the wider network trail_cell, trail_link, and of the regions read so far trail, trail_piece; stop, unit; transit_stop once public transport has been shown; views: route_shape, trail_profile; property graph: net, over the wider network.'
  : 'Tables: route, stage, stage_edge, edge, piece, profile, junction, place, stop, unit; transit_stop once public transport has been shown; view: route_shape; property graph: net.';
