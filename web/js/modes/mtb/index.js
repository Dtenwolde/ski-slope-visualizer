// The mountain bike mode: SchweizMobil's signposted mountain bike routes
// ("Mountainbikeland"). All of it is ../../kits/routes/; this file says what is particular
// to mountain biking: routes are graded for skill too, most run one way only, and the
// hills are steeper.
import { routesMode } from '../../kits/routes/mode.js';

export default routesMode({
  id: 'mtb',
  title: 'Swiss mountain bike routes',
  routes: 'mountain bike routes',
  search: 'Search a route or a town',
  source: '<a href="https://www.schweizmobil.ch/en/mountainbiking-in-switzerland" title="Signposted mountain bike routes">SchweizMobil</a>, '
    + '<a href="https://www.astra.admin.ch/" title="Federal Roads Office: the data set Mountainbikeland Schweiz, from data.geo.admin.ch">ASTRA</a>',
  credits: `Data: <a href="https://www.schweizmobil.ch/en/mountainbiking-in-switzerland">SchweizMobil</a> and the Federal Roads Office
<a href="https://www.astra.admin.ch/">ASTRA</a>, <a href="https://open-meteo.com/">Open-Meteo</a>. Licences: ⓘ on the map.`,
  classes: ['national', 'regional', 'local'],
  technique: true,
  singleTrails: true,
  gradient: [5, 10, 15, 20],
  colouring: 'class',
  categories: null,
  tiers: null,
  loops: null,
  wider: null,
  trip: 'ride',
  moving: 'riding',
  speed: { flat_kmh: 12, climb_m_per_h: 500 },
  timed: false,
  caveat: '',
  creator: 'Swiss mountain bike routes',
  file: 'mtb',
  town: 'Davos',
});
