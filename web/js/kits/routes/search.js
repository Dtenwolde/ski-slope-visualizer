// What the search box finds in a mode of signposted routes: routes by name or number, and
// the places that stages begin and end at (core/search.js).
import { h, fmt } from '../../core/util.js';
import { sql } from '../../core/db.js';
import { map } from '../../core/map.js';
import { config } from './config.js';
import { late } from './tables.js';
import { classNamed, classTitle } from './classes.js';
import { classOf } from './colourings.js';
import { showRoute } from './routes-view.js';

export async function find(text) {
  await late.places.need();
  const pattern = `%${text}%`;
  const [routes, places] = await Promise.all([
    sql(`SELECT id, name, class, km FROM route
         WHERE name ILIKE ? OR id::VARCHAR = ? OR from_place ILIKE ? OR to_place ILIKE ?
         ORDER BY (id::VARCHAR = ?) DESC, (name ILIKE ?) DESC, id LIMIT 8`, [pattern, text, pattern, pattern, text, pattern]),
    sql('SELECT name, lon, lat, ele_m, stages FROM place WHERE name ILIKE ? ORDER BY stages DESC, name LIMIT 5', [pattern]),
  ]);
  const key = (route) => h('span', { class: 'key', style: `border-top-color: ${classOf('class', classNamed(route.class)?.number).colour}` });
  return {
    found: [
      ...routes.map((r) => ({ title: [key(r), `${r.id} ${r.name}`], about: `${classTitle(r.class)}, ${fmt(r.km)} km`, open: () => showRoute(r.id) })),
      ...places.map((p) => ({ title: p.name, about: `${fmt(p.ele_m)} m, ${p.stages} ${p.stages === 1 ? 'stage' : 'stages'}`,
        open: () => map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 11.5) }) })),
    ],
    none: `No ${config.routes.replace(/s$/, '')} or place with that name.`,
  };
}
