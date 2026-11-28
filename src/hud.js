/*
 * AETHER — DOM heads-up display.
 *
 * The HUD is plain DOM rather than canvas drawing so text stays crisp at any
 * device pixel ratio. game.js pushes state in once per frame; this module
 * throttles the expensive text writes and owns the hotbar, the gravity badge
 * and the transient hint line.
 */

import * as U from './util.js';
import * as World from './world.js';

const refs = {};
let textClock = 0;
let hintUntil = 0;
let slots = [];
let selected = 0;

function phaseFor(time) {
  const hour = (((time % 1) + 1) % 1) * 24;
  if (hour < 4.5) return 'NIGHT';
  if (hour < 6.5) return 'DAWN';
  if (hour < 11) return 'MORNING';
  if (hour < 14.5) return 'MIDDAY';
  if (hour < 18) return 'AFTERNOON';
  if (hour < 20) return 'SUNSET';
  if (hour < 22) return 'DUSK';
  return 'NIGHT';
}

function clockString(time) {
  const total = ((((time % 1) + 1) % 1) * 24 * 60) | 0;
  const hours = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  return U.pad2(hours) + ':' + U.pad2(minutes);
}

export function initHud(hotbar) {
  refs.hud = document.getElementById('hud');
  refs.clock = document.getElementById('clock-time');
  refs.phase = document.getElementById('clock-phase');
  refs.gravity = document.getElementById('hud-gravity');
  refs.hint = document.getElementById('hud-hint');
  refs.item = document.getElementById('hud-item');
  refs.hotbar = document.getElementById('hotbar');
  refs.coords = document.getElementById('hud-coords');
  refs.compass = document.getElementById('hud-compass');
  refs.mode = document.getElementById('hud-mode');

  slots = [];
  refs.hotbar.innerHTML = '';
  for (let i = 0; i < hotbar.length; i++) {
    const def = World.BLOCKS[hotbar[i]];
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.style.background =
      'linear-gradient(180deg,' + U.rgb(def.top) + ' 0%,' + U.rgb(def.side) + ' 100%)';
    slot.innerHTML = '<span class="slot-key">' + (i + 1) + '</span>';
    slot.setAttribute('title', def.name);
    refs.hotbar.appendChild(slot);
    slots.push(slot);
  }
  setSelected(0);
  setGravity(false);
}

export function setSelected(index) {
  if (!slots.length) return;
  selected = U.clamp(index | 0, 0, slots.length - 1);
  for (let i = 0; i < slots.length; i++) slots[i].classList.toggle('active', i === selected);
  if (refs.item) refs.item.textContent = World.BLOCKS[hotbarType()].name;
}

let hotbarRef = null;
function hotbarType() {
  if (!hotbarRef) return World.GRASS;
  return hotbarRef[selected] || World.GRASS;
}

/** game.js hands over the hotbar array so labels stay in sync. */
export function setHotbar(hotbar) {
  hotbarRef = hotbar;
  if (refs.item) refs.item.textContent = World.BLOCKS[hotbarType()].name;
}

export function setGravity(inverted) {
  if (refs.gravity) refs.gravity.classList.toggle('on', !!inverted);
}

export function showHud(visible) {
  if (refs.hud) refs.hud.classList.toggle('hidden', !visible);
}

export function showHint(text, duration) {
  if (!refs.hint) return;
  refs.hint.textContent = text;
  refs.hint.classList.add('on');
  hintUntil = performance.now() + (duration || 2400);
}

export function hideHint() {
  if (!refs.hint) return;
  refs.hint.classList.remove('on');
  hintUntil = 0;
}

/**
 * @param {{time:number, inverted:boolean, flying:boolean, selected:number,
 *          x:number, y:number, z:number, yaw:number}} state
 */
export function update(state) {
  if (!refs.hud) return;
  const now = performance.now();

  if (state.selected !== selected) setSelected(state.selected);

  if (now >= textClock) {
    textClock = now + 120;
    if (refs.clock) refs.clock.textContent = clockString(state.time);
    if (refs.phase) refs.phase.textContent = phaseFor(state.time);
    if (refs.coords) {
      refs.coords.textContent =
        Math.round(state.x) + ', ' + Math.round(state.y) + ', ' + Math.round(state.z);
    }
    if (refs.compass) refs.compass.textContent = U.compassLabel(state.yaw);
    if (refs.mode) {
      const mode = state.inverted ? 'INVERTED' : state.flying ? 'FLY' : 'WALK';
      refs.mode.textContent = mode;
      refs.mode.classList.toggle('inverted', !!state.inverted);
    }
  }

  if (hintUntil && now > hintUntil) hideHint();
}
