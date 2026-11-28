/* AETHER — canvas 2D low-poly voxel renderer: sky, light, terrain, water, bloom. */
window.Renderer = (function () {
  'use strict';

  var ctx = null, W = 0, H = 0, f = 1;
  var eye = [0, 0, 0];
  var rx = 1, ry = 0, rz = 0;
  var ux = 0, uy = 1, uz = 0;
  var fx = 0, fy = 0, fz = -1;

  var SHADE = [0.88, 0.68, 1.0, 0.5, 0.95, 0.76];
  var LIGHT = [0.34, 0.56, 0.79, 1.0];
  var AO = [1, 0.84, 0.7, 0.58];
  var FOG = [0, 0.05, 0.12, 0.21, 0.33, 0.47, 0.62, 0.78];
  var LIST = [];
  var palCache = new Map();
  var palKey = -1e9;

  var atmo = {
    alt: 0, amb: [1, 1, 1], fogCol: [180, 210, 230], sunDir: [0, 1, 0],
    sunWarm: [0.1, 0.1, 0.2, 0.2, 0.13, 0.13], night: 0, sunCol: [255, 250, 235],
    horizon: [190, 220, 240], zenith: [50, 120, 200], mid: [120, 180, 235]
  };

  var stars = [], clouds = [], motes = [], sparkles = [];

  // ------------------------------------------------------------------ setup
  (function init() {
    var r = U.mulberry32(90210);
    for (var i = 0; i < 260; i++) {
      var u = r() * 2 - 1;
      var th = r() * Math.PI * 2;
      var s = Math.sqrt(1 - u * u);
      stars.push({ x: Math.cos(th) * s, y: Math.abs(u) * 0.98 + 0.02, z: Math.sin(th) * s, b: 0.35 + r() * 0.65, p: r() * 6.28 });
    }
    for (var c = 0; c < 30; c++) {
      var puffs = [];
      var n = 3 + Math.floor(r() * 4);
      for (var k = 0; k < n; k++) {
        puffs.push({ dx: (r() - 0.5) * 22, dy: (r() - 0.5) * 3.4, dz: (r() - 0.5) * 12, s: 4.5 + r() * 6.5 });
      }
      clouds.push({
        x: -60 + r() * 220, y: 62 + r() * 20, z: -60 + r() * 220,
        puffs: puffs, speed: 0.35 + r() * 0.7
      });
    }
    for (var m = 0; m < 170; m++) {
      var mx = 12 + r() * 72, mz = 12 + r() * 72;
      motes.push({
        x: mx, z: mz, y: 26 + r() * 16, p: r() * 6.28, s: 0.6 + r() * 1.2, sp: 0.3 + r() * 0.7
      });
    }
    for (var s2 = 0; s2 < 90; s2++) {
      sparkles.push({ x: r(), z: r() });
    }
  })();

  function computeAtmo(t) {
    var ang = t * Math.PI * 2 - Math.PI / 2;
    var alt = Math.sin(ang);
    atmo.alt = alt;
    var sd = U.norm3([Math.cos(ang), Math.sin(ang), 0.25]);
    atmo.sunDir = sd;
    atmo.night = U.smoothstep(0.04, -0.2, alt);

    var day = { z: [38, 106, 198], m: [92, 164, 230], h: [176, 216, 242] };
    var dusk = { z: [36, 40, 96], m: [196, 96, 100], h: [255, 164, 98] };
    var night = { z: [5, 9, 28], m: [12, 22, 52], h: [34, 56, 92] };
    var z, m, h, amb;
    if (alt >= 0) {
      var t1 = U.smoothstep(0.0, 0.34, alt);
      z = U.mix3(dusk.z, day.z, t1);
      m = U.mix3(dusk.m, day.m, t1);
      h = U.mix3(dusk.h, day.h, t1);
      amb = U.mix3([1.14, 0.82, 0.62], [0.98, 0.97, 0.94], t1);
    } else {
      var t2 = U.smoothstep(0.0, -0.28, alt);
      z = U.mix3(dusk.z, night.z, t2);
      m = U.mix3(dusk.m, night.m, t2);
      h = U.mix3(dusk.h, night.h, t2);
      amb = U.mix3([0.98, 0.72, 0.6], [0.36, 0.44, 0.66], t2);
    }
    atmo.zenith = z; atmo.mid = m; atmo.horizon = h;
    atmo.amb = amb;
    atmo.fogCol = U.mix3(h, [208, 228, 244], 0.1);
    atmo.sunCol = U.mix3([255, 146, 86], [255, 247, 224], U.smoothstep(-0.02, 0.3, alt));

    var warm = Math.max(0, 0.3 * (1 - Math.abs(alt))) + Math.max(0, 0.18 * (1 - U.smoothstep(0, 0.5, alt)));
    atmo.sunWarm = [
      Math.max(0, sd[0]) * warm,
      Math.max(0, -sd[0]) * warm,
      Math.max(0, sd[1]) * warm * 1.4,
      Math.max(0, -sd[1]) * warm * 0.4,
      Math.max(0, sd[2]) * warm,
      Math.max(0, -sd[2]) * warm
    ];
  }

  // ------------------------------------------------------------------ palette
  function colorFor(base, jit, fogB) {
    var full = (base * 3 + jit) * 8 + fogB;
    var col = palCache.get(full);
    if (col !== undefined) return col;
    var type = Math.floor(base / 96);
    var di = Math.floor(base / 16) % 6;
    var lb = Math.floor(base / 4) % 4;
    var ab = base % 4;
    var def = World.BLOCKS[type] || World.BLOCKS[3];
    var baseCol = di === 2 ? def.top : di === 3 ? def.bottom : def.side;
    var shade = SHADE[di] * (jit === 0 ? 0.88 : jit === 2 ? 1.12 : 1);
    var r, g, b;
    if (def.emissive) {
      r = baseCol[0] * (0.94 + shade * 0.16);
      g = baseCol[1] * (0.94 + shade * 0.16);
      b = baseCol[2] * (0.94 + shade * 0.16);
    } else {
      var lit = LIGHT[lb] * AO[ab] * shade + atmo.sunWarm[di] * (0.6 + 0.5 * lb / 3);
      if (type === World.WATER) {
        var wc = jit === 0 ? [96, 194, 192] : jit === 1 ? [52, 138, 176] : [32, 94, 148];
        r = wc[0] * atmo.amb[0] * (0.72 + 0.28 * shade);
        g = wc[1] * atmo.amb[1] * (0.72 + 0.28 * shade);
        b = wc[2] * atmo.amb[2] * (0.72 + 0.28 * shade);
      } else {
        r = baseCol[0] * atmo.amb[0] * lit;
        g = baseCol[1] * atmo.amb[1] * lit;
        b = baseCol[2] * atmo.amb[2] * lit;
      }
    }
    var fa = FOG[fogB];
    r = r * (1 - fa) + atmo.fogCol[0] * fa;
    g = g * (1 - fa) + atmo.fogCol[1] * fa;
    b = b * (1 - fa) + atmo.fogCol[2] * fa;
    col = U.rgb([U.clamp(r, 0, 255), U.clamp(g, 0, 255), U.clamp(b, 0, 255)]);
    palCache.set(full, col);
    return col;
  }

  // ------------------------------------------------------------------ camera
  function setCamera(cam) {
    var yaw = cam.yaw, pitch = cam.pitch, roll = cam.roll || 0;
    var cp = Math.cos(pitch), sp = Math.sin(pitch);
    var sy = Math.sin(yaw), cy = Math.cos(yaw);
    eye[0] = cam.x; eye[1] = cam.y; eye[2] = cam.z;
    fx = -sy * cp; fy = sp; fz = -cy * cp;
    var r0x = cy, r0y = 0, r0z = -sy;
    var u0x = r0y * fz - r0z * fy;
    var u0y = r0z * fx - r0x * fz;
    var u0z = r0x * fy - r0y * fx;
    var cr = Math.cos(roll), sr = Math.sin(roll);
    rx = r0x * cr + u0x * sr; ry = r0y * cr + u0y * sr; rz = r0z * cr + u0z * sr;
    ux = u0x * cr - r0x * sr; uy = u0y * cr - r0y * sr; uz = u0z * cr - r0z * sr;
    var fov = cam.fov || (68 * Math.PI / 180);
    f = (H / 2) / Math.tan(fov / 2);
    return { yaw: yaw, pitch: pitch, roll: roll };
  }

  function projPoint(x, y, z, out) {
    var dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
    var cz = dx * fx + dy * fy + dz * fz;
    if (cz < 0.25) return false;
    var inv = f / cz;
    out[0] = W / 2 + (dx * rx + dy * ry + dz * rz) * inv;
    out[1] = H / 2 - (dx * ux + dy * uy + dz * uz) * inv;
    out[2] = cz;
    return true;
  }

  // ------------------------------------------------------------------ sky
  function drawSky(t, cam) {
    var roll = cam.roll || 0;
    ctx.save();
    if (roll) {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(roll);
      ctx.translate(-W / 2, -H / 2);
    }
    var g = ctx.createLinearGradient(0, -H * 0.25, 0, H * 1.05);
    g.addColorStop(0, U.rgb(atmo.zenith));
    g.addColorStop(0.46, U.rgb(atmo.mid));
    g.addColorStop(0.78, U.rgb(atmo.horizon));
    g.addColorStop(1, U.rgb(U.mix3(atmo.horizon, [12, 20, 32], 0.25)));
    ctx.fillStyle = g;
    ctx.fillRect(-W, -H, W * 3, H * 3);
    ctx.restore();

    // stars
    var starA = U.smoothstep(0.08, -0.14, atmo.alt);
    if (starA > 0.01) {
      var tmp = [0, 0, 0];
      for (var i = 0; i < stars.length; i++) {
        var s = stars[i];
        if (!projPoint(eye[0] + s.x * 300, eye[1] + s.y * 300, eye[2] + s.z * 300, tmp)) continue;
        var tw = 0.65 + 0.35 * Math.sin(t * 90 + s.p);
        var a = starA * s.b * tw;
        ctx.fillStyle = 'rgba(226,240,255,' + a.toFixed(3) + ')';
        var sz = s.b > 0.85 ? 2 : 1;
        ctx.fillRect(tmp[0], tmp[1], sz, sz);
      }
    }

    // aurora ribbons
    if (atmo.night > 0.25) {
      drawAurora(t, cam);
    }

    // moon then sun
    var tmp2 = [0, 0, 0];
    var sd = atmo.sunDir;
    if (projPoint(eye[0] - sd[0] * 400, eye[1] - sd[1] * 400, eye[2] - sd[2] * 400, tmp2)) {
      var mr = Math.max(4, f * 0.011);
      var mg = ctx.createRadialGradient(tmp2[0], tmp2[1], 0, tmp2[0], tmp2[1], mr * 9);
      mg.addColorStop(0, 'rgba(210,232,255,0.30)');
      mg.addColorStop(0.25, 'rgba(160,200,255,0.12)');
      mg.addColorStop(1, 'rgba(120,170,255,0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(tmp2[0], tmp2[1], mr * 9, 0, 6.2832); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(232,241,255,0.94)';
      ctx.beginPath(); ctx.arc(tmp2[0], tmp2[1], mr, 0, 6.2832); ctx.fill();
      ctx.fillStyle = 'rgba(178,196,224,0.35)';
      ctx.beginPath(); ctx.arc(tmp2[0] - mr * 0.3, tmp2[1] - mr * 0.2, mr * 0.28, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.arc(tmp2[0] + mr * 0.34, tmp2[1] + mr * 0.3, mr * 0.19, 0, 6.2832); ctx.fill();
    }
    if (projPoint(eye[0] + sd[0] * 400, eye[1] + sd[1] * 400, eye[2] + sd[2] * 400, tmp2)) {
      var sr = Math.max(5, f * 0.014);
      var gg = ctx.createRadialGradient(tmp2[0], tmp2[1], 0, tmp2[0], tmp2[1], sr * 14);
      gg.addColorStop(0, U.rgba(atmo.sunCol, 0.85));
      gg.addColorStop(0.08, U.rgba(atmo.sunCol, 0.42));
      gg.addColorStop(0.3, U.rgba(atmo.sunCol, 0.12));
      gg.addColorStop(1, U.rgba(atmo.sunCol, 0));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(tmp2[0], tmp2[1], sr * 14, 0, 6.2832); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = U.rgba(U.mix3(atmo.sunCol, [255, 255, 255], 0.55), 0.98);
      ctx.beginPath(); ctx.arc(tmp2[0], tmp2[1], sr, 0, 6.2832); ctx.fill();
    }

    drawClouds(t);
  }

  function drawAurora(t, cam) {
    ctx.save();
    var roll = cam.roll || 0;
    if (roll) {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(roll);
      ctx.translate(-W / 2, -H / 2);
    }
    ctx.globalCompositeOperation = 'lighter';
    var shift = (cam.yaw * 420) % (W * 2);
    for (var b = 0; b < 4; b++) {
      var col = b % 2 === 0 ? [80, 235, 205] : [130, 130, 255];
      var a = (0.055 + 0.02 * Math.sin(t * 3 + b)) * atmo.night;
      var by = H * (0.18 + b * 0.055);
      ctx.beginPath();
      ctx.moveTo(-W * 0.2, by);
      for (var x = -W * 0.2; x <= W * 1.2; x += W * 0.08) {
        var wob = Math.sin(x * 0.006 + t * 1.7 + b * 1.3 + shift * 0.004) * H * 0.03;
        ctx.lineTo(x, by + wob);
      }
      for (var x2 = W * 1.2; x2 >= -W * 0.2; x2 -= W * 0.08) {
        var wob2 = Math.sin(x2 * 0.006 + t * 1.7 + b * 1.3 + 1.4 + shift * 0.004) * H * 0.05;
        ctx.lineTo(x2, by + H * 0.1 + wob2);
      }
      ctx.closePath();
      var gr = ctx.createLinearGradient(0, by, 0, by + H * 0.14);
      gr.addColorStop(0, U.rgba(col, a * 1.4));
      gr.addColorStop(0.45, U.rgba(col, a));
      gr.addColorStop(1, U.rgba(col, 0));
      ctx.fillStyle = gr;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawClouds(t) {
    var tmp = [0, 0, 0];
    var list = [];
    for (var i = 0; i < clouds.length; i++) {
      var c = clouds[i];
      var cw = c.x + Math.sin(t * 0.03 + i) * 6;
      if (!projPoint(cw, c.y, c.z, tmp)) continue;
      if (tmp[0] < -W || tmp[0] > W * 2 || tmp[1] < -H || tmp[1] > H * 1.4) continue;
      list.push({ c: c, sx: tmp[0], sy: tmp[1], d: tmp[2], cw: cw });
    }
    list.sort(function (a, b) { return b.d - a.d; });
    var tint = U.mix3([255, 255, 255], atmo.sunCol, 0.18);
    tint = U.mix3(tint, [255, 190, 190], U.smoothstep(0.34, 0.0, Math.abs(atmo.alt)) * 0.4);
    var shadow = U.mix3(tint, atmo.horizon, 0.32);
    var alpha = 0.85 * (0.5 + 0.5 * U.smoothstep(-0.35, 0.15, atmo.alt));
    for (var j = 0; j < list.length; j++) {
      var it = list[j];
      var sc = f / it.d;
      ctx.globalAlpha = alpha;
      for (var p = 0; p < it.c.puffs.length; p++) {
        var pf = it.c.puffs[p];
        var px = it.sx + pf.dx * sc;
        var py = it.sy - pf.dy * sc;
        var prx = pf.s * sc;
        var pry = pf.s * 0.6 * sc;
        if (prx < 0.7) continue;
        ctx.fillStyle = U.rgb(shadow);
        ctx.beginPath();
        ctx.ellipse(px, py + pry * 0.34, prx * 0.98, pry * 0.9, 0, 0, 6.2832);
        ctx.fill();
        ctx.fillStyle = U.rgb(tint);
        ctx.beginPath();
        ctx.ellipse(px, py, prx, pry, 0, 0, 6.2832);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(px - prx * 0.18, py - pry * 0.22, prx * 0.62, pry * 0.66, 0, 0, 6.2832);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ terrain
  function drawTerrain() {
    LIST.length = 0;
    var t = [0, 0, 0];
    var maxD2 = 122 * 122;
    World.chunks.forEach(function (mesh) {
      var ccx = mesh.cx * World.CS + World.CS / 2;
      var ccz = mesh.cz * World.CS + World.CS / 2;
      var ddx = ccx - eye[0], ddz = ccz - eye[2];
      var cd2 = ddx * ddx + ddz * ddz;
      if (cd2 > 132 * 132) return;
      var quads = mesh.opaque, wquads = mesh.water;
      collect(quads); collect(wquads);
      function collect(arr) {
        for (var i = 0; i < arr.length; i++) {
          var q = arr[i];
          var dx = q.x - eye[0], dy = q.y - eye[1], dz = q.z - eye[2];
          if (dx * dx + dy * dy + dz * dz > maxD2) continue;
          // backface
          if (!q.ds && q.nx * -dx + q.ny * -dy + q.nz * -dz <= 0.0001) continue;
          // quick frustum-ish rejection
          var depth = dx * fx + dy * fy + dz * fz;
          if (depth < -3) continue;
          if (!projectQuad(q)) continue;
          LIST.push(q);
        }
      }
    });
    LIST.sort(function (a, b) { return b._d - a._d; });

    var lastCol = '';
    for (var i = 0; i < LIST.length; i++) {
      var q = LIST[i];
      var p = q._p;
      var ddx = q.x - eye[0], ddy = q.y - eye[1], ddz = q.z - eye[2];
      var dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
      var fb = Math.min(7, Math.floor(dist / 11.5));
      var col = colorFor(q.key, q.jit, fb);
      var water = q.water;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[2], p[3]);
      ctx.lineTo(p[4], p[5]);
      ctx.lineTo(p[6], p[7]);
      ctx.closePath();
      if (col !== lastCol) { ctx.fillStyle = col; lastCol = col; }
      if (water) {
        ctx.globalAlpha = q.alpha;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fill();
      }
      if (q._size > 16 && !water) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    LIST.length = 0;
  }

  function projectQuad(q) {
    var cr = q.corners;
    var p = q._p || (q._p = new Float32Array(8));
    var dsum = 0, minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (var i = 0; i < 4; i++) {
      var dx = cr[i * 3] - eye[0], dy = cr[i * 3 + 1] - eye[1], dz = cr[i * 3 + 2] - eye[2];
      var cz = dx * fx + dy * fy + dz * fz;
      if (cz < 0.3) return false;
      var inv = f / cz;
      var sx = W / 2 + (dx * rx + dy * ry + dz * rz) * inv;
      var sy = H / 2 - (dx * ux + dy * uy + dz * uz) * inv;
      p[i * 2] = sx; p[i * 2 + 1] = sy;
      dsum += cz;
      if (sx < minx) minx = sx;
      if (sx > maxx) maxx = sx;
      if (sy < miny) miny = sy;
      if (sy > maxy) maxy = sy;
    }
    if (maxx < -16 || minx > W + 16 || maxy < -16 || miny > H + 16) return false;
    q._d = dsum * 0.25;
    q._size = Math.max(maxx - minx, maxy - miny);
    return true;
  }

  // ------------------------------------------------------------------ extras
  function drawHighlight(target) {
    if (!target) return;
    var tx = target.x, ty = target.y, tz = target.z;
    var c = [
      [tx, ty, tz], [tx + 1, ty, tz], [tx + 1, ty, tz + 1], [tx, ty, tz + 1],
      [tx, ty + 1, tz], [tx + 1, ty + 1, tz], [tx + 1, ty + 1, tz + 1], [tx, ty + 1, tz + 1]
    ];
    var pts = [], tmp = [0, 0, 0];
    for (var i = 0; i < 8; i++) {
      if (!projPoint(c[i][0], c[i][1], c[i][2], tmp)) return;
      pts.push([tmp[0], tmp[1]]);
    }
    var edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (var e = 0; e < edges.length; e++) {
      var a = pts[edges[e][0]], b = pts[edges[e][1]];
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    }
    ctx.stroke();

    // faint face fill
    var faces = target.nx ? (target.nx > 0 ? [1, 5, 6, 2] : [0, 4, 7, 3]) :
      target.ny ? (target.ny > 0 ? [4, 5, 6, 7] : [0, 1, 2, 3]) :
        (target.nz > 0 ? [3, 2, 6, 7] : [0, 1, 5, 4]);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(pts[faces[0]][0], pts[faces[0]][1]);
    for (var fi = 1; fi < 4; fi++) ctx.lineTo(pts[faces[fi]][0], pts[faces[fi]][1]);
    ctx.closePath();
    ctx.fill();
  }

  function drawBloom(t) {
    var glows = World.glowList();
    var night = atmo.night;
    var strength = 0.18 + 0.62 * night;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var tmp = [0, 0, 0];
    var shown = 0;
    for (var i = 0; i < glows.length && shown < 90; i++) {
      var g = glows[i];
      var dx = g.x - eye[0], dy = g.y - eye[1], dz = g.z - eye[2];
      var d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 70 * 70) continue;
      if (!projPoint(g.x, g.y, g.z, tmp)) continue;
      var def = World.BLOCKS[g.type];
      var gc = def.glowColor;
      var dist = Math.sqrt(d2);
      var a = (1 - dist / 70) * strength * 0.7;
      a *= U.clamp((dist - 1.4) / 3.2, 0, 1);
      var rad = (2.0 + 4.6 * (1 - dist / 70)) * (f / Math.max(2.4, tmp[2]));
      if (rad < 3) rad = 3;
      if (rad > 190) rad = 190;
      var gr = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], rad);
      gr.addColorStop(0, U.rgba(gc, a));
      gr.addColorStop(0.4, U.rgba(gc, a * 0.35));
      gr.addColorStop(1, U.rgba(gc, 0));
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(tmp[0], tmp[1], rad, 0, 6.2832); ctx.fill();
      shown++;
    }
    ctx.restore();
  }

  function drawParticles(parts, t) {
    if (!parts || !parts.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var tmp = [0, 0, 0];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!projPoint(p.x, p.y, p.z, tmp)) continue;
      var a = U.clamp(p.life / p.maxLife, 0, 1) * 0.9;
      var s = Math.max(1, p.size * f / tmp[2]);
      ctx.fillStyle = U.rgba(p.col, a);
      ctx.fillRect(tmp[0] - s / 2, tmp[1] - s / 2, s, s);
    }
    ctx.restore();
  }

  function drawMotes(t, camObj) {
    if (atmo.night < 0.18) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var tmp = [0, 0, 0];
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      var dx = m.x - eye[0], dz = m.z - eye[2];
      if (dx * dx + dz * dz > 42 * 42) continue;
      var wob = Math.sin(t * m.sp + m.p) * 1.4;
      var px = m.x + wob, py = m.y + Math.sin(t * 0.9 + m.p * 2.1) * 0.9, pz = m.z + Math.cos(t * m.sp * 0.8 + m.p) * 1.4;
      if (!projPoint(px, py, pz, tmp)) continue;
      var s = Math.max(1.2, 0.09 * f / tmp[2]);
      var a = atmo.night * (0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2.4 + m.p * 3)));
      var gr = ctx.createRadialGradient(tmp[0], tmp[1], 0, tmp[0], tmp[1], s * 4);
      gr.addColorStop(0, 'rgba(214,255,190,' + a.toFixed(3) + ')');
      gr.addColorStop(0.35, 'rgba(170,255,160,' + (a * 0.35).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(140,255,150,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(tmp[0], tmp[1], s * 4, 0, 6.2832); ctx.fill();
    }
    ctx.restore();
  }

  function drawWaterSparkle(t) {
    var tops = World.waterTops();
    if (!tops.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var tmp = [0, 0, 0];
    var count = 0;
    for (var i = 0; i < sparkles.length && count < 46; i++) {
      var s = sparkles[i];
      var idx = Math.floor((s.x + t * 0.004) * tops.length) % tops.length;
      var p = tops[idx];
      var dx = p.x - eye[0], dz = p.z - eye[2];
      if (dx * dx + dz * dz > 46 * 46) continue;
      var ph = (t * 0.6 + s.z * 6.28) % 6.28;
      var a = Math.max(0, Math.sin(ph)) * 0.5;
      if (a < 0.03) continue;
      if (!projPoint(p.x + Math.sin(ph * 2) * 0.6, p.y + 0.01, p.z, tmp)) continue;
      var r = Math.max(1, 0.05 * f / tmp[2]);
      ctx.fillStyle = 'rgba(225,246,255,' + a.toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(tmp[0], tmp[1], r, 0, 6.2832); ctx.fill();
      count++;
    }
    ctx.restore();
  }

  function horizonY() {
    var tmp = [0, 0, 0];
    var hx = fx, hz = fz;
    var l = Math.sqrt(hx * hx + hz * hz) || 1;
    if (!projPoint(eye[0] + hx / l * 220, eye[1], eye[2] + hz / l * 220, tmp)) return H * 0.5;
    return tmp[1];
  }

  function drawHaze() {
    var hy = horizonY();
    var band = H * 0.2;
    var g = ctx.createLinearGradient(0, hy - band, 0, hy + band);
    g.addColorStop(0, U.rgba(atmo.fogCol, 0));
    g.addColorStop(0.46, U.rgba(atmo.fogCol, 0.3));
    g.addColorStop(0.54, U.rgba(atmo.fogCol, 0.24));
    g.addColorStop(1, U.rgba(atmo.fogCol, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, hy - band, W, band * 2);
  }

  function drawGrade(camObj) {
    // gentle cinematic wash
    var warm = U.smoothstep(0.32, 0.0, Math.abs(atmo.alt));
    ctx.fillStyle = U.rgba(U.mix3([255, 176, 120], [120, 180, 255], U.clamp(atmo.night, 0, 1)), 0.045 + 0.03 * warm);
    ctx.fillRect(0, 0, W, H);
    // vignette
    var vg = ctx.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.22, W / 2, H * 0.48, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.72, 'rgba(4,8,16,0.12)');
    vg.addColorStop(1, 'rgba(3,6,12,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }

  function underwater() {
    var t = World.get(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]));
    if (t !== World.WATER) return;
    ctx.fillStyle = 'rgba(28,86,138,0.42)';
    ctx.fillRect(0, 0, W, H);
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(10,30,50,0.35)');
    g.addColorStop(0.5, 'rgba(30,100,150,0.05)');
    g.addColorStop(1, 'rgba(6,20,36,0.4)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // ------------------------------------------------------------------ public
  function render(g, c2d, cw, ch, cam, dt) {
    ctx = c2d; W = cw; H = ch;
    computeAtmo(g.time);
    var pk = Math.round(g.time * 900);
    if (pk !== palKey) { palKey = pk; palCache.clear(); }
    var info = setCamera(cam);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawSky(g.clock, info);
    drawTerrain();
    drawWaterSparkle(g.clock);
    drawHighlight(g.target);
    drawBloom(g.clock);
    drawParticles(g.particles, g.clock);
    drawMotes(g.clock, cam);
    underwater();
    drawHaze();
    drawGrade(cam);
  }

  return { render: render, atmo: atmo, project: projPoint, setCamera: setCamera, eye: eye };
})();
