// The page's state in the address, after the "#", so that a link reopens the same view.
// MapLibre keeps the camera there as map=zoom/lat/lon/bearing/pitch and reads that part
// raw, so it is passed through untouched; everything else is percent-encoded.

const parts = () => location.hash.slice(1).split('&').filter(Boolean);

export function readState() {
  const state = {};
  for (const part of parts()) {
    const at = part.indexOf('=');
    if (at < 1 || part.startsWith('map=')) continue;
    try {
      state[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1));
    } catch { /* a mangled value: ignore it */ }
  }
  return state;
}

export const hasCamera = () => parts().some((p) => p.startsWith('map='));

export function writeState(state) {
  const next = parts().filter((p) => p.startsWith('map='));
  for (const [key, value] of Object.entries(state)) {
    if (value != null && value !== '') next.push(`${key}=${encodeURIComponent(value)}`);
  }
  history.replaceState(history.state, '', next.length ? `#${next.join('&')}` : location.pathname + location.search);
}
