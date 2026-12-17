// What the page says about itself: the line under the search, and the facts in the SQL console.
import { $ } from './util.js';

export const firstLine = (error) => String(error.message ?? error).split('\n')[0];

// The line under the search says what is being loaded and what went wrong, and is gone
// otherwise. Each concern has a key, so that one clearing its message leaves the others.
const messages = new Map();
export function say(key, text, isError = false) {
  if (text) messages.set(key, { text, isError }); else messages.delete(key);
  const all = [...messages.values()];
  $('status').textContent = all.map((message) => message.text).join('\n');
  $('status').classList.toggle('error', all.some((message) => message.isError));
  $('status').hidden = !all.length;
}
export const status = (text, isError = false) => say('main', text, isError);

// How the engine did is told in the SQL console, for those who open it.
const engineFacts = new Map();
export function fact(key, text) {
  engineFacts.set(key, text);
  $('engine').textContent = `${[...engineFacts.values()].join(' · ')}.`;
}
