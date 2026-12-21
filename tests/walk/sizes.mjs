// What the walk-throughs measure of the panel on a touch screen: how much of the screen
// answers to a finger on each thing that is pressed, and how small the smallest words are.
//
//   const { pressed, small, tiny } = await page.evaluate(sizes);
//
// It runs in the page, on the view that is shown, and leaves the panel scrolled to its top.
// And what could be moved sideways there, which nothing should:
//
//   const wide = await page.evaluate(sideways);      // [] where all is well

/**
 * pressed: how many things there are to press in the panel, the bar above it included; of a list, its first ten rows
 * small:   those that answer to less than 40 px in one direction, each as "what: wide x high"
 * tiny:    the words written smaller than 13 px, each kind as "size where: how many"
 */
export const sizes = async () => {
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const panel = document.getElementById('panel');
  const what = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${(el.getAttribute('aria-label') ?? el.textContent).replace(/\s+/g, ' ').trim().slice(0, 30)}`.trim();

  // What a finger gets is asked of the page itself, point by point from the thing's middle:
  // that counts what reaches past its box, and leaves out what something else covers.
  const things = [...panel.querySelectorAll('button, select, input, summary, a[href], th[data-sort], .list tbody tr:nth-child(-n+10), .part li'), document.getElementById('handle')]
    .filter((el) => el.getClientRects().length);
  const small = [];
  for (const el of things) {
    el.scrollIntoView({ block: 'center' });
    await frame();
    const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    const own = (px, py) => { const at = document.elementFromPoint(px, py); return !!at && (el.contains(at) || at.closest('label')?.contains(el) === true); };
    const reach = (dx, dy) => { let n = 0; while (n < 40 && own(x + dx * (n + 1), y + dy * (n + 1))) n++; return n; };
    const size = own(x, y) ? [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1] : [0, 0];
    if (Math.min(...size) < 40) small.push(`${what(el)}: ${size.join(' x ')}`);
  }
  panel.scrollTop = 0;
  for (const view of panel.querySelectorAll('.view')) view.scrollTop = 0;

  // The words, at the size they are drawn: a chart's are scaled with it. Dots and arrows are not words.
  const tiny = new Map();
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!/[\p{L}\p{N}]/u.test(node.textContent) || el.tagName === 'OPTION' || !el.getClientRects().length) continue;
    const size = parseFloat(getComputedStyle(el).fontSize) * (el.ownerSVGElement ? el.getScreenCTM().a : 1);
    if (size >= 12.95) continue;
    const kind = `${size.toFixed(1)} px ${el.tagName.toLowerCase()} in ${el.closest('[id]').id}`;
    tiny.set(kind, (tiny.get(kind) ?? 0) + node.textContent.trim().split(/\s+/).length);
  }
  return { pressed: things.length, small, tiny: [...tiny].map(([kind, words]) => `${kind}: ${words}`) };
};

/**
 * What is wider than its place, or lets itself be moved sideways: the page, the panel, the
 * view that is shown, and whatever in the panel scrolls sideways by itself. Each as
 * "what: so many px wider, moved so many px"; nothing where all is well.
 */
export const sideways = async () => {
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const panel = document.getElementById('panel'), view = panel.querySelector('.view:not([hidden])');
  const inside = [...panel.querySelectorAll('*')].filter((el) => el !== view && el.getClientRects().length && el.scrollWidth > el.clientWidth + 1
    && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX));
  const out = [];
  for (const [name, box] of [['the page', document.documentElement], ['the panel', panel], ['the view', view],
    ...inside.map((el) => [`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}`, el])]) {
    const wider = box.scrollWidth - box.clientWidth;
    box.scrollLeft = 40;
    await frame();
    const moved = Math.round(box.scrollLeft);
    box.scrollLeft = 0;
    if (wider > 0 || moved) out.push(`${name}: ${wider} px wider, moved ${moved} px`);
  }
  return out;
};
