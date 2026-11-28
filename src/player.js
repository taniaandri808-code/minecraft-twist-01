/* AETHER — player physics with two-way gravity, collision, raycasting. */
window.Player = (function () {
  'use strict';
  var GRAV = 26, JUMP = 8.4, MAXFALL = 34;
  var P = {
    x: 48.5, y: 40, z: 48.5,
    vx: 0, vy: 0, vz: 0,
    yaw: 0.9, pitch: -0.12,
    grav: 1,               // +1 = gravity pulls down, -1 = pulls up
    onGround: false,
    fly: false,
    inWater: false,
    roll: 0,
    bob: 0,
    walkPhase: 0
  };

  function solid(x, y, z) {
    var t = World.get(Math.floor(x), Math.floor(y), Math.floor(z));
    return t !== 0 && t !== World.WATER;
  }

  function collides(px, py, pz) {
    var y0 = P.grav > 0 ? py : py - 1.8;
    var y1 = y0 + 1.8;
    var x0 = px - 0.3, x1 = px + 0.3;
    var z0 = pz - 0.3, z1 = pz + 0.3;
    var ix0 = Math.floor(x0), ix1 = Math.floor(x1 - 1e-6);
    var iy0 = Math.floor(y0), iy1 = Math.floor(y1 - 1e-6);
    var iz0 = Math.floor(z0), iz1 = Math.floor(z1 - 1e-6);
    for (var y = iy0; y <= iy1; y++) {
      for (var z = iz0; z <= iz1; z++) {
        for (var x = ix0; x <= ix1; x++) {
          if (solid(x + 0.5, y + 0.5, z + 0.5)) return true;
        }
      }
    }
    return false;
  }

  function eye() {
    return [P.x, P.y + 1.62 * P.grav, P.z];
  }

  function unstick() {
    var tries = 0;
    while (collides(P.x, P.y, P.z) && tries < 120) {
      P.y += 0.08 * P.grav;
      tries++;
    }
    if (collides(P.x, P.y, P.z)) {
      tries = 0;
      while (collides(P.x, P.y, P.z) && tries < 160) { P.y -= 0.08 * P.grav; tries++; }
    }
  }

  // moves with substeps, resolving per axis
  function move(dx, dy, dz) {
    var steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.045));
    var sx = dx / steps, sy = dy / steps, sz = dz / steps;
    var hitY = 0, grounded = false;
    for (var i = 0; i < steps; i++) {
      if (sx !== 0) {
        P.x += sx;
        if (collides(P.x, P.y, P.z)) { P.x -= sx; P.vx = 0; sx = 0; }
      }
      if (sz !== 0) {
        P.z += sz;
        if (collides(P.x, P.y, P.z)) { P.z -= sz; P.vz = 0; sz = 0; }
      }
      if (sy !== 0) {
        P.y += sy;
        if (collides(P.x, P.y, P.z)) {
          P.y -= sy;
          if (Math.sign(sy) === P.grav) grounded = true;
          P.vy = 0;
          sy = 0;
        }
      }
    }
    return grounded;
  }

  function update(dt, input) {
    var p = P;
    var speed = p.fly ? (input.sprint ? 17 : 9.5) : (input.sprint ? 6.6 : 4.5);
    var sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    var fw = (input.fwd ? 1 : 0) - (input.back ? 1 : 0);
    var rt = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    var wx = -sy * fw + cy * rt;
    var wz = -cy * fw - sy * rt;
    var wl = Math.sqrt(wx * wx + wz * wz);
    if (wl > 0) { wx /= wl; wz /= wl; }
    var targetX = wx * speed, targetZ = wz * speed;
    var accel = p.fly ? 12 : (p.onGround ? 16 : (p.inWater ? 8 : 5.5));
    var k = Math.min(1, dt * accel);
    p.vx += (targetX - p.vx) * k;
    p.vz += (targetZ - p.vz) * k;

    var feetBlock = World.get(Math.floor(p.x), Math.floor(p.grav > 0 ? p.y + 0.95 : p.y - 0.95), Math.floor(p.z));
    p.inWater = feetBlock === World.WATER;

    if (p.fly) {
      var want = (input.jump ? 1 : 0) - (input.descend ? 1 : 0);
      p.vy += (want * 9 - p.vy) * Math.min(1, dt * 10);
      p.onGround = false;
    } else {
      if (p.inWater) {
        p.vy -= GRAV * p.grav * dt * 0.22;
        p.vy *= 0.94;
        if (input.jump) p.vy = 4.2 * p.grav;
        p.vx *= 0.985; p.vz *= 0.985;
      } else {
        p.vy -= GRAV * p.grav * dt;
        if (input.jump && p.onGround) p.vy = JUMP * p.grav;
      }
      p.vy = U.clamp(p.vy, -MAXFALL, MAXFALL);
    }

    var wasGround = p.onGround;
    var grounded = move(p.vx * dt, p.vy * dt, p.vz * dt);
    if (!p.fly) {
      if (grounded) p.onGround = true;
      else if (wasGround) {
        // probe a hair along gravity to keep grounded state stable while walking
        p.onGround = collides(p.x, p.y - 0.06 * p.grav, p.z);
      } else p.onGround = false;
    }

    // keep the player inside the playable volume
    if (p.y < 1.2) { p.y = 1.2; if (p.vy < 0) p.vy = 0; }
    if (p.y > World.SY - 4) { p.y = World.SY - 4; if (p.vy > 0) p.vy = 0; }
    p.x = U.clamp(p.x, 1, World.SX - 1);
    p.z = U.clamp(p.z, 1, World.SZ - 1);

    // camera roll + walking bob
    var rollTarget = p.grav > 0 ? 0 : Math.PI;
    var rdiff = rollTarget - p.roll;
    while (rdiff > Math.PI) rdiff -= Math.PI * 2;
    while (rdiff < -Math.PI) rdiff += Math.PI * 2;
    p.roll += rdiff * Math.min(1, dt * 7.5);
    var moving = Math.abs(p.vx) + Math.abs(p.vz) > 0.8;
    p.walkPhase += dt * (moving ? (input.sprint ? 13 : 9) : 0);
    var bobTarget = (p.onGround && moving) ? Math.sin(p.walkPhase) * 0.045 : 0;
    p.bob += (bobTarget - p.bob) * Math.min(1, dt * 10);
  }

  function flip() {
    P.grav = -P.grav;
    P.vy = 2.2 * P.grav;
    P.onGround = false;
    unstick();
    return P.grav;
  }

  // voxel DDA; returns hit block + face normal
  function raycast(maxDist) {
    var e = eye();
    var cp = Math.cos(P.pitch);
    var dx = -Math.sin(P.yaw) * cp;
    var dy = Math.sin(P.pitch);
    var dz = -Math.cos(P.yaw) * cp;
    var x = Math.floor(e[0]), y = Math.floor(e[1]), z = Math.floor(e[2]);
    var stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    var tDeltaX = Math.abs(1 / (dx || 1e-9));
    var tDeltaY = Math.abs(1 / (dy || 1e-9));
    var tDeltaZ = Math.abs(1 / (dz || 1e-9));
    var tMaxX = ((dx > 0 ? (x + 1 - e[0]) : (e[0] - x)) || 1e-9) * tDeltaX;
    var tMaxY = ((dy > 0 ? (y + 1 - e[1]) : (e[1] - y)) || 1e-9) * tDeltaY;
    var tMaxZ = ((dz > 0 ? (z + 1 - e[2]) : (e[2] - z)) || 1e-9) * tDeltaZ;
    var face = 0, t = 0, guard = 0;
    while (t < maxDist && guard++ < 200) {
      var bt = World.get(x, y, z);
      if (bt !== 0 && bt !== World.WATER) {
        return { x: x, y: y, z: z, type: bt, nx: face === 1 ? 1 : face === 2 ? -1 : 0, ny: face === 3 ? 1 : face === 4 ? -1 : 0, nz: face === 5 ? 1 : face === 6 ? -1 : 0 };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) { x += stepX; t = tMaxX; tMaxX += tDeltaX; face = stepX > 0 ? 2 : 1; }
      else if (tMaxY < tMaxZ) { y += stepY; t = tMaxY; tMaxY += tDeltaY; face = stepY > 0 ? 4 : 3; }
      else { z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; face = stepZ > 0 ? 6 : 5; }
    }
    return null;
  }

  function teleport(x, y, z) {
    P.x = x; P.y = y; P.z = z; P.vx = P.vy = P.vz = 0;
    P.onGround = false;
    unstick();
  }

  return {
    P: P, update: update, flip: flip, raycast: raycast, teleport: teleport,
    eye: eye, collides: collides, unstick: unstick
  };
})();
