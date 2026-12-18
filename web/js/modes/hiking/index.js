// The hiking mode: SchweizMobil's numbered hiking routes ("Wanderland"), national,
// regional and local, and the barrier-free routes; and around them every signposted
// hiking trail of the country, from swisstopo (swissTLM3D Wanderwege). All of it is
// ../../kits/routes/; this file says what is particular to hiking: every route is
// signposted both ways, the file says how long each stage takes, going down takes time
// too, a trail has a category, and a hike is planned over every trail.
//
// The numbered routes are about a sixth of the trails (11,700 of 67,000 km, July 2026).
// The trails are read region by region as the map shows them (scripts/hiking/trails-*.sql).
import { routesMode } from '../../kits/routes/mode.js';

export default routesMode({
  id: 'hiking',
  title: 'Swiss hiking routes',
  routes: 'hiking routes',
  search: 'Search a route or a place',
  source: '<a href="https://www.schweizmobil.ch/en/hiking-in-switzerland" title="Signposted hiking routes">SchweizMobil</a>, '
    + '<a href="https://www.astra.admin.ch/" title="Federal Roads Office: the data set Wanderland Schweiz, from data.geo.admin.ch">ASTRA</a>',
  credits: `Data: <a href="https://www.schweizmobil.ch/en/hiking-in-switzerland">SchweizMobil</a> and the Federal Roads Office
<a href="https://www.astra.admin.ch/">ASTRA</a>, <a href="https://www.swisstopo.admin.ch/en/landscape-model-swisstlm3d">swisstopo</a>,
<a href="https://open-meteo.com/">Open-Meteo</a>. Licences: ⓘ on the map.`,
  classes: ['national', 'regional', 'local', 'handicap'],
  technique: true,
  singleTrails: false,
  gradient: [5, 10, 20, 30],
  colouring: 'trail',
  // As the trails are signposted. The numbers are the data's (scripts/hiking/trails-prepare.sql);
  // the colours are those of the signs, darkened to show on a light map, and tell apart
  // for colour-blind and normal vision (dataviz validator, every pair).
  categories: {
    label: 'Trail', head: 'Trail',
    note: 'As the trails are signposted: hiking trails in yellow, mountain trails in white-red-white, alpine trails in white-blue-white.',
    none: 'Not a signposted trail',
    classes: [
      { key: 1, label: 'Hiking trail', colour: '#e6a700' },
      { key: 2, label: 'Mountain trail', colour: '#d62f2f' },
      { key: 3, label: 'Alpine trail', colour: '#1f5fd0',
        caution: 'An alpine trail can cross scree, snowfields and short climbing passages: for experienced mountain hikers with the equipment for it.' },
    ],
  },
  // What a hiker accepts. Most hikes in the mountains are on mountain trails, and an alpine
  // trail is another matter: a hike takes one only where its hiker says so, or where there
  // is no other way, and then it says that it does.
  tiers: {
    usual: 'mountain',
    steps: [
      { key: 'hiking', upTo: 1, label: 'hiking trails only' },
      { key: 'mountain', upTo: 2, label: 'hiking and mountain trails', adds: 'mountain trails' },
      { key: 'alpine', upTo: 3, label: 'alpine trails too', adds: 'alpine trails' },
    ],
  },
  // Round trips from a start: a morning's walk to a long day's hike.
  loops: { hours: [1, 2, 3, 4, 5, 6, 8], usual: 3 },
  wider: {
    folder: 'trails',
    zoom: 11,
    piece: 100,
    one: 'signposted trail',
    over: 'every signposted hiking trail',
    // by the name of the data set: whose it is the base map says already, "© swisstopo", and the ⓘ says a name once
    source: '<a href="https://www.swisstopo.admin.ch/en/landscape-model-swisstlm3d" title="swisstopo\'s hiking trails, from data.geo.admin.ch">swissTLM3D</a>',
  },
  trip: 'hike',
  moving: 'walking',
  // Fitted to the times the file gives for its stages: within 3 % of them on average.
  speed: { flat_kmh: 4.75, climb_m_per_h: 600, descent_m_per_h: 1600 },
  timed: true,
  caveat: '',
  creator: 'Swiss hiking routes',
  file: 'hiking',
});
