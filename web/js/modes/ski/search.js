// What the search box finds in the ski mode: ski areas and downhill runs, by name (core/search.js).
import { h, fmt, metres } from '../../core/util.js';
import { sql } from '../../core/db.js';
import { classOf } from './piste.js';
import { selectArea } from './areas.js';
import { showRunById } from './run-card.js';

export async function find(text) {
  const pattern = `%${text}%`;
  const [areas, runs] = await Promise.all([
    sql(`SELECT id, name, canton, downhill_km FROM ski_areas
         WHERE name ILIKE ? AND downhill_km > 0 ORDER BY downhill_km DESC LIMIT 5`, [pattern]),
    sql(`SELECT id, name, colour, coalesce(ski_area, canton) AS at, length_m FROM runs
         WHERE downhill AND name ILIKE ? ORDER BY length_m DESC LIMIT 8`, [pattern]),
  ]);
  const key = (run) => h('span', { class: run.colour === 'yellow' ? 'key dashed' : 'key', style: `border-top-color: ${classOf('difficulty', run.colour).colour}` });
  return {
    found: [
      ...areas.map((a) => ({ title: a.name, about: `ski area, ${a.canton ?? ''} ${fmt(a.downhill_km)} km`, open: () => selectArea(a.id) })),
      ...runs.map((r) => ({ title: [key(r), r.name], about: `${r.at ?? ''} ${metres(r.length_m)}`, open: () => showRunById(r.id) })),
    ],
    none: 'No ski area or run with that name.',
  };
}
