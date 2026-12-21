// What the ski mode puts into the page (core/panel.js). Markup only: the modules of the
// views fill it and wire it up.
const AREAS = `<div id="area-list">
  <table id="areas" class="list">
    <thead><tr>
      <th data-sort="name" title="Sort by name">Area</th>
      <th data-sort="km" title="Kilometres of downhill runs">km</th>
      <th data-sort="snow_next_cm" title="Snow forecast for the top of the area over today and the next two days, in cm (Open-Meteo)">New snow</th>
      <th data-sort="snow_depth_cm" title="Snow depth in cm, measured at the nearest SLF station within 15 km">Depth</th>
    </tr></thead>
    <tbody></tbody>
  </table>
  <p class="note">Snow in cm: forecast for the next three days, and the depth measured nearby. An area that crosses the border is shown whole. Areas with less than 10 km of runs are found by the search.</p>
</div>

<div id="area-card" hidden>
  <h2><span id="area-name"></span><button id="area-close" type="button">All areas</button></h2>
  <div id="area-bar" class="split" role="img"></div>
  <dl id="area-facts"></dl>
  <h3>Freezing level over the next five days</h3>
  <p id="forecast-note" class="note"></p>
  <div id="frost-chart" class="chart"></div>
  <table id="forecast" class="days">
    <thead><tr><th>Day</th><th title="New snow at the top, cm">Snow</th><th title="Lowest and highest temperature at the top">Top °C</th><th title="Lowest and highest temperature at the base">Base °C</th><th title="Strongest gust at the top, km/h">Gusts</th></tr></thead>
    <tbody></tbody>
  </table>
  <details>
    <summary>Freezing level as a table</summary>
    <div class="scroll"><table id="frost-table"><thead><tr><th>Time</th><th>Freezing level</th><th>Top</th><th>Base</th></tr></thead><tbody></tbody></table></div>
  </details>
</div>`;

const RUNS = `<div id="run" hidden>
  <h2><span id="run-name"></span><button id="run-close" type="button" title="Close this run" aria-label="Close this run">×</button></h2>
  <dl id="run-facts"></dl>
  <p id="run-danger" class="danger" hidden></p>
  <div id="chart" class="chart"></div>
  <details>
    <summary>Elevation profile as a table</summary>
    <div class="scroll"><table id="profile-table"><thead><tr><th>Distance</th><th>Elevation</th><th>Gradient</th></tr></thead><tbody></tbody></table></div>
  </details>
</div>
<p id="run-hint" class="note">Click a run on the map for its length, gradient and elevation profile.</p>

<div class="field"><span id="colouring-label">Colour the runs by</span>
  <div id="colourings" class="segmented" role="radiogroup" aria-labelledby="colouring-label"></div>
</div>
<!-- The day and the time the sun colouring is for. -->
<div id="sun-controls" class="field" hidden>
  <span>Sun on</span>
  <div class="row">
    <input id="sun-date" type="date" aria-label="Day">
    <button id="sun-now" type="button" title="The time it is now; in the dark, the middle of today">Now</button>
  </div>
  <input id="sun-time" type="range" step="15" aria-label="Time of day, from sunrise to sunset">
  <output id="sun-said" for="sun-date sun-time"></output>
</div>
<h3>Runs in view</h3>
<table id="stats"><thead><tr></tr></thead><tbody></tbody><tfoot></tfoot></table>
<p class="note" id="colouring-note"></p>
<div class="field"><span id="presets-label">Show</span>
  <div id="presets" class="chips" role="group" aria-labelledby="presets-label"></div>
</div>`;

const ROUTE = `<p class="note">From one lift or run to another, through as many stops as you like. Lifts go up, runs go down; trains count as lifts.</p>
<ol id="stops"></ol>
<button id="add-stop" type="button" class="end"><b>A</b><span>Add a start</span></button>
<button id="from-here" type="button" hidden title="The lift or run nearest to you. Your position stays in this browser.">Start from where I am</button>
<label class="field"><span>I accept</span>
  <select id="tier"></select>
</label>
<div id="route-result" role="status"></div>
<p id="route-danger" class="danger" role="status" hidden></p>
<div id="route-bar" class="split" role="img" hidden></div>
<div id="route-chart" class="chart" hidden></div>
<div id="route-steps"></div>
<details id="route-note" class="note" hidden><summary>Times are rough, without queues or breaks.</summary><div>A lift is counted at its ride time, skiing at a steady 20 km/h.</div></details>
<div id="route-actions">
  <button id="route-gpx" type="button" hidden title="The route as a GPX track, for a watch or a map app">Download GPX</button>
  <button id="route-save" type="button" hidden title="Keeps this route on this device, to bring it back later">Save</button>
  <button id="route-clear" type="button" hidden>Clear the route</button>
</div>
<details id="saved" hidden><summary></summary><ul></ul></details>`;

export const VIEWS = [
  { key: 'areas', label: 'Ski areas', html: AREAS },
  { key: 'runs', label: 'Runs', html: RUNS },
  { key: 'route', label: 'Route', html: ROUTE },
];

export const LAYERS = `<label class="check"><input type="checkbox" id="layer-lifts" checked> Lifts</label>
<label class="check"><input type="checkbox" id="layer-snow" checked> New snow forecast (zoomed out)</label>
<label class="check"><input type="checkbox" id="layer-danger"> Avalanche danger</label>`;

// The key to the avalanche layer, on the map while that layer is on.
export const CARDS = `<div id="danger-key" class="map-card" hidden>
  <strong>Avalanche danger</strong>
  <ul id="danger-legend" class="legend"></ul>
  <p class="note" id="layers-note"></p>
  <p class="note">Not for decisions in avalanche terrain: read the <a href="https://www.slf.ch" target="_blank" rel="noopener">SLF bulletin</a> itself.</p>
</div>`;

export const CREDITS = `Data: <a href="https://openskimap.org">OpenSkiMap</a>, <a href="https://open-meteo.com/">Open-Meteo</a>,
<a href="https://www.slf.ch">SLF</a>. Licences: ⓘ on the map.`;
