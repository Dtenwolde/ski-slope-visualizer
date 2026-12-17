// What on the map answers to the pointer in the ski mode (core/pointer.js).
import { fmt, metres } from '../../core/util.js';
import { map } from '../../core/map.js';
import { clock, sunShare, sunClass } from '../../core/sun.js';
import { state } from './state.js';
import { COLOURINGS } from './colourings.js';
import { classOf, runTitle, COMPASS } from './piste.js';
import { sunAt } from './runs.js';
import { showRun } from './run-card.js';
import { selectArea } from './areas.js';
import { addStop } from './route-view.js';

function describe(hit, point) {
  const p = hit.properties;
  switch (hit.layer.id) {
    case 'run-hit': {
      const about = [metres(p.length_m)];
      if (COLOURINGS[state.colouring].bySegment) {
        const around = [[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]];
        const stretch = map.queryRenderedFeatures(around, { layers: ['segments'] }).find((f) => f.properties.run_id === p.id)?.properties;
        if (stretch && state.colouring === 'sun') {
          const struck = classOf('sun', sunClass(sunShare(sunAt(), stretch.slope_pct, stretch.aspect_deg)));
          about.unshift(`${struck.label.toLowerCase()} here at ${clock(state.sun.minutes)}`);
        } else if (stretch) {
          about.unshift(`${fmt(stretch.slope_pct)} % over ${metres(stretch.length_m)} here`);
        }
      } else if (state.colouring === 'facing') {
        about.unshift(COMPASS[p.faces] ? `faces ${COMPASS[p.faces]}` : 'too short to tell which way it faces');
      } else {
        about.unshift(classOf(state.colouring, p[COLOURINGS[state.colouring].property]).label);
      }
      return [runTitle(p), about.join(', ')];
    }
    case 'snow':
      return [p.name, `${fmt(p.snow_next_cm, 1)} cm of new snow forecast at the top for the next three days, ${fmt(p.snow_past_cm, 1)} cm in the last three`];
    case 'danger':
      return [p.region, p.level ? `Avalanche danger level ${p.level} of 5, ${p.danger}` : 'No danger rating'];
    default:
      return ['', ''];
  }
}

export const pointer = {
  layers: ['snow', 'run-hit', 'danger'],
  passive: ['danger'],
  describe,
  open(hit) {
    if (hit.layer.id === 'run-hit') showRun(hit.properties);
    else if (hit.layer.id === 'snow') selectArea(hit.properties.id);
    else return false;
    return true;
  },
  picking: () => state.picking,
  pick: (lon, lat) => addStop(lon, lat),
};
