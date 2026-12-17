// Draws the pictures that are kept in web/: the icons a phone puts on its home screen,
// out of web/logo.svg, and the picture a shared link shows (web/preview.jpg), out of the
// page itself. Run it again when the logo or the look of the map changes.
//   node scripts/artwork.mjs
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });

// ---- icons: the logo as it is; and with room around it on white, for the shapes phones cut icons into
const logo = `data:image/svg+xml;base64,${(await readFile('web/logo.svg')).toString('base64')}`;
async function icon(file, size, { share = 1, background = null } = {}) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;display:grid;place-items:center;height:100vh;background:${background ?? 'transparent'}">
    <img src="${logo}" style="width:${share * 100}%;height:${share * 100}%"></body>`);
  await page.screenshot({ path: `web/${file}`, omitBackground: !background });
  await page.close();
}
await icon('icon-192.png', 192);
await icon('icon-512.png', 512);
await icon('icon-maskable.png', 512, { share: 0.78, background: '#ffffff' });   // all of it inside the middle four fifths
await icon('apple-touch-icon.png', 180, { share: 0.86, background: '#ffffff' });

// ---- the preview: the runs above Zermatt, with the name of the page
const server = await serve('web', 0);
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.skiApp?.settled, null, { timeout: 180_000 });
await page.addStyleTag({ content: `
  #app { grid-template-columns: 1fr !important; grid-template-rows: 1fr !important; }
  #panel, #console, #handle, #layers, #layers-toggle, .maplibregl-ctrl-top-right, .maplibregl-ctrl-top-left { display: none !important; }
  #preview-title { position: absolute; left: 36px; top: 36px; display: flex; align-items: center; gap: 22px; padding: 22px 34px 22px 24px;
    background: rgb(255 255 255 / .94); border-radius: 22px; box-shadow: 0 4px 24px rgb(0 0 0 / .18); }
  #preview-title img { width: 104px; height: 104px; }
  #preview-title b { display: block; font-size: 58px; line-height: 1.05; letter-spacing: -0.5px; color: #191919; }
  #preview-title span { display: block; margin-top: 8px; font-size: 27px; color: #4a4a4a; }` });
await page.evaluate((src) => {
  const title = document.createElement('div');
  title.id = 'preview-title';
  title.innerHTML = `<img src="${src}" alt=""><div><b>Swiss slopes and trails</b><span>Ski runs, cycling and hiking on a 3D map</span></div>`;
  document.getElementById('map').append(title);
  skiApp.map.resize();
  skiApp.map.jumpTo({ center: [7.742, 45.972], zoom: 11.75, pitch: 62, bearing: 196 });
}, logo);
await page.waitForFunction(() => skiApp.map.loaded() && skiApp.map.areTilesLoaded(), null, { timeout: 60_000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: 'web/preview.jpg', type: 'jpeg', quality: 86 });

await browser.close();
server.close();
console.log('Wrote web/icon-192.png, icon-512.png, icon-maskable.png, apple-touch-icon.png and preview.jpg');
