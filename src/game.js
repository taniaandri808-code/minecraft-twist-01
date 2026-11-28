/*
 * AETHER — bootstrap, input, loop, persistence and the scripting surface.
 *
 * This is the only module index.html loads. It wires the world, the player, the
 * renderer and the HUD together, keeps a save in localStorage, and exposes
 * window.AETHER so tests and the screenshot harness can drive the game
 * deterministically.
 */

import * as U from './util.js';
import * as World from './world.js';
import * as Player from './player.js';
import * as Renderer from './renderer.js';
import * as Hud from './hud.js';

const SAVE_KEY = 'aether.save.v1';
const DEFAULT_SEED = 20260101;
const DAY_SECONDS = 720;
const TIME_SCALES = [1, 8, 40];
const HOTBAR = [
  World.GRASS, World.DIRT, World.STONE, World.SAND, World.LOG,
  World.LEAVES, World.PLANKS, World.CRYSTAL, World.GLOW,
];

export const G = {
  mode: 'title',
  time: 0.31,
  timeScale: 1,
  scaleIndex: 0,
  selected: 0,
  seed: DEFAULT_SEED,
  inverted: false,
  flying: false,
  selection: null,
  fps: 60,
  orbit: 0,
  clockSeconds: 0,
  spawn: null,
  cam: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 1.22 },
};

let canvasEl = null;
let ready = false;
let lastFrame = 0;
let saveTimer = 0;
const keys = new Set();
const input = {
  fwd: false,
  back: false,
  left: false,
  right: false,
  jump: false,
  descend: false,
  sprint: false,
};

// --------------------------------------------------------------------------
// persistence
// --------------------------------------------------------------------------

function readSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.seed !== G.seed) return null;
    return data;
  } catch (err) {
    return null;
  }
}

function saveWorld() {
  try {
    const p = Player.player;
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      v: 1,
      seed: G.seed,
      time: G.time,
      selected: G.selected,
      player: {
        x: p.x, y: p.y, z: p.z,
        yaw: p.yaw, pitch: p.pitch, grav: p.grav,
      },
      edits: World.getEdits(),
    }));
  } catch (err) {
    // Storage may be unavailable (private mode); the run stays session-local.
  }
}

function saveSoon() {
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    saveWorld();
  }, 700);
}

function restore(save) {
  if (!save) return false;
  if (Array.isArray(save.edits)) World.applyEdits(save.edits);
  const p = Player.player;
  if (save.player) {
    p.grav = save.player.grav === -1 ? -1 : 1;
    p.roll = p.grav < 0 ? Math.PI : 0;
    p.yaw = typeof save.player.yaw === 'number' ? save.player.yaw : (G.spawn ? G.spawn.yaw : 0);
    p.pitch = typeof save.player.pitch === 'number' ? save.player.pitch : -0.06;
    Player.teleport(save.player.x, save.player.y, save.player.z);
  }
  if (typeof save.time === 'number' && isFinite(save.time)) G.time = ((save.time % 1) + 1) % 1;
  if (typeof save.selected === 'number') G.selected = U.clamp(save.selected | 0, 0, HOTBAR.length - 1);
  G.inverted = p.grav < 0;
  Hud.setSelected(G.selected);
  Hud.setGravity(G.inverted);
  return true;
}

// --------------------------------------------------------------------------
// camera
// --------------------------------------------------------------------------

function updateOrbitCamera(dt) {
  // Slow establishing orbit outside the island, high enough to clear the
  // floating islands, looking down across the lake.
  G.orbit += dt * 0.032;
  const tx = World.LAKE.x - 2;
  const tz = World.LAKE.z;
  const radius = 73;
  const cx = tx + Math.cos(G.orbit) * radius;
  const cz = tz + Math.sin(G.orbit) * radius;
  const cy = 70 + Math.sin(G.orbit * 0.6) * 2.5;
  const dx = tx - cx;
  const dz = tz - cz;
  const dist = Math.hypot(dx, dz) || 1;
  G.cam.x = cx;
  G.cam.y = cy;
  G.cam.z = cz;
  G.cam.yaw = Math.atan2(-dx, -dz);
  G.cam.pitch = -Math.atan2(cy - 30, dist);
  G.cam.roll = 0;
  G.cam.fov = 1.2;
}

function updateFirstPersonCamera(dt) {
  const p = Player.player;
  const e = Player.eye();
  G.cam.x = e[0];
  G.cam.y = e[1] + p.bob;
  G.cam.z = e[2];
  G.cam.yaw = p.yaw;
  G.cam.pitch = p.pitch;
  G.cam.roll = p.roll;
  const target = p.fly ? 1.3 : p.sprint ? 1.27 : 1.21;
  G.cam.fov += (target - G.cam.fov) * Math.min(1, dt * 5);
}

// --------------------------------------------------------------------------
// actions
// --------------------------------------------------------------------------

function selectSlot(index) {
  G.selected = U.clamp(index | 0, 0, HOTBAR.length - 1);
  Hud.setSelected(G.selected);
}

function flipGravity() {
  Player.flip();
  G.inverted = Player.player.grav < 0;
  Hud.setGravity(G.inverted);
  // The badge already says GRAVITY INVERTED; only announce the recovery.
  if (!G.inverted) Hud.showHint('GRAVITY RESTORED', 2200);
  saveSoon();
}

function toggleFly() {
  const p = Player.player;
  p.fly = !p.fly;
  p.vy = 0;
  G.flying = p.fly;
  Hud.showHint(p.fly ? 'FLIGHT ENGAGED' : 'FLIGHT DISENGAGED', 1800);
}

function cycleTime() {
  G.scaleIndex = (G.scaleIndex + 1) % TIME_SCALES.length;
  G.timeScale = TIME_SCALES[G.scaleIndex];
  Hud.showHint('TIME x' + G.timeScale, 1600);
}

function breakBlock() {
  const hit = Player.raycast(6.5);
  if (!hit) return;
  if (World.setBlock(hit.x, hit.y, hit.z, World.AIR)) saveSoon();
}

function placeBlock() {
  const hit = Player.raycast(6.5);
  if (!hit) return;
  const tx = hit.x + hit.nx;
  const ty = hit.y + hit.ny;
  const tz = hit.z + hit.nz;
  if (!World.inside(tx, ty, tz)) return;
  const existing = World.blockAt(tx, ty, tz);
  if (existing !== World.AIR && existing !== World.WATER) return;
  if (Player.intersectsBlock(tx, ty, tz)) return;
  if (World.setBlock(tx, ty, tz, HOTBAR[G.selected])) saveSoon();
}

function pickBlock() {
  const hit = Player.raycast(6.5);
  if (!hit) return;
  const slot = HOTBAR.indexOf(hit.type);
  if (slot >= 0) selectSlot(slot);
}

function pauseGame() {
  if (G.mode !== 'play') return;
  G.mode = 'pause';
  keys.clear();
  const overlay = document.getElementById('pause');
  if (overlay) overlay.classList.add('show');
  Hud.showHud(false);
  Hud.hideHint();
  saveWorld();
}

function resumeGame() {
  if (G.mode !== 'pause') return;
  G.mode = 'play';
  const overlay = document.getElementById('pause');
  if (overlay) overlay.classList.remove('show');
  Hud.showHud(true);
  requestLock();
}

function requestLock() {
  if (!canvasEl || !canvasEl.requestPointerLock) return;
  try {
    const request = canvasEl.requestPointerLock();
    if (request && typeof request.catch === 'function') request.catch(() => {});
  } catch (err) {
    // Pointer lock is optional; drag-to-look still works.
  }
}

function startPlay(useSave) {
  if (useSave) {
    const save = readSave();
    if (save) restore(save);
  }
  G.mode = 'play';
  G.selection = null;
  const title = document.getElementById('title');
  if (title) title.classList.add('hidden');
  const overlay = document.getElementById('pause');
  if (overlay) overlay.classList.remove('show');
  Hud.showHud(true);
  Hud.showHint('PRESS G TO INVERT GRAVITY', 4200);
  requestLock();
}

// --------------------------------------------------------------------------
// input
// --------------------------------------------------------------------------

function readInput() {
  input.fwd = keys.has('KeyW') || keys.has('ArrowUp');
  input.back = keys.has('KeyS') || keys.has('ArrowDown');
  input.left = keys.has('KeyA') || keys.has('ArrowLeft');
  input.right = keys.has('KeyD') || keys.has('ArrowRight');
  input.jump = keys.has('Space');
  input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  input.descend = input.sprint || keys.has('ControlLeft') || keys.has('KeyC');
  return input;
}

function onKeyDown(event) {
  if (event.code === 'Escape') {
    if (G.mode === 'play') pauseGame();
    return;
  }
  if (G.mode === 'title') {
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      startPlay(false);
    }
    return;
  }
  if (G.mode !== 'play') return;

  switch (event.code) {
    case 'KeyG':
      flipGravity();
      event.preventDefault();
      break;
    case 'KeyF':
      toggleFly();
      break;
    case 'KeyT':
      cycleTime();
      break;
    case 'Space':
      event.preventDefault();
      break;
    default:
      break;
  }
  if (event.code.indexOf('Digit') === 0) {
    const n = Number(event.code.slice(5));
    if (n >= 1 && n <= HOTBAR.length) selectSlot(n - 1);
  }
  keys.add(event.code);
}

function onKeyUp(event) {
  keys.delete(event.code);
}

function onMouseMove(event) {
  if (G.mode !== 'play') return;
  const locked = document.pointerLockElement === canvasEl;
  if (!locked) return;
  const sensitivity = 0.0022;
  const p = Player.player;
  p.yaw -= event.movementX * sensitivity;
  p.pitch -= event.movementY * sensitivity;
  p.pitch = U.clamp(p.pitch, -1.45, 1.45);
}

function onMouseDown(event) {
  if (G.mode !== 'play') return;
  if (document.pointerLockElement !== canvasEl) {
    requestLock();
    return;
  }
  if (event.button === 0) breakBlock();
  else if (event.button === 2) placeBlock();
  else if (event.button === 1) pickBlock();
}

function bindInput() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', () => keys.delete('MouseLeft'));
  if (canvasEl) {
    canvasEl.addEventListener('mousedown', onMouseDown);
    canvasEl.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== canvasEl && G.mode === 'play') pauseGame();
  });

  const playBtn = document.getElementById('playBtn');
  if (playBtn) playBtn.addEventListener('click', () => startPlay(false));
  const continueBtn = document.getElementById('continueBtn');
  if (continueBtn) continueBtn.addEventListener('click', () => startPlay(true));
  const pauseOverlay = document.getElementById('pause');
  if (pauseOverlay) pauseOverlay.addEventListener('click', resumeGame);
  window.addEventListener('beforeunload', () => {
    if (G.mode === 'play' || G.mode === 'pause') saveWorld();
  });
}

// --------------------------------------------------------------------------
// loop
// --------------------------------------------------------------------------

function frame(now) {
  if (!lastFrame) lastFrame = now;
  const raw = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = U.clamp(raw, 0, 0.05);
  if (raw > 0) G.fps = G.fps * 0.92 + (1 / raw) * 0.08;
  G.clockSeconds += dt;

  if (G.mode === 'play') {
    Player.update(dt, readInput());
    G.time = (G.time + (dt * G.timeScale) / DAY_SECONDS) % 1;
    G.selection = Player.raycast(6.5);
    G.inverted = Player.player.grav < 0;
    G.flying = Player.player.fly;
    updateFirstPersonCamera(dt);
  } else if (G.mode === 'title') {
    G.time = (G.time + dt * 0.0012) % 1;
    updateOrbitCamera(dt);
  }

  Renderer.render({
    camera: G.cam,
    time: G.time,
    dt,
    frameTime: raw,
    inverted: G.inverted,
    selection: G.mode === 'play' ? G.selection : null,
    clock: G.clockSeconds,
  });

  Hud.update({
    time: G.time,
    inverted: G.inverted,
    flying: G.flying,
    selected: G.selected,
    x: Player.player.x,
    y: Player.player.y,
    z: Player.player.z,
    yaw: Player.player.yaw,
  });

  if (!ready) {
    ready = true;
    window.__AETHER_READY = true;
  }
  requestAnimationFrame(frame);
}

// --------------------------------------------------------------------------
// scripting surface
// --------------------------------------------------------------------------

function installApi() {
  G.player = Player.player;
  window.World = World;
  window.Player = Player;
  window.Renderer = Renderer;
  window.AETHER = {
    G,
    World,
    Player,
    Renderer,
    Hud,
    start: () => startPlay(false),
    resume: resumeGame,
    pause: pauseGame,
    save: saveWorld,
    setTime: (t) => {
      G.time = ((t % 1) + 1) % 1;
      if (G.mode === 'play') {
        Renderer.render({
          camera: G.cam,
          time: G.time,
          dt: 0,
          inverted: G.inverted,
          selection: G.selection,
          clock: G.clockSeconds,
        });
      }
    },
    look: (yaw, pitch) => {
      Player.player.yaw = yaw;
      Player.player.pitch = U.clamp(pitch, -1.45, 1.45);
    },
    teleport: (x, y, z) => Player.teleport(x, y, z),
    setFly: (value) => {
      Player.player.fly = !!value;
      G.flying = Player.player.fly;
    },
    setHotbar: selectSlot,
    hideHints: Hud.hideHint,
    setRenderScale: (scale) => Renderer.setRenderScale(scale),
    flipGravity,
    stats: () => World.stats(),
  };
  G.hotbar = HOTBAR;
}

// --------------------------------------------------------------------------
// boot
// --------------------------------------------------------------------------

function boot() {
  canvasEl = document.getElementById('view');
  if (!canvasEl) return;

  Renderer.init(canvasEl);
  World.generate(G.seed);
  G.spawn = World.findSpawn();
  Player.respawn(G.spawn);

  Hud.initHud(HOTBAR);
  Hud.setHotbar(HOTBAR);
  Hud.setSelected(G.selected);
  Hud.showHud(false);

  const save = readSave();
  if (save) {
    restore(save);
    const continueBtn = document.getElementById('continueBtn');
    if (continueBtn) continueBtn.style.display = '';
  }

  bindInput();
  installApi();

  window.setInterval(() => {
    if (G.mode === 'play') saveWorld();
  }, 15000);

  requestAnimationFrame(frame);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
