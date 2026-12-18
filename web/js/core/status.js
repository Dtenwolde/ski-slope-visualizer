// What the page says about itself: the line under the search, and the facts about the
// engine, which are not on the page.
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

// How the engine did: what it read, how long a query took, how a way was found. The page
// is for whoever is out on the mountain and does not show this; it is kept for whoever
// opens the browser's console, `skiApp.facts()`, and for the walk-throughs.
const engineFacts = new Map();
export function fact(key, text) {
  engineFacts.set(key, text);
}
/** The facts so far, each as a line. */
export const facts = () => [...engineFacts.values()];
