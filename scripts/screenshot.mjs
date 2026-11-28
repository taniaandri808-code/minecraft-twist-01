// AETHER — headless capture harness.
//
// Serves the static game, drives it through window.AETHER and writes three
// PNGs into screenshots/. Needs playwright-core (dev dependency) and a Chromium
// binary; set CHROME_PATH if Playwright's cache does not have one.
//
//   npm install
//   npm run screenshot

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'screenshots');
const VIEWPORT = { width: 1600, height: 900 };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function startServer() {
  const server = http.createServer((request, response) => {
    const requestPath = decodeURIComponent((request.url || '/').split('?')[0]);
    const relativePath = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
    const filePath = path.resolve(ROOT, relativePath);
    if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(response);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function findChromium() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;

  const cacheRoots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    process.env.PLAYWRIGHT_BROWSERS_PATH || '',
  ].filter(Boolean);

  const candidates = [];
  for (const dir of cacheRoots) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.startsWith('chromium')) continue;
      candidates.push(path.join(dir, entry, 'chrome-linux64', 'chrome'));
      candidates.push(path.join(dir, entry, 'chrome-linux', 'chrome'));
      candidates.push(path.join(dir, entry, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
    }
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function main() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch (err) {
    console.error('playwright-core is not installed. Run: npm install');
    process.exit(1);
  }

  const executablePath = findChromium();
  const browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1'],
  });

  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });

  const { server, port } = await startServer();
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.__AETHER_READY === true', { timeout: 30000 });
  // Pin full resolution: captures are documentation, not a performance test,
  // and a fixed backing store keeps them reproducible.
  await page.evaluate(() => window.AETHER.setRenderScale(1));
  await page.waitForTimeout(1400);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const capture = async (name) => {
    const file = path.join(OUT_DIR, name);
    await page.screenshot({ path: file });
    const kb = Math.round(fs.statSync(file).size / 1024);
    console.log('captured', path.relative(ROOT, file), kb + ' KB');
  };

  // ------------------------------------------------------------- 1. title
  await capture('1-title.png');

  // ---------------------------------------------------------- 2. gameplay
  await page.click('#playBtn');
  await page.waitForFunction('window.AETHER.G.mode === "play"');
  await page.waitForTimeout(500);

  await page.evaluate(() => {
    const A = window.AETHER;
    const W = window.World;
    A.hideHints();
    A.setFly(false);
    A.setTime(0.755); // low golden sun over the western sea
    A.setHotbar(0);

    // Stand on the highest clear terrace that still looks across the lake.
    let best = null;
    let bestScore = -1e9;
    for (let z = 14; z < W.SZ - 14; z++) {
      for (let x = 14; x < W.SX - 14; x++) {
        const h = W.columnTop(x, z);
        if (h <= W.SEA + 6 || h > W.SEA + 20) continue;
        if (W.blockAt(x, h, z) !== W.GRASS) continue;
        // Open sky above and no canopy nearby, or the shot is a leaf wall.
        let clear = true;
        for (let dy = 1; dy <= 7 && clear; dy++) {
          for (let dz = -2; dz <= 2 && clear; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (W.blockAt(x + dx, h + dy, z + dz) !== W.AIR) {
                clear = false;
                break;
              }
            }
          }
        }
        if (!clear) continue;
        const d = Math.hypot(x - W.LAKE.x, z - W.LAKE.z);
        if (d < 12 || d > 34) continue;
        const score = h - Math.abs(d - 24) * 0.7;
        if (score > bestScore) {
          bestScore = score;
          best = { x, z, h };
        }
      }
    }
    const spot = best || { x: Math.round(A.G.spawn.x), z: Math.round(A.G.spawn.z), h: A.G.spawn.height };
    A.teleport(spot.x + 0.5, spot.h + 1, spot.z + 0.5);
    A.look(Math.atan2(-(W.LAKE.x - spot.x - 0.5), -(W.LAKE.z - spot.z - 0.5)), -0.16);
  });

  await page.keyboard.down('KeyW');
  await page.waitForTimeout(240);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(900);
  await capture('2-gameplay.png');

  // ------------------------------------------------------------- 3. twist
  const anchor = await page.evaluate(() => {
    const A = window.AETHER;
    const W = window.World;
    A.hideHints();
    A.setTime(0.845); // dusk: stars appear, the island is still readable
    A.setFly(true);

    // Frame the highest suspended island: after the flip it hangs overhead
    // with the night sky underneath.
    let target = null;
    for (let z = 8; z < W.SZ - 8; z += 2) {
      for (let x = 8; x < W.SX - 8; x += 2) {
        for (let y = W.SY - 4; y >= 40; y--) {
          if (W.blockAt(x, y, z) !== W.GRASS) continue;
          if (W.blockAt(x, y + 1, z) !== W.AIR) continue;
          if (W.blockAt(x, y - 4, z) === W.AIR) continue;
          if (!target || y > target.y) target = { x, y, z };
          break;
        }
      }
    }
    if (!target) target = { x: Math.round(W.LAKE.x), y: 48, z: Math.round(W.LAKE.z) };

    const camX = target.x + 17;
    const camZ = target.z + 17;
    const camY = target.y + 6;
    A.teleport(camX + 0.5, camY, camZ + 0.5);
    A.look(Math.atan2(-(target.x - camX), -(target.z - camZ)), -0.16);

    const p = A.G.player;
    if (p.grav < 0) {
      p.grav = 1;
      p.roll = 0;
    }
    return { target, camX, camZ, camY };
  });

  await page.waitForTimeout(350);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(1100); // roll animation + badge
  await capture('3-twist.png');
  console.log('twist anchor', JSON.stringify(anchor));

  if (errors.length) {
    console.log('\nPage errors:');
    for (const error of errors.slice(0, 10)) console.log(' -', error);
    process.exitCode = 1;
  } else {
    console.log('\nNo page errors.');
  }

  await browser.close();
  server.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
