// The page's own controls, the same in every mode: the bar that shares out the height
// on a narrow screen, the "Layers" button, the link to copy; and where the panel is
// scrolled to.
import { $ } from './util.js';
import { onView } from './panel.js';

// On a wide screen every view scrolls on its own, under a header that stays. On a small
// one the whole panel scrolls, and of the header only the tabs stay at its top (style.css).

/** How far the panel is scrolled when a view's top is right under the tabs. Only a panel that scrolls gets there. */
const topOf = (view) => $('panel').scrollTop + view.getBoundingClientRect().top - $('panel').getBoundingClientRect().top
  - $('tabs').offsetHeight - $('status').offsetHeight;

/** Takes a view to its top. What had gone up above the tabs stays there. */
export function toTop(view) {
  view.scrollTop = 0;
  $('panel').scrollTop = Math.min($('panel').scrollTop, topOf(view));
}

/** `beforeCopy` brings the address up to date with what the page shows. */
export function wireLayout({ beforeCopy = () => {} } = {}) {
  // A view is found again where it was left, also where the panel scrolls as a whole: there
  // the panel notes how far each view has gone up under the tabs.
  const left = new WeakMap();
  let shown = null;
  $('panel').addEventListener('scroll', () => {
    const view = document.querySelector('.view:not([hidden])');
    if (view) left.set(view, Math.max(0, $('panel').scrollTop - topOf(view)));
  }, { passive: true });
  // The panel and its views move up and down only (style.css). Should something in them be
  // wider than they are after all, and a browser move one sideways to show it (to what the
  // keyboard is on, say), it is put back: the tabs and the search stay where they are.
  $('panel').addEventListener('scroll', ({ target }) => {
    if (target.scrollLeft && (target === $('panel') || target.classList.contains('view'))) target.scrollLeft = 0;
  }, { capture: true, passive: true });
  onView((key) => {
    const view = $(`view-${key}`);
    if (view === shown) return;
    shown = view;
    const top = topOf(view), up = left.get(view) ?? 0;
    $('panel').scrollTop = up ? top + up : Math.min($('panel').scrollTop, top);
  });

  $('layers-toggle').addEventListener('click', () => {
    const open = $('layers-list').hidden;
    $('layers-list').hidden = !open;
    $('layers-toggle').setAttribute('aria-expanded', String(open));
  });

  $('copy-link').addEventListener('click', async () => {
    beforeCopy();
    try {
      await navigator.clipboard.writeText(location.href);
      $('copy-link').textContent = 'Copied';
    } catch {
      $('copy-link').textContent = 'Copy it from the address bar';
    }
    setTimeout(() => { $('copy-link').textContent = 'Copy link'; }, 2500);
  });

  // The bar between the map and the panel on a narrow screen: dragged, it shares out the height.
  const handle = $('handle');
  const split = (y) => $('app').style.setProperty('--map-height', `${Math.max(90, Math.min(y, innerHeight - 170))}px`);
  handle.addEventListener('pointerdown', (event) => {
    handle.setPointerCapture(event.pointerId);
    const move = (e) => split(e.clientY - handle.offsetHeight / 2);
    const stop = () => handle.removeEventListener('pointermove', move);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop, { once: true });
    handle.addEventListener('pointercancel', stop, { once: true });
  });
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -40, ArrowDown: 40 }[event.key];
    if (!step) return;
    split($('map').offsetHeight + step);
    event.preventDefault();
  });
}
