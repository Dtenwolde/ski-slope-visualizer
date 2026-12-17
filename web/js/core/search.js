// The search box. The mode finds; this lists what it found and opens what is picked.
import { $, h, debounce } from './util.js';
import { status, firstLine } from './status.js';

/**
 * find: async (text) => { found: [{ title, about, open }], none }
 *   title  a string, or a list of strings and elements;  about  the small print beside it
 *   open   what picking the entry does;  none  what to say when nothing was found
 * Returns the search itself, for the page's programming interface.
 */
export function initSearch(find) {
  const list = $('search-results'), box = $('search');

  async function search(text) {
    // two letters at least; one digit is enough, for what goes by a number
    if (text.trim().length < 2 && !/^\d$/.test(text.trim())) { list.hidden = true; return; }
    const { found, none } = await find(text.trim());
    if (box.value !== text) return;       // a later keystroke is already on its way
    const pick = (action) => () => { list.hidden = true; box.value = ''; action(); };
    list.replaceChildren(...found.map((entry) => h('li', {}, h('button', { type: 'button', onclick: pick(entry.open) },
      h('span', {}, ...[].concat(entry.title)), h('small', {}, entry.about)))));
    if (!found.length) list.append(h('li', { class: 'none' }, none));
    list.hidden = false;
  }

  const type = debounce(() => search(box.value).catch((error) => status(firstLine(error), true)), 150);
  box.addEventListener('input', type);
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') list.hidden = true;
    if (event.key === 'Enter') list.querySelector('button')?.click();
  });
  document.addEventListener('click', (event) => {
    if (!$('search-box').contains(event.target)) list.hidden = true;
  });
  return search;
}
