// Small things about runs that several parts of the ski mode share.
import { h, fmt } from '../../core/util.js';
import { COLOURINGS, ink } from './colourings.js';

/** What to call a run: its name, else its number, else where it leads (see scripts/ski/derive.sql). */
export const runTitle = (run) => run.name
  || (run.ref ? `Piste ${run.ref}` : run.described ? `Unnamed run ${run.described}` : 'Unnamed run');

export const COMPASS = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
export const compass = (bearing) => Object.values(COMPASS)[Math.round(bearing / 45) % 8];

/** The class of a colouring that a key belongs to; its last class for a key it does not know. */
export const classOf = (colouring, key) => COLOURINGS[colouring].classes.find((c) => c.key === key) ?? COLOURINGS[colouring].classes.at(-1);

/** Kilometres by piste colour as one bar: [[colour, km]]. */
export function pisteBar(box, parts) {
  box.replaceChildren(...parts.map(([colour, km]) => h('span', { style: `flex: ${km}; background: ${ink(colour)}` })));
  box.setAttribute('aria-label', parts.map(([colour, km]) => `${fmt(km, km < 10 ? 1 : 0)} km ${colour}`).join(', '));
  box.title = box.getAttribute('aria-label');
  box.hidden = !parts.length;
}
