// AETHER — offline screenshot harness.
// Serves the static game locally, drives it with Playwright, writes three
// gameplay PNGs into screenshots/. Requires playwright-core (dev dependency).
//
//   npm install
//   npm run screenshot
//
// Optional: CHROME_PATH=/path/to/chrome npm run screenshot

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = url === '/' ? '/index.html' : url;
  const file = path.join(root, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(file).pipe(res);
});

function findChromium() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  const candidates = [];
  for (const dir of [cache, process.env.PLAYWRIGHT_BROWSERS_PATH || ''].filter(Boolean)) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.startsWith('chromium')) continue;
      candidates.push(path.join(dir, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(dir, entry, 'chrome-linux', 'chrome'));
    }
  }
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return undefined;
}

async function main() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch (e) {
    console.error('playwright-core is not installed. Run: npm install');
    process.exit(1);
  }

  const exe = findChromium();
  const browser = await chromium.launch({
    executablePath: exe,
    args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1']
  });

  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.__AETHER_READY === true', { timeout: 30000 });
  // let the orbit camera settle and the title fade-in finish
  await page.waitForTimeout(1400);

  const shot = async (name) => {
    const file = path.join(outDir, name);
    await page.screenshot({ path: file });
    const kb = (fs.statSync(file).size / 1024).toFixed(0);
    console.log('captured', path.relative(root, file), kb + ' KB');
  };

  // ---------------------------------------------------------------- 1. title
  await shot('1-title.png');

  // ------------------------------------------------------------- 2. gameplay
  await page.click('#playBtn');
  await page.waitForFunction('window.AETHER.G.mode === "play"');
  await page.waitForTimeout(600);

  await page.evaluate(() => {
    const W = window.World, A = window.AETHER;
    // golden hour, sun low over the lake
    A.setTime(0.278, 1);
    A.hideHints();
    A.G.msg = null;
    A.setFly(false);
    // stand on the western shore looking east across the cove at the crystal islet
    const px = 12, pz = 56;
    const h = W.columnTop(px, pz);
    A.teleport(px + 0.5, h + 1, pz + 0.5);
    A.look(-Math.PI / 2 - 0.12, -0.1);
    A.setHotbar(2);

    // a little built camp on the shore, right where a player would put it
    const gx = 16, gz = 51;
    let gy = W.columnTop(gx, gz);
    for (let x = 0; x < 4; x++) for (let z = 0; z < 3; z++) {
      if (W.columnTop(gx + x, gz + z) < gy) continue;
      W.setBlock(gx + x, gy, gz + z, W.PLANKS);
    }
    // two basalt pillars with warm glowstone lanterns
    for (const [x, z] of [[gx + 1, gz + 1], [gx + 3, gz + 1]]) {
      for (let y = 1; y <= 2; y++) W.setBlock(x, gy + y, z, W.BASALT);
      W.setBlock(x, gy + 3, z, W.GLOW);
    }
    // a crystal beacon on the deck
    W.setBlock(gx + 2, gy + 1, gz + 2, W.CRYSTAL);
    // player target for the selection outline
    A.G.target = { x: gx + 2, y: gy + 1, z: gz + 2, nx: 0, ny: 1, nz: 0 };
  });

  // a real keypress so the scene is a live gameplay frame
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(220);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(700);
  await shot('2-gameplay.png');

  // ---------------------------------------------------------------- 3. twist
  await page.evaluate(() => {
    const W = window.World, A = window.AETHER;
    A.setTime(0.9, 1);            // deep night
    // find a floating island near the lake and stand on its underside
    let best = null;
    for (let y = 36; y < 56 && !best; y++) {
      for (let z = 40; z < 80 && !best; z++) {
        for (let x = 24; x < 60; x++) {
          if (W.get(x, y, z) === 1 && W.get(x, y + 1, z) === 0 && W.get(x, y - 1, z) !== 0) {
            best = [x, y, z];
            break;
          }
        }
      }
    }
    const [ix, iy, iz] = best || [34, 38, 64];
    A.setFly(false);
    A.teleport(ix + 0.5, iy - 2.6, iz + 0.5);
    A.look(0.9, -0.34);
    // restore normal gravity first so the flip is a real, live transition
    if (A.G.player.grav < 0) { A.G.player.grav = 1; A.G.player.roll = 0; }
    // a warm lantern on the underside so the player silhouette reads
    W.setBlock(ix + 1, iy - 1, iz, W.GLOW);
    W.setBlock(ix - 1, iy - 1, iz + 1, W.GLOW);
  });
  await page.waitForTimeout(500);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(750);   // roll animation + toast still up
  await shot('3-twist.png');

  if (errors.length) {
    console.log('\nPage errors:');
    for (const e of errors.slice(0, 10)) console.log(' -', e);
  } else {
    console.log('\nNo page errors.');
  }

  await browser.close();
  server.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
