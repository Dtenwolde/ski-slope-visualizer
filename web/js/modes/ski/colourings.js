// The ways to colour the runs.
import { cssVar } from '../../core/map.js';

/** A piste colour as the stylesheet has it: ink('red'). */
export const ink = (name) => cssVar(`--piste-${name}`);

/**
 * The ways to colour the runs. Each class has a fixed key and a fixed colour, so a filter
 * never repaints the rest. The sets were checked with the dataviz validator:
 *   steepness  one hue, light to dark (ordinal)
 *   facing     four hues, every pair apart for colour-blind and normal vision
 *   sun        one hue, light to dark, for how squarely the sun strikes (ordinal); shade is a muted slate
 */
export const COLOURINGS = {
  difficulty: {
    label: 'Difficulty', property: 'colour', fallback: ink('unknown'),
    classes: [
      { key: 'green',   label: 'Green · novice',        colour: ink('green') },
      { key: 'blue',    label: 'Blue · easy',           colour: ink('blue') },
      { key: 'red',     label: 'Red · intermediate',    colour: ink('red') },
      { key: 'black',   label: 'Black · advanced',      colour: ink('black') },
      { key: 'yellow',  label: 'Yellow · itinerary',    colour: ink('yellow'), dashed: true },
      { key: 'unknown', label: 'Not tagged',            colour: ink('unknown') },
    ],
    note: '',     // piste colours need no explaining
  },
  steepness: {
    label: 'Steepness', property: 'steepness', fallback: '#8a8a8a', bySegment: true,
    classes: [
      { key: 1, label: 'Under 15 %',    colour: '#c3a6f2' },
      { key: 2, label: '15 to 25 %',    colour: '#a07ee9' },
      { key: 3, label: '25 to 40 %',    colour: '#7c57dc' },
      { key: 4, label: '40 to 60 %',    colour: '#5a37b5' },
      { key: 5, label: '60 % and over', colour: '#391d7c' },
    ],
    note: 'The gradient measured along each run from its elevation profile, smoothed over about 75 m. '
        + 'The Swiss guideline allows a blue run up to 25 % and a red one up to 40 %.',
  },
  facing: {
    label: 'Facing', property: 'facing', fallback: '#8a8a8a',
    classes: [
      { key: 'north',   label: 'North',     colour: '#257de0' },
      { key: 'east',    label: 'East',      colour: '#00b894' },
      { key: 'south',   label: 'South',     colour: '#f47230' },
      { key: 'west',    label: 'West',      colour: '#a3206b' },
      { key: 'unknown', label: 'Too short to tell', colour: '#8a8a8a' },
    ],
    note: 'The direction a run descends in, from its top to its bottom. North-facing runs keep their snow '
        + 'longest; south-facing ones get the sun.',
  },
  sun: {
    label: 'Sun', property: 'sun', fallback: '#8a8a8a', bySegment: true,
    classes: [      // by how squarely the sun strikes the stretch, see sun.js
      { key: 0, label: 'Shade',       colour: '#5f7391' },
      { key: 1, label: 'Grazing sun', colour: '#f09a3e' },
      { key: 2, label: 'Sun',         colour: '#d9650f' },
      { key: 3, label: 'Full sun',    colour: '#9c3d08' },
    ],
    note: 'How the sun strikes each stretch at that time, from its gradient and the direction it descends in. '
        + 'A stretch that faces away from the sun lies in its own shade. Not counted: the shadow of the mountain '
        + 'across the valley, which in midwinter reaches far, and clouds.',
  },
};
