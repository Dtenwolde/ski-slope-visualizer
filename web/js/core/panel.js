// The panel: the words and controls a mode puts in it, the switch between modes, and
// which of the mode's views is shown.
import { $, h } from './util.js';

let views = [];
const watchers = [];

/** Fills `box` with a mode's markup. It is written by hand in the mode's own files: there is no data in it. */
const fill = (box, markup) => { box.innerHTML = markup ?? ''; return box; };

/**
 * Puts a mode into the page: its title, its views with a tab each, what it adds to the
 * "Layers" list and to the map, its credits. `switcher` is { modes: { id: { label } },
 * current, go(id) }: with more than one mode there is a switch above the tabs.
 */
export function mountPanel(mode, switcher) {
  const { markup } = mode;
  document.title = mode.title;
  $('title').textContent = mode.title;
  $('search').placeholder = markup.search;
  $('search').setAttribute('aria-label', markup.search);

  views = markup.views.map((view) => view.key);
  $('tabs').replaceChildren(...markup.views.map((view, i) => h('button', {
    type: 'button', role: 'tab', id: `tab-${view.key}`, 'data-view': view.key, 'aria-controls': `view-${view.key}`,
    'aria-selected': String(i === 0), onclick: () => showView(view.key, { byHand: true }) }, view.label)));
  $('tabs').after(...markup.views.map((view, i) => fill(h('section', {
    id: `view-${view.key}`, class: 'view', role: 'tabpanel', 'aria-labelledby': `tab-${view.key}`, hidden: i > 0 }), view.html)));

  fill($('layers-list'), markup.layers);
  $('layers').after(fill(document.createElement('template'), markup.cards).content);
  fill($('credits'), markup.credits);
  $('sql').placeholder = `Any DuckDB SQL. A result with a GEOMETRY column is drawn on the map. ${markup.tables}`;

  const ids = Object.keys(switcher.modes);
  $('mode-switch').replaceChildren(...ids.map((id) => h('button', {
    type: 'button', role: 'radio', 'data-mode': id, 'aria-checked': String(id === switcher.current),
    onclick: () => { if (id !== switcher.current) switcher.go(id); } }, switcher.modes[id].label)));
  $('mode-switch').hidden = ids.length < 2;
}

/**
 * Shows one of the panel's views. `byHand`: its tab was clicked, as opposed to the page
 * turning to the view that a click on the map concerns.
 */
export function showView(key, { byHand = false } = {}) {
  if (!views.includes(key)) return;
  for (const name of views) {
    $(`view-${name}`).hidden = name !== key;
    $(`tab-${name}`).setAttribute('aria-selected', String(name === key));
  }
  for (const watch of watchers) watch(key, { byHand });
}

/** Calls `watch(key, { byHand })` whenever a view is shown. */
export function onView(watch) {
  watchers.push(watch);
}
