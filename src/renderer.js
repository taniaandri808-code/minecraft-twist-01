/*
 * AETHER — software voxel renderer on a 2D canvas.
 *
 * The renderer owns the camera basis, the atmosphere model and the painter's
 * algorithm. Geometry arrives pre-meshed from world.js as flat quads; every
 * frame the visible quads are projected, depth sorted and filled with a colour
 * derived from face direction, sky light, ambient occlusion, fog and the time
 * of day. Sky, stars, aurora, sun, moon, cloud banks and distant ridges are all
 * drawn procedurally — no image assets, nothing to download.
 */

import * as U from './util.js';
import * as World from './world.js';

const NEAR = 0.35;
const DRAW_DISTANCE = 120;
const MAX_QUADS = 9000;

const FACE_SHADE = [0.88, 0.72, 1.0, 0.5, 0.94, 0.78];
const AO_FACTOR = [0.48, 0.68, 0.85, 1.0];
const JITTER = [0.955, 1.0, 1.045];
const FOG_CURVE = [0, 0.016, 0.038, 0.072, 0.115, 0.17, 0.235, 0.31, 0.4, 0.51, 0.64];

/**
 * Time-of-day keyframes. t = 0 is midnight, 0.25 sunrise, 0.5 noon,
 * 0.75 sunset. Colours are linear RGB triples in 0..255.
 */
const SKY_KEYS = [
  {
    t: 0.0,
    zenith: [7, 10, 26], middle: [13, 21, 46], horizon: [29, 44, 72],
    amb: [0.3, 0.38, 0.6], fog: [22, 32, 55], sun: [190, 210, 255],
    sunPower: 0.16, night: 1,
  },
  {
    t: 0.19,
    zenith: [13, 19, 46], middle: [38, 45, 84], horizon: [102, 80, 106],
    amb: [0.44, 0.46, 0.63], fog: [62, 65, 93], sun: [220, 188, 220],
    sunPower: 0.26, night: 0.82,
  },
  {
    t: 0.26,
    zenith: [46, 68, 126], middle: [134, 118, 152], horizon: [255, 168, 112],
    amb: [0.86, 0.74, 0.71], fog: [190, 152, 138], sun: [255, 188, 128],
    sunPower: 0.78, night: 0.24,
  },
  {
    t: 0.33,
    zenith: [44, 98, 182], middle: [110, 164, 220], horizon: [216, 228, 238],
    amb: [0.98, 0.98, 1.0], fog: [206, 222, 234], sun: [255, 238, 208],
    sunPower: 1.0, night: 0,
  },
  {
    t: 0.5,
    zenith: [32, 92, 190], middle: [92, 158, 224], horizon: [192, 222, 244],
    amb: [1.0, 1.0, 1.0], fog: [196, 218, 236], sun: [255, 252, 240],
    sunPower: 1.0, night: 0,
  },
  {
    t: 0.67,
    zenith: [40, 94, 180], middle: [112, 158, 214], horizon: [224, 224, 222],
    amb: [1.02, 0.98, 0.94], fog: [214, 214, 212], sun: [255, 236, 196],
    sunPower: 0.95, night: 0,
  },
  {
    t: 0.76,
    zenith: [40, 72, 142], middle: [168, 138, 164], horizon: [255, 170, 110],
    amb: [1.0, 0.84, 0.73], fog: [228, 178, 144], sun: [255, 168, 104],
    sunPower: 0.8, night: 0.1,
  },
  {
    t: 0.84,
    zenith: [18, 26, 62], middle: [58, 52, 96], horizon: [130, 84, 110],
    amb: [0.56, 0.48, 0.62], fog: [92, 78, 102], sun: [255, 150, 120],
    sunPower: 0.34, night: 0.55,
  },
  {
    t: 0.92,
    zenith: [8, 12, 32], middle: [18, 26, 52], horizon: [42, 54, 80],
    amb: [0.34, 0.42, 0.62], fog: [30, 42, 65], sun: [210, 220, 255],
    sunPower: 0.2, night: 0.9,
  },
  {
    t: 1.0,
    zenith: [7, 10, 26], middle: [13, 21, 46], horizon: [29, 44, 72],
    amb: [0.3, 0.38, 0.6], fog: [22, 32, 55], sun: [190, 210, 255],
    sunPower: 0.16, night: 1,
  },
];

let canvas = null;
let ctx = null;
let W = 0;
let H = 0;
let focal = 1;
let clock = 0;
let vignette = null;

// The renderer draws in CSS-pixel coordinates onto a backing store scaled by
// renderScale. Canvas 2D fill cost is dominated by pixels, so a slow machine
// quietly drops resolution instead of dropping frames.
const MIN_SCALE = 0.5;
let renderScale = 1;
let frameEma = 1 / 60;
let qualityClock = 0;
let scalePinned = false;

const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 1.22 };
const fwd = [0, 0, -1];
const right = [1, 0, 0];
const up = [0, 1, 0];

const atmo = {
  zenith: [0, 0, 0],
  middle: [0, 0, 0],
  horizon: [0, 0, 0],
  amb: [1, 1, 1],
  fog: [0, 0, 0],
  sun: [255, 255, 255],
  sunPower: 1,
  night: 0,
  sunDir: [0, 1, 0],
  alt: 0,
  bucket: -1,
};

const stars = [];
const cloudBanks = [];
const motes = [];
const colorCache = new Map();
let cacheBucket = -1;
let strokesEnabled = true;

// --------------------------------------------------------------------------
// setup
// --------------------------------------------------------------------------

export function init(canvasElement) {
  canvas = canvasElement;
  ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('AETHER: 2D canvas context unavailable');

  const rnd = U.mulberry32(0x5eed1234);
  for (let i = 0; i < 340; i++) {
    const u = rnd() * 2 - 1;
    const theta = rnd() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    stars.push({
      x: Math.cos(theta) * s,
      y: u,
      z: Math.sin(theta) * s,
      b: 0.3 + rnd() * 0.7,
      ph: rnd() * Math.PI * 2,
    });
  }

  // Clouds live on a wide, high ring: close cumulus would swallow the frame.
  const cxs = World.SX * 0.5;
  const czs = World.SZ * 0.5;
  for (let i = 0; i < 30; i++) {
    const angle = (i / 30) * Math.PI * 2 + rnd() * 0.3;
    const radius = 190 + rnd() * 280;
    const puffs = [];
    const n = 3 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      puffs.push({
        dx: (rnd() - 0.5) * 58,
        dy: (rnd() - 0.5) * 9,
        dz: (rnd() - 0.5) * 42,
        s: 15 + rnd() * 24,
      });
    }
    cloudBanks.push({
      x: cxs + Math.cos(angle) * radius,
      y: 118 + rnd() * 58,
      z: czs + Math.sin(angle) * radius,
      puffs,
      speed: 0.2 + rnd() * 0.4,
      tint: rnd(),
    });
  }

  for (let i = 0; i < 130; i++) {
    motes.push({
      x: 6 + rnd() * 84,
      y: 24 + rnd() * 30,
      z: 6 + rnd() * 84,
      ph: rnd() * Math.PI * 2,
      speed: 0.18 + rnd() * 0.5,
      size: 0.7 + rnd() * 1.5,
    });
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });
}

export function resize() {
  if (!canvas) return;
  W = Math.max(320, window.innerWidth);
  H = Math.max(240, window.innerHeight);
  applyCanvasSize();
  if (W * H > 1500000) strokesEnabled = false;
}

function applyCanvasSize() {
  canvas.width = Math.max(320, Math.round(W * renderScale));
  canvas.height = Math.max(180, Math.round(H * renderScale));
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  ctx.imageSmoothingEnabled = true;
  vignette = ctx.createRadialGradient(
    W * 0.5, H * 0.5, Math.min(W, H) * 0.34,
    W * 0.5, H * 0.5, Math.hypot(W, H) * 0.62,
  );
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(0.72, 'rgba(3,6,12,0.16)');
  vignette.addColorStop(1, 'rgba(2,4,9,0.56)');
}

/**
 * Pins the backing-store scale, e.g. 1 for crisp screenshots. Passing `false`
 * hands control back to the adaptive controller.
 */
export function setRenderScale(scale, pin) {
  scalePinned = pin !== false;
  renderScale = U.clamp(scale, MIN_SCALE, 1);
  if (canvas) applyCanvasSize();
}

/** Scales resolution toward a comfortable frame time, in coarse steps. */
function adaptQuality(dt) {
  if (!(dt > 0) || dt > 0.5 || scalePinned) return;
  frameEma = frameEma * 0.9 + dt * 0.1;
  qualityClock += dt;
  if (qualityClock < 2.5) return;
  qualityClock = 0;
  if (frameEma > 0.042 && renderScale > MIN_SCALE) {
    renderScale = Math.max(MIN_SCALE, renderScale - 0.1);
    applyCanvasSize();
  } else if (frameEma < 0.019 && renderScale < 1) {
    renderScale = Math.min(1, renderScale + 0.05);
    applyCanvasSize();
  }
}

// --------------------------------------------------------------------------
// atmosphere
// --------------------------------------------------------------------------

function sampleSky(t) {
  const s = ((t % 1) + 1) % 1;
  let i = 0;
  for (let k = 0; k < SKY_KEYS.length - 1; k++) {
    if (s >= SKY_KEYS[k].t && s <= SKY_KEYS[k + 1].t) {
      i = k;
      break;
    }
  }
  const a = SKY_KEYS[i];
  const b = SKY_KEYS[i + 1];
  const span = b.t - a.t || 1;
  const f = U.clamp01((s - a.t) / span);

  atmo.zenith = U.mix3(a.zenith, b.zenith, f);
  atmo.middle = U.mix3(a.middle, b.middle, f);
  atmo.horizon = U.mix3(a.horizon, b.horizon, f);
  atmo.amb = U.mix3(a.amb, b.amb, f);
  atmo.fog = U.mix3(a.fog, b.fog, f);
  atmo.sun = U.mix3(a.sun, b.sun, f);
  atmo.sunPower = U.lerp(a.sunPower, b.sunPower, f);
  atmo.night = U.lerp(a.night, b.night, f);

  const angle = (s - 0.25) * Math.PI * 2;
  atmo.sunDir = U.norm3([Math.cos(angle), Math.sin(angle), 0.24]);
  atmo.alt = Math.sin(angle);
}

function setCamera(c) {
  cam.x = c.x;
  cam.y = c.y;
  cam.z = c.z;
  cam.yaw = c.yaw;
  cam.pitch = c.pitch;
  cam.roll = c.roll || 0;
  cam.fov = c.fov || 1.22;

  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const sy = Math.sin(cam.yaw);
  const cy = Math.cos(cam.yaw);

  fwd[0] = -sy * cp;
  fwd[1] = sp;
  fwd[2] = -cy * cp;

  const r0 = [cy, 0, -sy];
  const u0 = [
    r0[1] * fwd[2] - r0[2] * fwd[1],
    r0[2] * fwd[0] - r0[0] * fwd[2],
    r0[0] * fwd[1] - r0[1] * fwd[0],
  ];
  const cr = Math.cos(cam.roll);
  const sr = Math.sin(cam.roll);
  right[0] = r0[0] * cr + u0[0] * sr;
  right[1] = r0[1] * cr + u0[1] * sr;
  right[2] = r0[2] * cr + u0[2] * sr;
  up[0] = u0[0] * cr - r0[0] * sr;
  up[1] = u0[1] * cr - r0[1] * sr;
  up[2] = u0[2] * cr - r0[2] * sr;

  focal = (H * 0.5) / Math.tan(cam.fov * 0.5);
}

const scratch = [0, 0, 0];

function project(x, y, z, out) {
  const dx = x - cam.x;
  const dy = y - cam.y;
  const dz = z - cam.z;
  const depth = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
  if (depth < NEAR) return false;
  const inv = focal / depth;
  out[0] = W * 0.5 + (dx * right[0] + dy * right[1] + dz * right[2]) * inv;
  out[1] = H * 0.5 - (dx * up[0] + dy * up[1] + dz * up[2]) * inv;
  out[2] = depth;
  return true;
}

// --------------------------------------------------------------------------
// sky
// --------------------------------------------------------------------------

function rotateToScreen() {
  ctx.save();
  ctx.translate(W * 0.5, H * 0.5);
  ctx.rotate(cam.roll);
  ctx.translate(-W * 0.5, -H * 0.5);
}

function drawSky(time) {
  const hy = H * 0.5 + Math.tan(cam.pitch) * focal;

  rotateToScreen();
  const grad = ctx.createLinearGradient(0, hy - H * 1.15, 0, hy + H * 0.95);
  grad.addColorStop(0, U.rgb(atmo.zenith));
  grad.addColorStop(0.4, U.rgb(atmo.middle));
  grad.addColorStop(0.75, U.rgb(atmo.horizon));
  grad.addColorStop(1, U.rgb(U.mix3(atmo.horizon, atmo.fog, 0.72)));
  ctx.fillStyle = grad;
  ctx.fillRect(-W, -H, W * 3, H * 3);
  ctx.restore();

  drawStars(time);
  if (atmo.night > 0.2) drawAurora(time);
  drawSea(hy);
  drawSunAndMoon();
  drawRidges();
  drawClouds(time);
}

/**
 * Open water below the horizon. The voxel map is only 96 blocks across, so an
 * infinite sea plane sells the island as part of a larger world instead of
 * leaving it floating in sky.
 */
function drawSea(hy) {
  if (hy > H + H * 0.4) return;
  const amb = atmo.amb;
  const water = [46 * amb[0], 104 * amb[1], 148 * amb[2]];
  const fog = atmo.fog;
  rotateToScreen();
  // Fade in from fully transparent at the waterline so the sea never draws a
  // seam against whatever the sky is doing at that exact moment.
  const g = ctx.createLinearGradient(0, hy, 0, hy + H * 1.3);
  g.addColorStop(0, U.rgba(water, 0));
  g.addColorStop(0.05, U.rgba(U.mix3(water, fog, 0.78), 0.5));
  g.addColorStop(0.2, U.rgba(U.mix3(water, fog, 0.42), 0.94));
  g.addColorStop(0.55, U.rgb(water));
  g.addColorStop(1, U.rgb(U.mix3(water, [10, 30, 56], 0.38)));
  ctx.fillStyle = g;
  ctx.fillRect(-W, hy, W * 3, H * 2.4);
  ctx.restore();
}

function drawStars(time) {
  const strength = U.smoothstep(0.22, 0.75, atmo.night);
  if (strength < 0.02) return;
  const tmp = [0, 0, 0];
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    if (!project(cam.x + s.x * 420, cam.y + s.y * 420, cam.z + s.z * 420, tmp)) continue;
    const twinkle = 0.62 + 0.38 * Math.sin(time * 42 + s.ph);
    const alpha = strength * s.b * twinkle;
    ctx.fillStyle = 'rgba(226,240,255,' + alpha.toFixed(3) + ')';
    const size = s.b > 0.87 ? 2.2 : 1.2;
    ctx.fillRect(tmp[0], tmp[1], size, size);
  }
}

function drawAurora(time) {
  rotateToScreen();
  ctx.globalCompositeOperation = 'lighter';
  const shift = ((cam.yaw * 380) % (W * 2) + W * 2) % (W * 2);
  for (let band = 0; band < 4; band++) {
    const col = band % 2 === 0 ? [88, 238, 206] : [128, 132, 255];
    const alpha = (0.05 + 0.022 * Math.sin(time * 2.6 + band)) * atmo.night;
    const baseY = H * (0.14 + band * 0.06);
    ctx.beginPath();
    ctx.moveTo(-W * 0.2, baseY);
    for (let x = -W * 0.2; x <= W * 1.2; x += W * 0.05) {
      const wob = Math.sin(x * 0.0055 + time * 1.4 + band * 1.7 + shift * 0.004) * H * 0.03;
      ctx.lineTo(x, baseY + wob);
    }
    for (let x = W * 1.2; x >= -W * 0.2; x -= W * 0.05) {
      const wob = Math.sin(x * 0.0055 + time * 1.4 + band * 1.7 + 1.7 + shift * 0.004) * H * 0.05;
      ctx.lineTo(x, baseY + H * 0.11 + wob);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, baseY, 0, baseY + H * 0.15);
    g.addColorStop(0, U.rgba(col, alpha * 1.5));
    g.addColorStop(0.4, U.rgba(col, alpha));
    g.addColorStop(1, U.rgba(col, 0));
    ctx.fillStyle = g;
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

function drawSunAndMoon() {
  const sun = atmo.sunDir;
  const tmp = [0, 0, 0];

  // Moon first: a cool disc with a soft halo and two maria.
  if (project(cam.x - sun[0] * 460, cam.y - sun[1] * 460, cam.z - sun[2] * 460, tmp)) {
    const r = Math.max(5, focal * 0.0135);
    const halo = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], r * 8);
    halo.addColorStop(0, 'rgba(198,224,255,0.26)');
    halo.addColorStop(0.3, 'rgba(150,192,255,0.10)');
    halo.addColorStop(1, 'rgba(120,170,255,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(tmp[0], tmp[1], r * 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(234,242,255,0.95)';
    ctx.beginPath();
    ctx.arc(tmp[0], tmp[1], r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(176,196,228,0.4)';
    ctx.beginPath();
    ctx.arc(tmp[0] - r * 0.3, tmp[1] - r * 0.24, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(tmp[0] + r * 0.34, tmp[1] + r * 0.3, r * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!project(cam.x + sun[0] * 460, cam.y + sun[1] * 460, cam.z + sun[2] * 460, tmp)) return;
  const r = Math.max(7, focal * 0.024);
  const warm = 0.5 + 0.5 * (1 - U.smoothstep(0.04, 0.5, atmo.alt));
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], r * 22);
  halo.addColorStop(0, U.rgba(atmo.sun, 0.28 * warm));
  halo.addColorStop(0.16, U.rgba(atmo.sun, 0.13 * warm));
  halo.addColorStop(0.48, U.rgba(atmo.sun, 0.05 * warm));
  halo.addColorStop(1, U.rgba(atmo.sun, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(tmp[0], tmp[1], r * 22, 0, Math.PI * 2);
  ctx.fill();
  const core = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], r * 4);
  core.addColorStop(0, U.rgba(atmo.sun, 0.96));
  core.addColorStop(0.18, U.rgba(atmo.sun, 0.5));
  core.addColorStop(0.5, U.rgba(atmo.sun, 0.14));
  core.addColorStop(1, U.rgba(atmo.sun, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(tmp[0], tmp[1], r * 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = U.rgba(U.mix3(atmo.sun, [255, 255, 255], 0.62), 0.99);
  ctx.beginPath();
  ctx.arc(tmp[0], tmp[1], r, 0, Math.PI * 2);
  ctx.fill();
}

function drawRidges() {
  const hy = H * 0.5 + Math.tan(cam.pitch) * focal;
  if (hy < -H * 0.7 || hy > H * 1.7) return;
  rotateToScreen();
  const layers = [
    { amp: 0.05, freq: 2.2, mix: 0.58, alpha: 0.5, par: 0.3, ph: 0.4 },
    { amp: 0.082, freq: 1.5, mix: 0.32, alpha: 0.68, par: 0.62, ph: 2.4 },
    { amp: 0.115, freq: 1.0, mix: 0.1, alpha: 0.86, par: 1.0, ph: 5.3 },
  ];
  const horizonHaze = U.mix3(atmo.fog, atmo.horizon, 0.35);
  for (let li = 0; li < layers.length; li++) {
    const L = layers[li];
    const shift = (cam.yaw / (Math.PI * 2)) * W * 2.4 * L.par;
    const col = U.mix3(horizonHaze, atmo.fog, L.mix * (1 - atmo.night * 0.5));
    const baseY = hy + H * 0.42;
    ctx.beginPath();
    ctx.moveTo(-40, baseY);
    ctx.lineTo(-40, hy + H * 0.006);
    for (let x = -40; x <= W + 40; x += 18) {
      const n1 = Math.sin((x + shift) * 0.0041 * L.freq + L.ph) * 0.5 + 0.5;
      const n2 = Math.sin((x + shift) * 0.0112 * L.freq + L.ph * 2.7) * 0.5 + 0.5;
      const n3 = Math.sin((x + shift) * 0.0265 * L.freq + L.ph * 1.3) * 0.5 + 0.5;
      const peak = (Math.pow(n1, 2.4) * 0.75 + Math.pow(n2, 1.4) * 0.18 + n3 * 0.07) * H * L.amp;
      ctx.lineTo(x, hy + H * 0.006 - peak);
    }
    ctx.lineTo(W + 40, hy + H * 0.006);
    ctx.lineTo(W + 40, baseY);
    ctx.closePath();
    // Fade each ridge into the sea haze so its base never draws a straight edge.
    const alpha = L.alpha * (1 - atmo.night * 0.45);
    const fade = ctx.createLinearGradient(0, hy - H * 0.16, 0, baseY);
    fade.addColorStop(0, U.rgba(col, alpha));
    fade.addColorStop(0.62, U.rgba(col, alpha * 0.55));
    fade.addColorStop(1, U.rgba(col, 0));
    ctx.fillStyle = fade;
    ctx.fill();
  }
  ctx.restore();
}

function drawClouds(time) {
  const tmp = [0, 0, 0];
  const visible = [];
  for (let i = 0; i < cloudBanks.length; i++) {
    const bank = cloudBanks[i];
    const cx = bank.x + Math.sin(time * 0.05 + i) * 16;
    const cz = bank.z + Math.cos(time * 0.04 + i * 1.7) * 14;
    if (!project(cx, bank.y, cz, tmp)) continue;
    if (tmp[0] < -W * 0.7 || tmp[0] > W * 1.7 || tmp[1] < -H * 0.7 || tmp[1] > H * 1.4) continue;
    const dist = Math.hypot(cx - cam.x, bank.y - cam.y, cz - cam.z);
    if (dist < 195) continue; // a cloud this close is a grey wall, not weather
    visible.push({ bank, sx: tmp[0], sy: tmp[1], d: tmp[2], dist });
  }
  visible.sort((a, b) => b.d - a.d);

  const lit = U.mix3([255, 255, 255], atmo.sun, 0.35);
  const warm = U.smoothstep(0.3, 0.02, Math.abs(atmo.alt)) * 0.4;
  const top = U.mix3(lit, [255, 176, 150], warm);
  const under = U.mix3(top, atmo.fog, 0.5);
  const alpha = 0.7 * (0.45 + 0.55 * U.smoothstep(-0.4, 0.2, atmo.alt));

  for (let i = 0; i < visible.length; i++) {
    const item = visible[i];
    const scale = focal / item.d;
    const far = U.clamp01((item.dist - 170) / 420);
    ctx.globalAlpha = alpha * (1 - far * 0.55);
    for (let p = 0; p < item.bank.puffs.length; p++) {
      const puff = item.bank.puffs[p];
      const px = item.sx + puff.dx * scale;
      const py = item.sy - puff.dy * scale;
      const radius = puff.s * scale;
      if (radius < 0.8) continue;
      ctx.fillStyle = U.rgb(under);
      ctx.beginPath();
      ctx.ellipse(px, py + radius * 0.3, radius, radius * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = U.rgb(top);
      ctx.beginPath();
      ctx.ellipse(px, py, radius * 0.94, radius * 0.58, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px - radius * 0.24, py - radius * 0.2, radius * 0.56, radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

// --------------------------------------------------------------------------
// terrain
// --------------------------------------------------------------------------

const items = [];
let itemCount = 0;
const cornerScratch = new Float32Array(8);

function addQuad(q) {
  if (itemCount >= MAX_QUADS) return;
  const dx = q.x - cam.x;
  const dy = q.y - cam.y;
  const dz = q.z - cam.z;
  const dist2 = dx * dx + dy * dy + dz * dz;
  if (dist2 > DRAW_DISTANCE * DRAW_DISTANCE) return;
  // A grass or flower billboard right at the eye fills the whole screen.
  if (q.plant >= 0 && dist2 < 4) return;
  if (!q.ds) {
    const facing = q.n[0] * dx + q.n[1] * dy + q.n[2] * dz;
    if (facing >= -0.01) return;
  }
  const depth = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
  if (depth <= NEAR) return;

  const c = q.corners;
  let minX = 1e9;
  let maxX = -1e9;
  let minY = 1e9;
  let maxY = -1e9;
  for (let i = 0; i < 4; i++) {
    const px = c[i * 3] - cam.x;
    const py = c[i * 3 + 1] - cam.y;
    const pz = c[i * 3 + 2] - cam.z;
    const pd = px * fwd[0] + py * fwd[1] + pz * fwd[2];
    if (pd < NEAR) return;
    const inv = focal / pd;
    const sx = W * 0.5 + (px * right[0] + py * right[1] + pz * right[2]) * inv;
    const sy = H * 0.5 - (px * up[0] + py * up[1] + pz * up[2]) * inv;
    cornerScratch[i * 2] = sx;
    cornerScratch[i * 2 + 1] = sy;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  if (maxX < -6 || minX > W + 6 || maxY < -6 || minY > H + 6) return;
  if (maxX - minX < 0.35 && maxY - minY < 0.35) return;

  let item = items[itemCount];
  if (!item) {
    item = { q: null, pts: new Float32Array(8), d: 0, area: 0 };
    items[itemCount] = item;
  }
  item.q = q;
  item.pts.set(cornerScratch);
  item.d = depth;
  item.area = (maxX - minX) * (maxY - minY);
  itemCount++;
}

function terrainColor(q, distance) {
  if (cacheBucket !== atmo.bucket) {
    colorCache.clear();
    cacheBucket = atmo.bucket;
  }
  const fogLevel = Math.min(10, Math.floor((distance / DRAW_DISTANCE) * 10));
  const aoLevel = Math.round((q.ao[0] + q.ao[1] + q.ao[2] + q.ao[3]) * 0.25);
  const litLevel = Math.min(7, (q.lit * 8) >> 4);
  const typeKey = q.plant >= 0 ? 16 + q.plant : q.t;
  const key = (((((((typeKey * 6) + q.f) * 8) + litLevel) * 4) + aoLevel) * 11 + fogLevel) * 3 + q.jitter;

  const cached = colorCache.get(key);
  if (cached !== undefined) return cached;

  const def = q.plant >= 0 ? null : World.BLOCKS[q.t];
  const base = q.plant >= 0
    ? (World.PLANT_COLORS[q.plant] || [120, 176, 92])
    : q.f === 2 ? def.top : q.f === 3 ? def.bottom : def.side;

  const sunDot = Math.max(0, q.n[0] * atmo.sunDir[0] + q.n[1] * atmo.sunDir[1] + q.n[2] * atmo.sunDir[2]);
  const lit = 0.4 + 0.6 * (litLevel / 7);
  const shade = FACE_SHADE[q.f] * (0.62 + 0.38 * lit) + sunDot * atmo.sunPower * 0.62 * lit;
  const ao = AO_FACTOR[aoLevel];
  const jit = JITTER[q.jitter];
  const emissive = def ? def.emissive : false;

  let r;
  let g;
  let b;
  if (emissive) {
    const k = 0.8 + 0.3 * shade;
    r = base[0] * k;
    g = base[1] * k;
    b = base[2] * k;
  } else if (q.t === World.WATER) {
    const ripple = 0.07 * Math.sin(q.x * 1.6 + q.z * 2.2 + clock * 1.7);
    const wet = 0.78 + sunDot * 0.5 * atmo.sunPower + ripple;
    r = base[0] * atmo.amb[0] * shade * wet * jit;
    g = base[1] * atmo.amb[1] * shade * wet * jit;
    b = base[2] * atmo.amb[2] * shade * wet * jit;
  } else {
    r = base[0] * atmo.amb[0] * shade * ao * jit;
    g = base[1] * atmo.amb[1] * shade * ao * jit;
    b = base[2] * atmo.amb[2] * shade * ao * jit;
  }

  const fog = FOG_CURVE[fogLevel];
  r += (atmo.fog[0] - r) * fog;
  g += (atmo.fog[1] - g) * fog;
  b += (atmo.fog[2] - b) * fog;

  const css = U.rgb([r, g, b]);
  colorCache.set(key, css);
  return css;
}

/**
 * Rejects a whole chunk when its bounding box lies fully outside one screen
 * edge. Conservative: any corner behind the near plane keeps the chunk.
 */
function chunkCulled(mesh) {
  const x0 = mesh.cx * World.CS;
  const z0 = mesh.cz * World.CS;
  let allLeft = true;
  let allRight = true;
  let allTop = true;
  let allBottom = true;
  for (let i = 0; i < 8; i++) {
    const px = (i & 1 ? x0 + World.CS : x0) - cam.x;
    const py = (i & 2 ? World.SY : 0) - cam.y;
    const pz = (i & 4 ? z0 + World.CS : z0) - cam.z;
    const depth = px * fwd[0] + py * fwd[1] + pz * fwd[2];
    if (depth < NEAR) return false;
    const inv = focal / depth;
    const sx = W * 0.5 + (px * right[0] + py * right[1] + pz * right[2]) * inv;
    const sy = H * 0.5 - (px * up[0] + py * up[1] + pz * up[2]) * inv;
    if (sx > 0) allLeft = false;
    if (sx < W) allRight = false;
    if (sy > 0) allTop = false;
    if (sy < H) allBottom = false;
  }
  return allLeft || allRight || allTop || allBottom;
}

function drawTerrain() {
  itemCount = 0;
  World.chunks.forEach((mesh) => {
    const dx = mesh.centerX - cam.x;
    const dz = mesh.centerZ - cam.z;
    if (dx * dx + dz * dz > (DRAW_DISTANCE + 14) * (DRAW_DISTANCE + 14)) return;
    if (chunkCulled(mesh)) return;
    const solids = mesh.solid;
    for (let i = 0; i < solids.length; i++) addQuad(solids[i]);
    const waters = mesh.water;
    for (let i = 0; i < waters.length; i++) addQuad(waters[i]);
  });

  // Nearest-first sort, then keep the closest MAX_QUADS so the budget always
  // favours detail under the player rather than the hazy horizon.
  const list = items.slice(0, itemCount).sort((a, b) => a.d - b.d);
  const start = Math.max(0, list.length - MAX_QUADS);

  for (let i = list.length - 1; i >= start; i--) {
    const item = list[i];
    const p = item.pts;
    const q = item.q;
    const fill = terrainColor(q, item.d);
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(p[2], p[3]);
    ctx.lineTo(p[4], p[5]);
    ctx.lineTo(p[6], p[7]);
    ctx.closePath();
    ctx.fillStyle = fill;
    if (q.t === World.WATER && q.plant < 0) {
      ctx.globalAlpha = 0.74;
      ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      ctx.fill();
      // A 1px stroke in the fill colour seals anti-aliased seams between
      // adjacent quads. Only large quads need it, so the extra draw calls stay
      // rare enough for the frame budget.
      if (strokesEnabled && item.area > 700) {
        ctx.strokeStyle = fill;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}

function drawGlows() {
  const tmp = [0, 0, 0];
  const range = 76;
  let budget = 90;
  ctx.globalCompositeOperation = 'lighter';
  const meshes = World.chunks;
  for (const mesh of meshes.values()) {
    if (budget <= 0) break;
    const dx = mesh.centerX - cam.x;
    const dz = mesh.centerZ - cam.z;
    if (dx * dx + dz * dz > (range + 16) * (range + 16)) continue;
    for (let i = 0; i < mesh.glows.length && budget > 0; i++) {
      const glow = mesh.glows[i];
      const gx = glow.x - cam.x;
      const gy = glow.y - cam.y;
      const gz = glow.z - cam.z;
      const d2 = gx * gx + gy * gy + gz * gz;
      if (d2 > range * range) continue;
      if (!project(glow.x, glow.y, glow.z, tmp)) continue;
      budget--;
      const def = World.BLOCKS[glow.t];
      const tint = def.glow || def.side;
      const dist = Math.sqrt(d2);
      const radius = Math.max(10, (focal * 2.6) / Math.max(1, tmp[2]));
      const alpha = 0.26 * (1 - dist / range) * (0.55 + 0.6 * atmo.night);
      if (alpha <= 0.005) continue;
      const g = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], radius);
      g.addColorStop(0, U.rgba(tint, alpha));
      g.addColorStop(0.35, U.rgba(tint, alpha * 0.45));
      g.addColorStop(1, U.rgba(tint, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tmp[0], tmp[1], radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawParticles(time) {
  const tmp = [0, 0, 0];
  const night = atmo.night;
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < motes.length; i++) {
    const m = motes[i];
    const y = m.y + Math.sin(time * m.speed + m.ph) * 1.6;
    const x = m.x + Math.cos(time * m.speed * 0.7 + m.ph) * 1.2;
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = m.z - cam.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 52 * 52 || d2 < 1.2) continue;
    if (!project(x, y, m.z, tmp)) continue;
    const dist = Math.sqrt(d2);
    const fade = 1 - dist / 52;
    const size = Math.max(1, (focal * 0.004 * m.size) / tmp[2]);
    const alpha = (night > 0.35 ? 0.5 : 0.16) * fade;
    ctx.fillStyle = night > 0.35
      ? 'rgba(198,255,196,' + alpha.toFixed(3) + ')'
      : 'rgba(255,248,214,' + alpha.toFixed(3) + ')';
    ctx.beginPath();
    ctx.arc(tmp[0], tmp[1], size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawSelection(selection) {
  if (!selection) return;
  const n = [selection.nx, selection.ny, selection.nz];
  const axis = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const sign = n[axis];
  const ua = (axis + 1) % 3;
  const va = (axis + 2) % 3;
  const base = [selection.x, selection.y, selection.z];
  const plane = base[axis] + (sign > 0 ? 1 : 0);
  const cu = [0, 1, 1, 0];
  const cv = [0, 0, 1, 1];
  const pts = [];
  const tmp = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const p = [0, 0, 0];
    p[axis] = plane;
    p[ua] = base[ua] + cu[i];
    p[va] = base[va] + cv[i];
    if (!project(p[0], p[1], p[2], tmp)) return;
    pts.push(tmp[0], tmp[1]);
  }
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  ctx.lineTo(pts[2], pts[3]);
  ctx.lineTo(pts[4], pts[5]);
  ctx.lineTo(pts[6], pts[7]);
  ctx.closePath();
  ctx.fillStyle = 'rgba(160,232,255,0.10)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(226,250,255,0.9)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function drawGrade(inverted) {
  if (vignette) {
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }
  if (inverted) {
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(70,158,220,0.11)');
    g.addColorStop(0.5, 'rgba(40,110,190,0.04)');
    g.addColorStop(1, 'rgba(16,52,110,0.09)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
}

// --------------------------------------------------------------------------
// frame
// --------------------------------------------------------------------------

/**
 * Render one frame.
 * @param {{camera: object, time: number, dt: number, inverted: boolean,
 *          selection: object|null, paused: boolean}} scene
 */
export function render(scene) {
  if (!ctx) return;
  if (W === 0 || H === 0) resize();

  clock = scene.time * 240 + (scene.clock || 0);
  adaptQuality(scene.frameTime || 0);
  sampleSky(scene.time);
  atmo.bucket = Math.floor(((scene.time % 1) + 1) % 1 * 240);
  setCamera(scene.camera);

  drawSky(scene.time);
  drawTerrain();
  drawGlows();
  drawParticles(scene.time);
  drawSelection(scene.selection);
  drawGrade(!!scene.inverted);
}

export function atmosphere() {
  return atmo;
}
