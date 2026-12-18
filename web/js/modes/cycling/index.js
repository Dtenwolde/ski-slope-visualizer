// The cycling mode: SchweizMobil's signposted cycling routes ("Veloland"), national,
// regional and local. All of it is ../../kits/routes/; this file says what is particular
// to cycling.
import { routesMode } from '../../kits/routes/mode.js';

export default routesMode({
  id: 'cycling',
  title: 'Swiss cycling routes',
  routes: 'cycling routes',
  search: 'Search a route or a town',
  source: '<a href="https://www.schweizmobil.ch/en/cycling-in-switzerland" title="Signposted cycling routes">SchweizMobil</a>, '
    + '<a href="https://www.astra.admin.ch/" title="Federal Roads Office: the data set Veloland Schweiz, from data.geo.admin.ch">ASTRA</a>',
  credits: `Data: <a href="https://www.schweizmobil.ch/en/cycling-in-switzerland">SchweizMobil</a> and the Federal Roads Office
<a href="https://www.astra.admin.ch/">ASTRA</a>, <a href="https://open-meteo.com/">Open-Meteo</a>. Licences: ⓘ on the map.`,
  classes: ['national', 'regional', 'local'],
  technique: false,
  singleTrails: true,
  gradient: [3, 6, 9, 12],
  colouring: 'class',
  categories: null,
  tiers: null,
  loops: null,
  wider: null,
  trip: 'ride',
  moving: 'riding',
  speed: { flat_kmh: 18, climb_m_per_h: 600 },
  timed: false,
  caveat: '',
  creator: 'Swiss cycling routes',
  file: 'cycling',
  town: 'Andermatt',
});
