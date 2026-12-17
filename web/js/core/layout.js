// The page's own controls, the same in every mode: the bar that shares out the height
// on a narrow screen, the "Layers" button, the link to copy.
import { $ } from './util.js';

/** `beforeCopy` brings the address up to date with what the page shows. */
export function wireLayout({ beforeCopy = () => {} } = {}) {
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
