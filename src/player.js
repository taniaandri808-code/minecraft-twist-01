/*
 * AETHER — first-person body with two-way gravity.
 *
 * The collider is an axis-aligned box between y and y + HEIGHT. Gravity is a
 * sign: +1 pulls toward -y, -1 pulls toward +y. "Jump" always pushes away from
 * whichever surface the player is standing on, and the camera rolls a half turn
 * while inverted so the world reads right side up relative to the eye.
 */

import * as U from './util.js';
import * as World from './world.js';

const GRAVITY = 27;
const JUMP_SPEED = 8.7;
const MAX_FALL = 38;
const WIDTH = 0.62;
const HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;
const EPS = 1e-4;

export const player = {
  x: 48.5,
  y: 40,
  z: 48.5,
  vx: 0,
  vy: 0,
  vz: 0,
  yaw: 0.9,
  pitch: -0.08,
  grav: 1,
  onGround: false,
  inWater: false,
  fly: false,
  sprint: false,
  roll: 0,
  bob: 0,
  walkPhase: 0,
};

function solidCell(x, y, z) {
  return World.isSolidAt(Math.floor(x), Math.floor(y), Math.floor(z));
}

export function collides(px, py, pz) {
  const half = WIDTH / 2;
  const x0 = Math.floor(px - half + EPS);
  const x1 = Math.floor(px + half - EPS);
  const y0 = Math.floor(py + EPS);
  const y1 = Math.floor(py + HEIGHT - EPS);
  const z0 = Math.floor(pz - half + EPS);
  const z1 = Math.floor(pz + half - EPS);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (solidCell(x + 0.5, y + 0.5, z + 0.5)) return true;
      }
    }
  }
  return false;
}

/** Lift the body out of geometry after a teleport or a gravity flip. */
export function unstick() {
  if (!collides(player.x, player.y, player.z)) return;
  for (let i = 1; i <= 120; i++) {
    player.y += 0.06 * -player.grav;
    if (!collides(player.x, player.y, player.z)) return;
  }
  for (let i = 1; i <= 160; i++) {
    player.y -= 0.06 * -player.grav;
    if (!collides(player.x, player.y, player.z)) return;
  }
  player.y = U.clamp(player.y, 2, World.SY - HEIGHT - 2);
}

export function eye() {
  const offset = player.grav > 0 ? EYE_HEIGHT : HEIGHT - EYE_HEIGHT;
  return [player.x, player.y + offset, player.z];
}

export function lookDir() {
  const cp = Math.cos(player.pitch);
  return [
    -Math.sin(player.yaw) * cp,
    Math.sin(player.pitch),
    -Math.cos(player.yaw) * cp,
  ];
}

function moveBody(dx, dy, dz) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.04));
  const sx = dx / steps;
  const sy = dy / steps;
  const sz = dz / steps;
  let grounded = false;
  let ceiling = false;

  for (let i = 0; i < steps; i++) {
    if (sx !== 0) {
      player.x += sx;
      if (collides(player.x, player.y, player.z)) {
        player.x -= sx;
        player.vx = 0;
      }
    }
    if (sz !== 0) {
      player.z += sz;
      if (collides(player.x, player.y, player.z)) {
        player.z -= sz;
        player.vz = 0;
      }
    }
    if (sy !== 0) {
      player.y += sy;
      if (collides(player.x, player.y, player.z)) {
        player.y -= sy;
        if (sy * player.grav < 0) grounded = true;
        else ceiling = true;
        player.vy = 0;
      }
    }
  }
  return { grounded, ceiling };
}

function walking(dt, input) {
  const p = player;
  const speed = p.fly
    ? input.sprint ? 18 : 9.6
    : input.sprint ? 6.6 : 4.4;

  const sin = Math.sin(p.yaw);
  const cos = Math.cos(p.yaw);
  const fwd = (input.fwd ? 1 : 0) - (input.back ? 1 : 0);
  const strafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  let wx = -sin * fwd + cos * strafe;
  let wz = -cos * fwd - sin * strafe;
  const len = Math.hypot(wx, wz);
  if (len > 0) {
    wx /= len;
    wz /= len;
  }

  const accel = p.fly ? 13 : p.onGround ? 17 : p.inWater ? 9 : 5.5;
  const k = Math.min(1, accel * dt);
  p.vx += (wx * speed - p.vx) * k;
  p.vz += (wz * speed - p.vz) * k;

  const feetY = p.grav > 0 ? p.y + 0.1 : p.y + HEIGHT - 0.1;
  p.inWater = World.blockAt(Math.floor(p.x), Math.floor(feetY), Math.floor(p.z)) === World.WATER;

  if (p.fly) {
    const vertical = (input.jump ? 1 : 0) - (input.descend ? 1 : 0);
    p.vy += (vertical * 10 - p.vy) * Math.min(1, dt * 11);
    p.onGround = false;
  } else if (p.inWater) {
    p.vy -= GRAVITY * p.grav * dt * 0.22;
    p.vy *= Math.pow(0.2, dt);
    if (input.jump) p.vy = 4.4 * p.grav;
    p.vx *= Math.pow(0.6, dt);
    p.vz *= Math.pow(0.6, dt);
  } else {
    p.vy -= GRAVITY * p.grav * dt;
    if (input.jump && p.onGround) {
      p.vy = JUMP_SPEED * p.grav;
      p.onGround = false;
    }
    p.vy = U.clamp(p.vy, -MAX_FALL, MAX_FALL);
  }

  const wasGrounded = p.onGround;
  const result = moveBody(p.vx * dt, p.vy * dt, p.vz * dt);

  if (!p.fly) {
    if (result.grounded) p.onGround = true;
    else if (wasGrounded) p.onGround = collides(p.x, p.y - 0.08 * p.grav, p.z);
    else p.onGround = false;
    if (result.ceiling) p.onGround = false;
  }

  // Stay inside the playable volume even if the body clips the border. The top
  // of the sky is the "ground" while gravity is inverted, so a flip is always
  // landable instead of leaving the body hovering.
  const minY = 0.6;
  const maxY = World.SY - HEIGHT - 0.6;
  if (p.y < minY) {
    p.y = minY;
    if (p.vy < 0) p.vy = 0;
    if (p.grav > 0 && !p.fly) p.onGround = true;
  }
  if (p.y > maxY) {
    p.y = maxY;
    if (p.vy > 0) p.vy = 0;
    if (p.grav < 0 && !p.fly) p.onGround = true;
  }
  p.x = U.clamp(p.x, 0.8, World.SX - 0.8);
  p.z = U.clamp(p.z, 0.8, World.SZ - 0.8);

  const rollTarget = p.grav > 0 ? 0 : Math.PI;
  p.roll = U.angleLerp(p.roll, rollTarget, Math.min(1, dt * 8));

  const moving = Math.hypot(p.vx, p.vz) > 0.9;
  p.walkPhase += dt * (moving ? (input.sprint ? 13 : 9.5) : 0);
  const bobTarget = p.onGround && moving ? Math.sin(p.walkPhase) * 0.05 : 0;
  p.bob += (bobTarget - p.bob) * Math.min(1, dt * 11);
}

export function update(dt, input) {
  if (!(dt > 0)) return;
  walking(dt, input);
}

/** Swap gravity and give a nudge toward the new floor. */
export function flip() {
  const p = player;
  p.grav = -p.grav;
  p.vy = -2.4 * p.grav;
  p.onGround = false;
  unstick();
  return p.grav;
}

export function raycast(maxDistance) {
  const origin = eye();
  const dir = lookDir();
  let x = Math.floor(origin[0]);
  let y = Math.floor(origin[1]);
  let z = Math.floor(origin[2]);

  const stepX = dir[0] > 0 ? 1 : -1;
  const stepY = dir[1] > 0 ? 1 : -1;
  const stepZ = dir[2] > 0 ? 1 : -1;
  const deltaX = Math.abs(1 / (dir[0] || 1e-9));
  const deltaY = Math.abs(1 / (dir[1] || 1e-9));
  const deltaZ = Math.abs(1 / (dir[2] || 1e-9));
  let maxX = ((stepX > 0 ? x + 1 - origin[0] : origin[0] - x) || 1e-9) * deltaX;
  let maxY = ((stepY > 0 ? y + 1 - origin[1] : origin[1] - y) || 1e-9) * deltaY;
  let maxZ = ((stepZ > 0 ? z + 1 - origin[2] : origin[2] - z) || 1e-9) * deltaZ;

  let distance = 0;
  let axis = -1;
  let guard = 0;

  while (distance <= maxDistance && guard++ < 256) {
    const type = World.blockAt(x, y, z);
    if (type !== World.AIR && type !== World.WATER) {
      const normal = [0, 0, 0];
      if (axis === 0) normal[0] = -stepX;
      else if (axis === 1) normal[1] = -stepY;
      else if (axis === 2) normal[2] = -stepZ;
      return {
        x,
        y,
        z,
        type,
        nx: normal[0],
        ny: normal[1],
        nz: normal[2],
        distance,
      };
    }
    if (x < -2 || z < -2 || y < -2 || x > World.SX + 2 || z > World.SZ + 2 || y > World.SY + 2) break;
    if (maxX < maxY && maxX < maxZ) {
      x += stepX;
      distance = maxX;
      maxX += deltaX;
      axis = 0;
    } else if (maxY < maxZ) {
      y += stepY;
      distance = maxY;
      maxY += deltaY;
      axis = 1;
    } else {
      z += stepZ;
      distance = maxZ;
      maxZ += deltaZ;
      axis = 2;
    }
  }
  return null;
}

export function intersectsBlock(bx, by, bz) {
  const p = player;
  const half = WIDTH / 2;
  return (
    bx + 1 > p.x - half && bx < p.x + half &&
    by + 1 > p.y && by < p.y + HEIGHT &&
    bz + 1 > p.z - half && bz < p.z + half
  );
}

export function teleport(x, y, z) {
  const p = player;
  p.x = x;
  p.y = y;
  p.z = z;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.onGround = false;
  unstick();
}

export function respawn(spawn) {
  const p = player;
  p.grav = 1;
  p.roll = 0;
  p.fly = false;
  p.pitch = -0.06;
  p.yaw = spawn.yaw ?? 0;
  teleport(spawn.x, spawn.y, spawn.z);
}
