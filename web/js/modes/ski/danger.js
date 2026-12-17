// Avalanche danger: the levels, and the words that go with them on an itinerary.
import { h } from '../../core/util.js';

/** EAWS danger levels and their colours, as on every European avalanche bulletin. */
export const DANGER = [
  { level: 1, name: 'low',          colour: '#ccff66' },
  { level: 2, name: 'moderate',     colour: '#ffff00' },
  { level: 3, name: 'considerable', colour: '#ff9900' },
  { level: 4, name: 'high',         colour: '#ff0000' },
  { level: 5, name: 'very high',    colour: '#7a0019' },
];

export const DANGER_SOURCE = () => h('a', { href: 'https://www.slf.ch', target: '_blank', rel: 'noopener' }, 'SLF bulletin');
export const UNPATROLLED = 'An itinerary is neither groomed nor patrolled: check that it is open before you set off.';
