// The ways to colour the network.
import { h, fmt } from '../../core/util.js';
import { config } from './config.js';
import { classes } from './classes.js';

// Four hues, every pair apart for colour-blind and normal vision, and one hue from light
// to dark for the gradient: the sets the ski mode's colourings were checked with (dataviz validator).
const BLUE = '#257de0', GREEN = '#00b894', ORANGE = '#f47230', MAGENTA = '#a3206b', GREY = '#8a8a8a';
const RAMP = ['#c3a6f2', '#a07ee9', '#7c57dc', '#5a37b5', '#391d7c'];
// A class of route keeps its colour in every mode (classes.js has their numbers).
const CLASS_COLOURS = { 1: MAGENTA, 2: BLUE, 3: GREEN, 4: ORANGE };

let made = null;
/**
 * The colourings, by key, the mode's own first (config.colouring). Each class has a fixed
 * key and a fixed colour, so a filter never repaints the rest. `property` is the feature
 * property the map colours by; `sql` gives the key of an edge (or of a piece, where the
 * colouring goes by piece). Made once: what the mode says of itself does not change.
 */
export const colourings = () => (made ??= make());

function make() {
  const [g1, g2, g3, g4] = config.gradient;
  const all = {
    class: {
      label: 'Route', property: 'class', sql: 'coalesce(class, 0)', fallback: GREY, head: 'Routes',
      classes: [
        ...classes().map((klass) => ({ key: klass.number, label: klass.label, colour: CLASS_COLOURS[klass.number] })),
        { key: 0, label: config.wider ? 'On no numbered route' : 'Link, on no route', colour: GREY },
      ],
      note: 'A stretch that several routes share takes the colour of the highest of them.',
    },
    // As the ways are signposted, in a mode that knows: the categories and their colours are the mode's.
    trail: config.categories && {
      label: config.categories.label, property: 'category', sql: 'coalesce(category, 0)', fallback: GREY, head: config.categories.head,
      classes: [...config.categories.classes, { key: 0, label: config.categories.none, colour: GREY }],
      note: config.categories.note,
    },
    surface: {
      label: 'Surface', property: 'kind', sql: 'kind', fallback: GREY, head: 'Surface',
      classes: [
        { key: 'paved', label: 'Paved', colour: BLUE },
        { key: 'unpaved', label: 'Unpaved', colour: ORANGE },
        { key: 'trail', label: 'Single trail', colour: MAGENTA },
        { key: 'carried', label: 'By train, boat or lift', colour: GREEN, dashed: true },
        { key: 'unknown', label: 'Not known', colour: GREY },
      ],
      note: 'As swisstopo has the surface of each stretch. The dashed stretches are by train, boat or lift.',
    },
    gradient: {
      label: 'Gradient', property: 'steep', byPiece: true, fallback: GREY, head: 'Gradient',
      sql: `CASE WHEN e.kind = 'carried' THEN 0 ELSE 1 + (abs(p.gradient_pct) >= ${g1})::INTEGER + (abs(p.gradient_pct) >= ${g2})::INTEGER
            + (abs(p.gradient_pct) >= ${g3})::INTEGER + (abs(p.gradient_pct) >= ${g4})::INTEGER END`,
      classes: [
        { key: 1, label: `Under ${g1} %`, colour: RAMP[0] },
        { key: 2, label: `${g1} to ${g2} %`, colour: RAMP[1] },
        { key: 3, label: `${g2} to ${g3} %`, colour: RAMP[2] },
        { key: 4, label: `${g3} to ${g4} %`, colour: RAMP[3] },
        { key: 5, label: `${g4} % and over`, colour: RAMP[4] },
        { key: 0, label: 'By train, boat or lift', colour: GREY },
      ],
      note: config.wider
        ? `The gradient over each ${config.wider.piece} to 200 m, up or down, from the heights swisstopo measured along the way. Away from the numbered routes it shows from closer in.`
        : 'The gradient over each 200 m or so, up or down, from the heights swisstopo measured along the way.',
    },
  };
  // The mode's own first, then the others as they stand here.
  const order = [config.colouring, ...Object.keys(all).filter((key) => key !== config.colouring)];
  return Object.fromEntries(order.filter((key) => all[key]).map((key) => [key, all[key]]));
}

/** The class of a colouring that a key belongs to; its last class for a key it does not know. */
export const classOf = (colouring, key) => colourings()[colouring].classes.find((c) => c.key === key) ?? colourings()[colouring].classes.at(-1);

/**
 * Kilometres by the classes of a colouring as one bar, and under it what its colours
 * stand for: `km` has the kilometres by the keys of the colouring's classes, `legend` is
 * the element for the key.
 */
export function splitBar(colouring, box, legend, km) {
  const parts = colourings()[colouring].classes.map((klass) => ({ ...klass, km: km[klass.key] ?? 0 })).filter((part) => part.km >= 0.05);
  const said = (part) => `${part.label} ${fmt(part.km, part.km < 10 ? 1 : 0)} km`;
  box.replaceChildren(...parts.map((part) => h('span', { style: `flex: ${part.km}; background: ${part.colour}` })));
  box.setAttribute('aria-label', parts.map(said).join(', '));
  legend.replaceChildren(...parts.map((part) => h('span', {}, h('span', { class: 'swatch', style: `background: ${part.colour}` }), said(part))));
  box.hidden = legend.hidden = !parts.length;
}
/** Kilometres by what the way is made of: `km` is { paved, unpaved, trail, carried, unknown }. */
export const surfaceBar = (box, legend, km) => splitBar('surface', box, legend, km);

/** What the colours on the map stand for, in one line: for where the table that is the legend is not in sight. */
export function mapKeys(legend, colouring) {
  legend.replaceChildren(...colourings()[colouring].classes.map((klass) =>
    h('span', {}, h('span', { class: 'swatch', style: `background: ${klass.colour}` }), klass.label)));
}
