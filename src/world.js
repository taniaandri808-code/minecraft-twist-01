/* AETHER — block palette, procedural island generation, chunk meshing, save edits. */
(function () {
  'use strict';

  var SX = 96, SY = 64, SZ = 96, CS = 16, SEA = 22;

  // type ids
  var AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, SAND = 4, WATER = 5,
    LOG = 6, LEAVES = 7, SNOW = 8, CRYSTAL = 9, GLOW = 10, PLANKS = 11, BASALT = 12;

  var BLOCKS = [
    null,
    { name: 'Grass', top: [112, 158, 72], side: [92, 132, 58], bottom: [120, 88, 58] },
    { name: 'Dirt', top: [132, 98, 64], side: [124, 92, 60], bottom: [112, 82, 54] },
    { name: 'Stone', top: [138, 146, 158], side: [124, 132, 146], bottom: [112, 120, 134] },
    { name: 'Sand', top: [228, 210, 166], side: [216, 198, 154], bottom: [198, 180, 140] },
    { name: 'Water', top: [48, 118, 178], side: [40, 102, 158], bottom: [32, 88, 140], liquid: true },
    { name: 'Log', top: [178, 142, 94], side: [108, 78, 52], bottom: [178, 142, 94] },
    { name: 'Leaves', top: [96, 152, 68], side: [78, 128, 58], bottom: [66, 112, 52] },
    { name: 'Snow', top: [242, 248, 254], side: [224, 236, 246], bottom: [208, 222, 236] },
    { name: 'Crystal', top: [140, 244, 255], side: [104, 222, 246], bottom: [86, 198, 232], emissive: true, glowColor: [120, 234, 255] },
    { name: 'Glowstone', top: [255, 220, 148], side: [250, 202, 120], bottom: [236, 186, 104], emissive: true, glowColor: [255, 198, 112] },
    { name: 'Planks', top: [214, 170, 116], side: [198, 152, 100], bottom: [184, 138, 90] },
    { name: 'Basalt', top: [96, 102, 120], side: [84, 90, 108], bottom: [72, 78, 94] },
    { name: 'Fern', top: [104, 168, 84], side: [88, 146, 70], bottom: [70, 120, 58] }
  ];
  var FERN = 13;
  var plantsByChunk = new Map();
  var lakeCenter = { x: SX * 0.355, z: SZ * 0.585 };

  var blocks = new Uint8Array(SX * SY * SZ);
  var topY = new Int16Array(SX * SZ);
  var heights = new Int16Array(SX * SZ);
  var chunks = new Map();
  var glowList = [];
  var waterTops = [];
  var edits = new Map();
  var seed = 1234567;
  var DIRS = [
    { a: 0, s: 1, u: 2, v: 1, nx: 1, ny: 0, nz: 0 },
    { a: 0, s: -1, u: 2, v: 1, nx: -1, ny: 0, nz: 0 },
    { a: 1, s: 1, u: 0, v: 2, nx: 0, ny: 1, nz: 0 },
    { a: 1, s: -1, u: 0, v: 2, nx: 0, ny: -1, nz: 0 },
    { a: 2, s: 1, u: 0, v: 1, nx: 0, ny: 0, nz: 1 },
    { a: 2, s: -1, u: 0, v: 1, nx: 0, ny: 0, nz: -1 }
  ];
  var FACES = 16, SH_Z = 8;

  function IDX(x, y, z) { return x + SX * (z + SZ * y); }
  function inb(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < SX && y < SY && z < SZ; }
  function get(x, y, z) { return inb(x, y, z) ? blocks[IDX(x, y, z)] : AIR; }
  function isOpaque(t) { return t !== AIR && t !== WATER; }

  function lightBucket(x, y, z) {
    if (!inb(x, y, z)) return 3;
    var t = topY[x + z * SX];
    var l = y >= t ? 1 : Math.max(0.3, 1 - (t - y) * 0.085);
    return l < 0.46 ? 0 : l < 0.7 ? 1 : l < 0.89 ? 2 : 3;
  }

  function occluded(x, y, z) { return isOpaque(get(x, y, z)) ? 1 : 0; }

  function aoBucket(ax, ay, az, d) {
    var ua = d.u, va = d.v;
    var p = [0, 0, 0];
    var sum = 0;
    var AF = [1, 0.9, 0.78, 0.64];
    for (var ci = 0; ci < 4; ci++) {
      var sa = (ci === 0 || ci === 3) ? -1 : 1;
      var sb = (ci < 2) ? -1 : 1;
      p[0] = ax; p[1] = ay; p[2] = az;
      p[ua] += sa;
      var s1 = occluded(p[0], p[1], p[2]);
      p[0] = ax; p[1] = ay; p[2] = az;
      p[va] += sb;
      var s2 = occluded(p[0], p[1], p[2]);
      p[0] = ax; p[1] = ay; p[2] = az;
      p[ua] += sa; p[va] += sb;
      var s3 = occluded(p[0], p[1], p[2]);
      var o = (s1 && s2) ? 3 : (s1 + s2 + s3);
      sum += AF[o];
    }
    var avg = sum / 4;
    return U.clamp(Math.round((1 - avg) / 0.1), 0, 3);
  }

  // ---------------------------------------------------------------- generation
  function generate(s) {
    seed = s | 0;
    blocks.fill(0);
    edits.clear();
    var rng = U.mulberry32(seed ^ 0x9e3779b9);
    var x, y, z, i;

    for (z = 0; z < SZ; z++) {
      for (x = 0; x < SX; x++) {
        var dx = (x + 0.5 - SX / 2) / (SX * 0.5);
        var dz = (z + 0.5 - SZ / 2) / (SZ * 0.5);
        var d = Math.sqrt(dx * dx + dz * dz);
        var island = U.smoothstep(1.06, 0.46, d);
        var roll = U.fbm(x * 0.027, z * 0.027, 4, seed + 7);
        var detail = U.fbm(x * 0.085, z * 0.085, 2, seed + 55);
        var ridge = 1 - Math.abs(U.fbm(x * 0.0115 + 11, z * 0.0115 - 7, 3, seed + 19) * 2 - 1);
        var mountMask = U.smoothstep(0.5, 0.86, U.fbm(x * 0.0075 + 50, z * 0.0075 + 20, 2, seed + 71));
        var h = 16.0 + island * (8.5 + roll * 10.5 + detail * 2.5);
        h += island * Math.pow(ridge, 3.2) * mountMask * 20;
        h += (U.hash2i(x, z, seed + 3) - 0.5) * 1.6 * island;
        heights[x + z * SX] = U.clamp(Math.round(h), 4, SY - 12);
      }
    }

    // hero features: a sheltered lake with a crystal islet + a guaranteed peak
    var mtCX = SX * 0.705, mtCZ = SZ * 0.275, mtR = 21;
    for (z = 0; z < SZ; z++) {
      for (x = 0; x < SX; x++) {
        var idx2 = x + z * SX;
        var h0 = heights[idx2];
        var dl = Math.sqrt(Math.pow((x - lakeCenter.x) / 16.5, 2) + Math.pow((z - lakeCenter.z) / 13.5, 2));
        var lakeMask = U.smoothstep(1.06, 0.42, dl);
        h0 = h0 * (1 - lakeMask) + 17.2 * lakeMask;
        var il = Math.sqrt(Math.pow((x - lakeCenter.x) / 4.2, 2) + Math.pow((z - lakeCenter.z) / 3.6, 2));
        if (il < 1) h0 = Math.max(h0, 24.8 - il * 2.2);
        var dm = Math.sqrt(Math.pow((x - mtCX) / mtR, 2) + Math.pow((z - mtCZ) / mtR, 2));
        if (dm < 1) h0 += Math.pow(1 - dm, 1.9) * 16;
        heights[idx2] = U.clamp(Math.round(h0), 4, SY - 12);
      }
    }

    for (z = 0; z < SZ; z++) {
      for (x = 0; x < SX; x++) {
        var hh = heights[x + z * SX];
        var hn = heights[x + U.clamp(z, 0, SZ - 1)]; // replaced below
        var hE = heights[U.clamp(x + 1, 0, SX - 1) + z * SX];
        var hW = heights[U.clamp(x - 1, 0, SX - 1) + z * SX];
        var hS = heights[x + U.clamp(z + 1, 0, SZ - 1) * SX];
        var hN = heights[x + U.clamp(z - 1, 0, SZ - 1) * SX];
        var slope = Math.max(Math.abs(hh - hE), Math.abs(hh - hW), Math.abs(hh - hS), Math.abs(hh - hN));
        var top;
        if (hh <= SEA + 1) top = SAND;
        else if (hh >= 40) top = SNOW;
        else if (slope >= 5) top = STONE;
        else top = GRASS;
        var sub = (top === SAND) ? SAND : (top === SNOW ? SNOW : (top === STONE ? STONE : DIRT));
        for (y = 0; y <= hh; y++) {
          var t;
          if (y === hh) t = top;
          else if (y > hh - 3) t = sub;
          else t = STONE;
          blocks[IDX(x, y, z)] = t;
        }
        for (y = hh + 1; y <= SEA; y++) blocks[IDX(x, y, z)] = WATER;
      }
    }

    // trees
    var treeCount = 0;
    for (i = 0; i < 260 && treeCount < 30; i++) {
      var tx = 8 + Math.floor(rng() * (SX - 16));
      var tz = 8 + Math.floor(rng() * (SZ - 16));
      var th = heights[tx + tz * SX];
      if (th <= SEA + 2 || th >= 40) continue;
      var tdx = tx - lakeCenter.x, tdz = tz - lakeCenter.z;
      if (Math.sqrt(tdx * tdx + tdz * tdz) < 19) continue;
      var tt = get(tx, th, tz);
      if (tt !== GRASS) continue;
      var slope2 = Math.abs(th - heights[U.clamp(tx + 1, 0, SX - 1) + tz * SX]) +
        Math.abs(th - heights[tx + U.clamp(tz + 1, 0, SZ - 1) * SX]);
      if (slope2 > 2) continue;
      var trunk = 4 + Math.floor(rng() * 3);
      var topy = th + trunk;
      if (topy + 4 >= SY - 4) continue;
      for (y = th + 1; y <= topy; y++) blocks[IDX(tx, y, tz)] = LOG;
      for (var ly = topy - 2; ly <= topy + 2; ly++) {
        var rr = ly <= topy - 1 ? 2 : (ly === topy ? 2 : 1);
        for (var lz = -rr; lz <= rr; lz++) {
          for (var lx = -rr; lx <= rr; lx++) {
            var d2 = lx * lx + lz * lz;
            if (ly <= topy && d2 > rr * rr + 1) continue;
            if (ly > topy && Math.abs(lx) + Math.abs(lz) > 1) continue;
            if (d2 >= rr * rr && U.hash3i(tx + lx, ly, tz + lz, seed + 5) > 0.55) continue;
            var bx = tx + lx, bz = tz + lz, by = ly;
            if (!inb(bx, by, bz)) continue;
            if (blocks[IDX(bx, by, bz)] === AIR) blocks[IDX(bx, by, bz)] = LEAVES;
          }
        }
      }
      treeCount++;
    }

    // crystal spires: islet in the lake + mountain shoulder + a few wild ones
    function spire(sx, sz, base, height, lean) {
      for (var yy = 0; yy < height; yy++) {
        var px = sx + (lean ? Math.round(yy * 0.18) : 0);
        if (inb(px, base + yy, sz)) blocks[IDX(px, base + yy, sz)] = BASALT;
      }
      var tip = base + height;
      if (inb(sx + (lean ? Math.round(height * 0.18) : 0), tip, sz)) blocks[IDX(sx + (lean ? Math.round(height * 0.18) : 0), tip, sz)] = CRYSTAL;
      if (inb(sx + (lean ? Math.round(height * 0.18) : 0), tip + 1, sz)) blocks[IDX(sx + (lean ? Math.round(height * 0.18) : 0), tip + 1, sz)] = CRYSTAL;
    }
    var lcx = Math.round(lakeCenter.x), lcz = Math.round(lakeCenter.z);
    spire(lcx - 1, lcz, 24, 5, false);
    spire(lcx + 1, lcz + 1, 24, 8, true);
    spire(lcx, lcz - 2, 24, 3, false);
    var mtx = Math.round(mtCX) - 4, mtz = Math.round(mtCZ) + 3;
    spire(mtx, mtz, heights[mtx + mtz * SX] + 1, 5, true);
    for (i = 0; i < 6; i++) {
      var sx = 8 + Math.floor(rng() * (SX - 16));
      var sz = 8 + Math.floor(rng() * (SZ - 16));
      var sh = heights[sx + sz * SX];
      if (sh < 28 || sh > 38) continue;
      var under = get(sx, sh, sz);
      if (under !== GRASS && under !== STONE && under !== SNOW) continue;
      spire(sx, sz, sh + 1, 3 + Math.floor(rng() * 4), rng() > 0.5);
    }

    // floating islands
    var floatCount = 7;
    for (i = 0; i < floatCount; i++) {
      var fx = 20 + Math.floor(rng() * (SX - 40));
      var fz = 20 + Math.floor(rng() * (SZ - 40));
      var fy = 36 + Math.floor(rng() * 10);
      var rx = 4 + rng() * 4.5;
      var rz = 4 + rng() * 4.5;
      var thick = 3 + Math.floor(rng() * 3);
      var rad = Math.max(rx, rz);
      for (var yy = -thick; yy <= 1; yy++) {
        for (var zz = -Math.ceil(rz); zz <= Math.ceil(rz); zz++) {
          for (var xx = -Math.ceil(rx); xx <= Math.ceil(rx); xx++) {
            var q = (xx * xx) / (rx * rx) + (zz * zz) / (rz * rz) + (yy * yy) / ((thick + 0.6) * (thick + 0.6));
            if (q > 1) continue;
            var wx = fx + xx, wy = fy + yy, wz = fz + zz;
            if (!inb(wx, wy, wz)) continue;
            var bt = yy === 1 ? GRASS : (yy >= -1 ? DIRT : STONE);
            blocks[IDX(wx, wy, wz)] = bt;
          }
        }
      }
      // hanging crystal stalactites + dripping leaves
      var nStal = 1 + Math.floor(rng() * 3);
      for (var st = 0; st < nStal; st++) {
        var sx2 = fx + Math.round((rng() - 0.5) * rx * 1.4);
        var sz2 = fz + Math.round((rng() - 0.5) * rz * 1.4);
        var cy2 = fy - thick - 1;
        var len = 1 + Math.floor(rng() * 3);
        for (var ci2 = 0; ci2 < len; ci2++) {
          if (inb(sx2, cy2 - ci2, sz2)) blocks[IDX(sx2, cy2 - ci2, sz2)] = ci2 === 0 ? BASALT : CRYSTAL;
        }
      }
      for (var vi = 0; vi < 6; vi++) {
        var vx = fx + Math.round((rng() - 0.5) * rx * 1.9);
        var vz = fz + Math.round((rng() - 0.5) * rz * 1.9);
        if (Math.abs(vx - fx) < rx * 0.9 && Math.abs(vz - fz) < rz * 0.9) continue;
        var vy = fy - thick - 1;
        if (inb(vx, vy, vz) && blocks[IDX(vx, vy, vz)] === AIR) blocks[IDX(vx, vy, vz)] = LEAVES;
        if (rng() > 0.5 && inb(vx, vy - 1, vz) && blocks[IDX(vx, vy - 1, vz)] === AIR) blocks[IDX(vx, vy - 1, vz)] = LEAVES;
      }
      if (rng() > 0.55) {
        var gx = fx + Math.round(rng() * 4 - 2), gz = fz + Math.round(rng() * 4 - 2);
        if (inb(gx, fy + 2, gz)) blocks[IDX(gx, fy + 2, gz)] = GLOW;
      }
      // a little tree on some islands
      if (rng() > 0.45 && rad > 3) {
        var ty = fy + 2;
        if (inb(fx, ty, fz) && inb(fx, ty + 3, fz)) {
          blocks[IDX(fx, ty, fz)] = LOG;
          blocks[IDX(fx, ty + 1, fz)] = LOG;
          blocks[IDX(fx, ty + 2, fz)] = LOG;
          for (var qz = -2; qz <= 2; qz++) for (var qx = -2; qx <= 2; qx++) {
            if (Math.abs(qx) + Math.abs(qz) > 3) continue;
            if (inb(fx + qx, ty + 2, fz + qz) && blocks[IDX(fx + qx, ty + 2, fz + qz)] === AIR) blocks[IDX(fx + qx, ty + 2, fz + qz)] = LEAVES;
            if (Math.abs(qx) + Math.abs(qz) <= 1 && inb(fx + qx, ty + 3, fz + qz)) blocks[IDX(fx + qx, ty + 3, fz + qz)] = LEAVES;
          }
        }
      }
    }

    // a couple of glowstone clusters near the coast for night interest
    for (i = 0; i < 60; i++) {
      var gx2 = 6 + Math.floor(rng() * (SX - 12));
      var gz2 = 6 + Math.floor(rng() * (SZ - 12));
      var gh = heights[gx2 + gz2 * SX];
      if (get(gx2, gh, gz2) !== SAND) continue;
      if (inb(gx2, gh + 1, gz2)) blocks[IDX(gx2, gh + 1, gz2)] = GLOW;
      if (inb(gx2 + 1, gh + 1, gz2)) blocks[IDX(gx2 + 1, gh + 1, gz2)] = GLOW;
      break;
    }

    // decorative ground plants (mesh-only, no collision / no block slot)
    plantsByChunk.clear();
    for (z = 8; z < SZ - 8; z++) {
      for (x = 8; x < SX - 8; x++) {
        var ph = heights[x + z * SX];
        if (ph <= SEA + 1 || ph >= 41) continue;
        if (get(x, ph, z) !== GRASS) continue;
        if (get(x, ph + 1, z) !== AIR) continue;
        var pdx = x - lakeCenter.x, pdz = z - lakeCenter.z;
        var near = Math.sqrt(pdx * pdx + pdz * pdz) < 46;
        var prob = near ? 0.15 : 0.055;
        if (U.hash2i(x, z, seed + 911) > prob) continue;
        var key2 = Math.floor(x / CS) + ',' + Math.floor(z / CS);
        var arr = plantsByChunk.get(key2);
        if (!arr) { arr = []; plantsByChunk.set(key2, arr); }
        arr.push({
          x: x, y: ph + 1, z: z,
          h: 0.55 + U.hash2i(x, z, seed + 912) * 0.55,
          tone: Math.floor(U.hash2i(x, z, seed + 913) * 3)
        });
      }
    }

    recomputeTops();
    rebuildAll();
    rebuildMeta();
  }

  function recomputeTops() {
    for (var z = 0; z < SZ; z++) {
      for (var x = 0; x < SX; x++) {
        var t = 0;
        for (var y = SY - 1; y >= 0; y--) {
          if (blocks[IDX(x, y, z)] !== AIR) { t = y; break; }
        }
        topY[x + z * SX] = t;
      }
    }
  }

  function rebuildMeta() {
    glowList = [];
    waterTops = [];
    for (var y = 0; y < SY; y++) {
      for (var z = 0; z < SZ; z++) {
        for (var x = 0; x < SX; x++) {
          var t = blocks[IDX(x, y, z)];
          if (!t) continue;
          if (BLOCKS[t].emissive) glowList.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, type: t });
          if (t === WATER && get(x, y + 1, z) === AIR) waterTops.push({ x: x + 0.5, y: y + 1, z: z + 0.5 });
        }
      }
    }
  }

  // ---------------------------------------------------------------- meshing
  var mask = new Int32Array(CS * SY);
  var c = [0, 0, 0];

  function buildChunk(cx, cz) {
    var opaque = [], water = [];
    var x0 = cx * CS, z0 = cz * CS;
    for (var di = 0; di < 6; di++) {
      var d = DIRS[di];
      var uStart = d.u === 0 ? x0 : z0;
      var vStart = d.v === 2 ? z0 : 0;
      var uLen = CS;
      var vLen = d.v === 1 ? SY : CS;
      var slices = d.a === 0 ? CS : d.a === 1 ? SY : CS;
      var sliceStart = d.a === 0 ? x0 : d.a === 2 ? z0 : 0;
      var mlen = uLen * vLen;
      for (var mi = 0; mi < mlen; mi++) mask[mi] = 0;

      for (var sl = 0; sl < slices; sl++) {
        var slice = sliceStart + sl;
        for (var sv = 0; sv < vLen; sv++) {
          for (var su = 0; su < uLen; su++) {
            c[d.a] = slice; c[d.u] = uStart + su; c[d.v] = vStart + sv;
            var t = get(c[0], c[1], c[2]);
            if (t === AIR) continue;
            var nx = c[0] + d.nx, ny = c[1] + d.ny, nz = c[2] + d.nz;
            if (get(nx, ny, nz) !== AIR) continue;
            var lb = lightBucket(nx, ny, nz);
            var ab = aoBucket(nx, ny, nz, d);
            mask[sv * uLen + su] = ((t * 6 + di) * 4 + lb) * 4 + ab + 1;
          }
        }

        for (var v2 = 0; v2 < vLen; v2++) {
          for (var u2 = 0; u2 < uLen; u2++) {
            var k = mask[v2 * uLen + u2];
            if (!k) continue;
            var ktype = Math.floor((k - 1) / 96);
            var lim = (di === 2 || ktype === LEAVES || ktype === CRYSTAL || ktype === GLOW) ? 1 : 4;
            var w = 1;
            while (u2 + w < uLen && w < lim && mask[v2 * uLen + u2 + w] === k) w++;
            var h = 1;
            outer: while (v2 + h < vLen && h < lim) {
              for (var i2 = 0; i2 < w; i2++) {
                if (mask[(v2 + h) * uLen + u2 + i2] !== k) break outer;
              }
              h++;
            }
            for (var jj = 0; jj < h; jj++) {
              for (var ii = 0; ii < w; ii++) mask[(v2 + jj) * uLen + u2 + ii] = 0;
            }
            emit(k - 1, d, slice, uStart + u2, vStart + v2, w, h, t, di, opaque, water);
          }
        }
      }
    }
    var parr = plantsByChunk.get(cx + ',' + cz);
    if (parr) {
      for (var pi = 0; pi < parr.length; pi++) emitPlant(parr[pi], opaque);
    }
    var mesh = { cx: cx, cz: cz, opaque: opaque, water: water };
    chunks.set(cx + ',' + cz, mesh);
    return mesh;
  }

  function emitPlant(p, opaque) {
    var lb = lightBucket(p.x, p.y, p.z);
    var key = (FERN * 6 + 4) * 16 + lb * 4 + 3;
    var y0 = p.y, y1 = p.y + p.h;
    var sets = [
      [p.x + 0.16, y0, p.z + 0.16, p.x + 0.84, y0, p.z + 0.84, p.x + 0.84, y1, p.z + 0.84, p.x + 0.16, y1, p.z + 0.16, 0.707, 0.707],
      [p.x + 0.84, y0, p.z + 0.16, p.x + 0.16, y0, p.z + 0.84, p.x + 0.16, y1, p.z + 0.84, p.x + 0.84, y1, p.z + 0.16, -0.707, 0.707]
    ];
    for (var s = 0; s < 2; s++) {
      var a = sets[s];
      var corners = new Float32Array(12);
      corners[0] = a[0]; corners[1] = a[1]; corners[2] = a[2];
      corners[3] = a[3]; corners[4] = a[4]; corners[5] = a[5];
      corners[6] = a[6]; corners[7] = a[7]; corners[8] = a[8];
      corners[9] = a[9]; corners[10] = a[10]; corners[11] = a[11];
      opaque.push({
        x: p.x + 0.5, y: p.y + p.h * 0.5, z: p.z + 0.5,
        nx: a[12], ny: 0.2, nz: a[13],
        key: key, type: FERN, dir: 4, jit: p.tone,
        corners: corners, water: false, ds: true, emissive: false
      });
    }
  }

  function emit(key, d, slice, u0, v0, w, h, t, di, opaque, water) {
    // key encodes type*6+dir already consumed by caller; pass type/dir explicitly
    var type = Math.floor(key / 96);
    var corners = new Float32Array(12);
    var plane = slice + (d.s > 0 ? 1 : 0);
    for (var ci = 0; ci < 4; ci++) {
      var uu = (ci === 1 || ci === 2) ? w : 0;
      var vv = (ci >= 2) ? h : 0;
      c[0] = 0; c[1] = 0; c[2] = 0;
      c[d.a] = plane;
      c[d.u] = u0 + uu;
      c[d.v] = v0 + vv;
      corners[ci * 3] = c[0];
      corners[ci * 3 + 1] = c[1];
      corners[ci * 3 + 2] = c[2];
    }
    var cxw = (corners[0] + corners[3] + corners[6] + corners[9]) / 4;
    var cyw = (corners[1] + corners[4] + corners[7] + corners[10]) / 4;
    var czw = (corners[2] + corners[5] + corners[8] + corners[11]) / 4;
    var jit = Math.floor(U.hash3i(Math.floor(cxw * 3), Math.floor(cyw * 3), Math.floor(czw * 3), 77) * 3);
    var alpha = 1;
    if (type === WATER) {
      var by = Math.floor(cyw) - (d.ny > 0 ? 1 : d.ny < 0 ? -1 : 0);
      var depth = 0;
      for (var dd = 0; dd < 6; dd++) {
        if (get(Math.floor(cxw), by - dd, Math.floor(czw)) === WATER) depth++;
        else break;
      }
      jit = depth <= 1 ? 0 : depth <= 3 ? 1 : 2;
      alpha = jit === 0 ? 0.68 : jit === 1 ? 0.8 : 0.9;
    }
    var q = {
      x: cxw, y: cyw, z: czw,
      nx: d.nx, ny: d.ny, nz: d.nz,
      key: key, type: type, dir: di, jit: jit, alpha: alpha,
      corners: corners,
      water: type === WATER,
      emissive: !!BLOCKS[type].emissive
    };
    if (type === WATER) water.push(q); else opaque.push(q);
  }

  function rebuildAll() {
    chunks.clear();
    for (var cz = 0; cz < SZ / CS; cz++) {
      for (var cx = 0; cx < SX / CS; cx++) buildChunk(cx, cz);
    }
  }

  function chunkAt(x, z) { return chunks.get(Math.floor(x / CS) + ',' + Math.floor(z / CS)); }

  function rebuildAround(x, z) {
    var cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    for (var dz = -1; dz <= 1; dz++) {
      for (var dx = -1; dx <= 1; dx++) {
        var nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= SX / CS || nz >= SZ / CS) continue;
        // only rebuild neighbours when the edited column touches the border
        if (dx !== 0 && !(dx < 0 ? (x % CS === 0) : (x % CS === CS - 1))) continue;
        if (dz !== 0 && !(dz < 0 ? (z % CS === 0) : (z % CS === CS - 1))) continue;
        buildChunk(nx, nz);
      }
    }
  }

  function setBlock(x, y, z, t, record) {
    if (!inb(x, y, z)) return false;
    var old = blocks[IDX(x, y, z)];
    if (old === t) return false;
    blocks[IDX(x, y, z)] = t;
    if (record !== false) edits.set(IDX(x, y, z), t);
    // column top
    var tt = 0;
    for (var yy = SY - 1; yy >= 0; yy--) {
      if (blocks[IDX(x, yy, z)] !== AIR) { tt = yy; break; }
    }
    topY[x + z * SX] = tt;
    rebuildAround(x, z);
    // meta lists
    if (BLOCKS[old] && BLOCKS[old].emissive) {
      for (var i = 0; i < glowList.length; i++) {
        if (Math.floor(glowList[i].x) === x && Math.floor(glowList[i].y) === y && Math.floor(glowList[i].z) === z) { glowList.splice(i, 1); break; }
      }
    }
    if (BLOCKS[t] && BLOCKS[t].emissive) glowList.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, type: t });
    if (t === AIR) {
      var pkey = Math.floor(x / CS) + ',' + Math.floor(z / CS);
      var plist = plantsByChunk.get(pkey);
      if (plist) {
        for (var pi2 = plist.length - 1; pi2 >= 0; pi2--) {
          if (plist[pi2].x === x && plist[pi2].z === z && plist[pi2].y === y + 1) plist.splice(pi2, 1);
        }
      }
    }
    // water tops lazily rebuilt when water changes
    if (old === WATER || t === WATER) {
      waterTops = [];
      for (var wz = 0; wz < SZ; wz++) for (var wx = 0; wx < SX; wx++) {
        for (var wy = 0; wy < SY; wy++) {
          if (blocks[IDX(wx, wy, wz)] === WATER && get(wx, wy + 1, wz) === AIR) {
            waterTops.push({ x: wx + 0.5, y: wy + 1, z: wz + 0.5 });
          }
        }
      }
    }
    return true;
  }

  function columnTop(x, z) {
    if (!inb(x, 0, z)) return 0;
    return topY[x + z * SX];
  }

  function findSpawn() {
    var bestX = -1, bestZ = -1, bestH = -1, bestScore = 1e9;
    var watchX = lakeCenter.x - 12, watchZ = lakeCenter.z - 14;
    for (var z = 6; z < SZ - 6; z++) {
      for (var x = 6; x < SX - 6; x++) {
        var h = heights[x + z * SX];
        if (h <= SEA + 2 || h > 35) continue;
        if (get(x, h, z) !== GRASS) continue;
        if (get(x, h + 1, z) !== AIR || get(x, h + 2, z) !== AIR) continue;
        var dx = x - watchX, dz = z - watchZ;
        var score = Math.sqrt(dx * dx + dz * dz) + Math.abs(h - 30) * 1.2;
        if (score < bestScore) { bestScore = score; bestX = x; bestZ = z; bestH = h; }
      }
    }
    if (bestX < 0) {
      bestX = SX / 2 | 0; bestZ = SZ / 2 | 0;
      bestH = columnTop(bestX, bestZ);
    }
    return { x: bestX + 0.5, y: bestH + 1, z: bestZ + 0.5, height: bestH };
  }

  function getEdits() {
    var out = [];
    edits.forEach(function (v, k) { out.push([k, v]); });
    return out;
  }

  function applyEdits(list) {
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      var k = list[i][0], v = list[i][1];
      var y = Math.floor(k / (SX * SZ));
      var rem = k - y * SX * SZ;
      var z = Math.floor(rem / SX);
      var x = rem - z * SX;
      setBlock(x, y, z, v, true);
    }
  }

  window.World = {
    SX: SX, SY: SY, SZ: SZ, CS: CS, SEA: SEA,
    BLOCKS: BLOCKS,
    GRASS: GRASS, DIRT: DIRT, STONE: STONE, SAND: SAND, WATER: WATER, LOG: LOG,
    LEAVES: LEAVES, SNOW: SNOW, CRYSTAL: CRYSTAL, GLOW: GLOW, PLANKS: PLANKS, BASALT: BASALT,
    generate: generate, get: get, setBlock: setBlock, isOpaque: isOpaque,
    columnTop: columnTop, findSpawn: findSpawn, getEdits: getEdits, applyEdits: applyEdits,
    chunks: chunks, glowList: function () { return glowList; },
    waterTops: function () { return waterTops; },
    getSeed: function () { return seed; },
    lake: lakeCenter,
    rebuildAll: rebuildAll
  };
})();
