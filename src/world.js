/*
 * AETHER — voxel world.
 *
 * Responsibilities:
 *   - the block palette (colour, emission, liquid flags);
 *   - deterministic island generation (coast, terraces, lake, peaks,
 *     forests, crystal spires, floating islands, ruins, plants);
 *   - greedy chunk meshing with sky-light and per-vertex ambient occlusion;
 *   - block edits plus save/restore of the edit set.
 *
 * The world is a fixed 96 x 72 x 96 grid split into 16 x 16 columns. All
 * generation is a pure function of the seed, so every run reproduces the same
 * island voxel for voxel.
 */

import * as U from './util.js';

export const SX = 96;
export const SY = 72;
export const SZ = 96;
export const CS = 16;
export const SEA = 24;
export const CHUNKS_X = SX / CS;
export const CHUNKS_Z = SZ / CS;

export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const WATER = 5;
export const LOG = 6;
export const LEAVES = 7;
export const SNOW = 8;
export const CRYSTAL = 9;
export const GLOW = 10;
export const PLANKS = 11;
export const BASALT = 12;
export const MOSS = 13;
export const CLAY = 14;

/** Palette indexed by block id. Colours are per face so tops read brighter. */
export const BLOCKS = [
  { id: AIR, name: 'Air', solid: false, top: [12, 18, 28], side: [12, 18, 28], bottom: [12, 18, 28] },
  { id: GRASS, name: 'Grass', top: [118, 172, 84], side: [122, 148, 86], bottom: [134, 100, 68] },
  { id: DIRT, name: 'Dirt', top: [138, 104, 72], side: [130, 98, 68], bottom: [118, 88, 60] },
  { id: STONE, name: 'Stone', top: [150, 154, 162], side: [138, 143, 152], bottom: [122, 127, 138] },
  { id: SAND, name: 'Sand', top: [232, 215, 172], side: [222, 205, 160], bottom: [206, 188, 148] },
  { id: WATER, name: 'Water', top: [66, 142, 200], side: [54, 122, 180], bottom: [42, 102, 158], liquid: true, alpha: 0.74 },
  { id: LOG, name: 'Log', top: [186, 152, 104], side: [112, 84, 58], bottom: [170, 138, 94] },
  { id: LEAVES, name: 'Leaves', top: [96, 158, 78], side: [82, 140, 68], bottom: [66, 122, 58] },
  { id: SNOW, name: 'Snow', top: [246, 250, 255], side: [230, 240, 250], bottom: [210, 222, 236] },
  { id: CRYSTAL, name: 'Crystal', top: [174, 246, 255], side: [130, 228, 250], bottom: [100, 202, 238], emissive: true, glow: [132, 228, 255] },
  { id: GLOW, name: 'Glowstone', top: [255, 226, 162], side: [252, 208, 132], bottom: [238, 192, 114], emissive: true, glow: [255, 198, 120] },
  { id: PLANKS, name: 'Planks', top: [214, 174, 122], side: [200, 160, 112], bottom: [188, 148, 100] },
  { id: BASALT, name: 'Basalt', top: [100, 106, 120], side: [88, 94, 108], bottom: [76, 82, 96] },
  { id: MOSS, name: 'Moss Stone', top: [104, 146, 84], side: [94, 130, 78], bottom: [126, 128, 122] },
  { id: CLAY, name: 'Clay', top: [182, 150, 124], side: [174, 142, 116], bottom: [162, 132, 108] },
];

/** Decorative plants are not blocks; they live in the chunk mesh only. */
export const PLANT_COLORS = [
  [92, 156, 74],
  [232, 176, 96],
  [232, 226, 198],
  [112, 168, 86],
  [150, 220, 240],
];

/** Center of the inland lake, in world units. Used for spawn framing. */
export const LAKE = { x: SX * 0.36, z: SZ * 0.6, rx: 13, rz: 10.5 };

const blocks = new Uint8Array(SX * SY * SZ);
const heights = new Int16Array(SX * SZ);
const surface = new Int16Array(SX * SZ);
const chunkMap = new Map();
const plantsByChunk = new Map();
const edits = new Map();
let worldSeed = 20260101;

const FACES = [
  { axis: 0, sign: 1, u: 1, v: 2 },
  { axis: 0, sign: -1, u: 1, v: 2 },
  { axis: 1, sign: 1, u: 2, v: 0 },
  { axis: 1, sign: -1, u: 2, v: 0 },
  { axis: 2, sign: 1, u: 0, v: 1 },
  { axis: 2, sign: -1, u: 0, v: 1 },
];
const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// --------------------------------------------------------------------------
// grid access
// --------------------------------------------------------------------------

export function idx(x, y, z) {
  return x + SX * (z + SZ * y);
}

export function inside(x, y, z) {
  return x >= 0 && y >= 0 && z >= 0 && x < SX && y < SY && z < SZ;
}

export function blockAt(x, y, z) {
  return inside(x, y, z) ? blocks[idx(x, y, z)] : AIR;
}

export function isSolidType(t) {
  return t !== AIR && t !== WATER;
}

export function isSolidAt(x, y, z) {
  return isSolidType(blockAt(x, y, z));
}

export function isOpaqueType(t) {
  return t !== AIR && t !== WATER;
}

export function columnTop(x, z) {
  if (x < 0 || z < 0 || x >= SX || z >= SZ) return 0;
  return surface[x + z * SX];
}

export function getSeed() {
  return worldSeed;
}

export const chunks = chunkMap;

// --------------------------------------------------------------------------
// deterministic generation
// --------------------------------------------------------------------------

function put(x, y, z, t) {
  if (!inside(x, y, z)) return;
  blocks[idx(x, y, z)] = t;
}

function putIfAir(x, y, z, t) {
  if (!inside(x, y, z)) return;
  const i = idx(x, y, z);
  if (blocks[i] === AIR) blocks[i] = t;
}

function rawGet(x, y, z) {
  return inside(x, y, z) ? blocks[idx(x, y, z)] : AIR;
}

/** Irregular island mask: 1 inland, 0 past the coast. */
function landMask(x, z, s) {
  const nx = (x + 0.5) / SX - 0.5;
  const nz = (z + 0.5) / SZ - 0.5;
  const r = Math.hypot(nx, nz) * 2;
  const ang = Math.atan2(nz, nx);
  const coast = 0.86 +
    (U.fbm2(Math.cos(ang) * 1.9 + 12.7, Math.sin(ang) * 1.9 + 5.3, 3, s + 41) - 0.5) * 0.3;
  return 1 - U.smoothstep(coast - 0.2, coast, r);
}

function buildHeights(s) {
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      const mass = landMask(x, z, s);
      const roll = U.fbm2(x * 0.028, z * 0.028, 4, s + 7);
      const detail = U.fbm2(x * 0.095, z * 0.095, 2, s + 55);
      const ridge = U.ridged2(x * 0.014 + 3.2, z * 0.014 - 1.7, 3, s + 19);
      const peakMask = U.smoothstep(0.4, 0.82, U.fbm2(x * 0.007 + 50, z * 0.007 + 20, 2, s + 71));

      let h = SEA - 5 + mass * (7.5 + roll * 9 + detail * 1.6);
      h += mass * Math.pow(ridge, 2.4) * peakMask * 25;
      h += (U.hash2i(x, z, s + 3) - 0.5) * 0.6 * mass;

      // Terraced hillsides: flat shelves separated by steep risers.
      if (mass > 0.5) {
        const step = 3;
        const t = h / step;
        const f = t - Math.floor(t);
        const terraced = (Math.floor(t) + U.smoothstep(0.18, 0.9, f)) * step;
        h = U.lerp(h, terraced, 0.42 * mass);
      }

      heights[x + z * SX] = U.clamp(Math.round(h), 3, SY - 14);
    }
  }

  // Guaranteed high ridge on the north-east shoulder, for a landmark.
  const mx = SX * 0.71;
  const mz = SZ * 0.27;
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      const d = Math.hypot((x - mx) / 21, (z - mz) / 19);
      if (d >= 1) continue;
      const add = Math.pow(1 - d, 1.9) * 17;
      const i = x + z * SX;
      heights[i] = U.clamp(Math.round(heights[i] + add), 3, SY - 14);
    }
  }

  // Inland lake with a soft shelf and a crystal islet at its heart.
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      const i = x + z * SX;
      const d = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);
      const mask = U.smoothstep(1.12, 0.4, d);
      if (mask <= 0) continue;
      const bed = SEA - 4 + U.fbm2(x * 0.2, z * 0.2, 2, s + 311) * 3;
      heights[i] = Math.round(U.lerp(heights[i], bed, mask));
      // A ring of raised shore keeps the lake readable from the air.
      const rim = U.smoothstep(1.34, 1.06, d) * U.smoothstep(0.82, 1.02, d);
      heights[i] = Math.round(heights[i] + rim * 1.6);
      const islet = U.smoothstep(0.34, 0.06, Math.hypot((x - LAKE.x) / 4.2, (z - LAKE.z) / 3.6));
      if (islet > 0) heights[i] = Math.round(U.lerp(heights[i], SEA + 3, islet));
    }
  }

  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      const i = x + z * SX;
      heights[i] = U.clamp(heights[i], 3, SY - 14);
    }
  }
}

function fillColumns(s) {
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      const h = heights[x + z * SX];
      const hE = heights[U.clamp(x + 1, 0, SX - 1) + z * SX];
      const hW = heights[U.clamp(x - 1, 0, SX - 1) + z * SX];
      const hS = heights[x + U.clamp(z + 1, 0, SZ - 1) * SX];
      const hN = heights[x + U.clamp(z - 1, 0, SZ - 1) * SX];
      const slope = Math.max(Math.abs(h - hE), Math.abs(h - hW), Math.abs(h - hS), Math.abs(h - hN));

      const snowLine = SEA + 17 + (U.fbm2(x * 0.06, z * 0.06, 2, s + 201) - 0.5) * 5;
      let top;
      if (h <= SEA + 1) top = SAND;
      else if (h >= snowLine) top = SNOW;
      else if (slope >= 5) top = STONE;
      else top = GRASS;

      const sub = top === SAND ? SAND : top === SNOW ? STONE : top === STONE ? STONE : DIRT;

      for (let y = 0; y <= h; y++) {
        let t;
        if (y === h) t = top;
        else if (y >= h - 2) t = sub;
        else if (top === SAND) t = y >= h - 2 ? SAND : STONE;
        else {
          const vein = U.noise3(x * 0.16, y * 0.16, z * 0.16, s + 88);
          t = vein > 0.72 ? BASALT : STONE;
          if (vein > 0.6 && vein < 0.66) t = MOSS;
        }
        blocks[idx(x, y, z)] = t;
      }

      // Clay shelf just under the waterline, sand beaches, then sea.
      if (h <= SEA + 1 && h >= SEA - 2) {
        for (let y = h - 1; y >= Math.max(0, h - 3); y--) blocks[idx(x, y, z)] = CLAY;
      }
      for (let y = h + 1; y <= SEA; y++) blocks[idx(x, y, z)] = WATER;
    }
  }
}

function growTree(rng, x, y, z, pine) {
  if (y + 12 >= SY) return false;
  if (rawGet(x, y, z) !== GRASS) return false;
  if (rawGet(x, y + 1, z) !== AIR || rawGet(x, y + 2, z) !== AIR) return false;

  if (pine) {
    const trunk = 6 + Math.floor(rng() * 4);
    for (let i = 1; i <= trunk; i++) put(x, y + i, z, LOG);
    const top = y + trunk;
    for (let layer = 0; layer < 5; layer++) {
      const ly = top - 4 + layer;
      const radius = layer < 2 ? 2 : layer < 4 ? 1 : 0;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dz * dz > radius * radius + 1) continue;
          if (radius > 0 && U.hash3i(x + dx, ly, z + dz, worldSeed + 5) > 0.86) continue;
          putIfAir(x + dx, ly, z + dz, LEAVES);
        }
      }
    }
    putIfAir(x, top + 1, z, LEAVES);
    putIfAir(x, top + 2, z, LEAVES);
    return true;
  }

  const trunk = 4 + Math.floor(rng() * 3);
  for (let i = 1; i <= trunk; i++) put(x, y + i, z, LOG);
  const base = y + trunk;
  for (let dy = -1; dy <= 3; dy++) {
    const radius = dy === 0 ? 3 : dy === 1 ? 3 : dy === 2 ? 2 : dy === 3 ? 1 : 2;
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = dx * dx + dz * dz;
        if (dist > radius * radius + 1) continue;
        if (dist >= radius * radius && U.hash3i(x + dx, base + dy, z + dz, worldSeed + 9) > 0.5) continue;
        putIfAir(x + dx, base + dy, z + dz, LEAVES);
      }
    }
  }
  return true;
}

function crystalSpire(x, y, z, height, lean) {
  for (let i = 0; i < height; i++) {
    const px = x + Math.round(i * lean);
    put(px, y + i, z, i >= height - 2 ? CRYSTAL : BASALT);
  }
  const tipX = x + Math.round(height * lean);
  put(tipX, y + height, z, CRYSTAL);
  put(tipX + 1, y + height - 1, z, CRYSTAL);
  put(tipX - 1, y + height - 1, z, CRYSTAL);
}

function scatterRocks(rng, count) {
  for (let i = 0; i < count; i++) {
    const x = 7 + Math.floor(rng() * (SX - 14));
    const z = 7 + Math.floor(rng() * (SZ - 14));
    const h = heights[x + z * SX];
    if (h <= SEA + 2) continue;
    if (rawGet(x, h, z) !== GRASS) continue;
    const radius = 1 + Math.floor(rng() * 2);
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dz * dz > radius * radius + 1) continue;
        const gy = h + 1 + (dx === 0 && dz === 0 ? 1 : 0);
        putIfAir(x + dx, gy, z + dz, U.hash3i(x + dx, gy, z + dz, worldSeed + 44) > 0.45 ? MOSS : STONE);
      }
    }
    if (rng() > 0.6) putIfAir(x, h + 2, z, MOSS);
  }
}

function scatterPlants(rng) {
  plantsByChunk.clear();
  for (let z = 6; z < SZ - 6; z++) {
    for (let x = 6; x < SX - 6; x++) {
      const h = heights[x + z * SX];
      if (h <= SEA + 1) continue;
      if (rawGet(x, h, z) !== GRASS) continue;
      if (rawGet(x, h + 1, z) !== AIR) continue;
      const nearLake = Math.hypot(x - LAKE.x, z - LAKE.z) < 22;
      const roll = U.hash2i(x, z, worldSeed + 911);
      const chance = nearLake ? 0.22 : 0.09;
      if (roll > chance) continue;
      const kindRoll = U.hash2i(x, z, worldSeed + 912);
      let kind = 0;
      if (kindRoll > 0.9) kind = 1;
      else if (kindRoll > 0.85) kind = 2;
      else if (kindRoll > 0.45) kind = 3;
      const list = chunkPlants(Math.floor(x / CS), Math.floor(z / CS));
      list.push({
        x,
        y: h + 1,
        z,
        kind,
        h: kind === 1 || kind === 2 ? 0.3 + U.hash2i(x, z, worldSeed + 913) * 0.2 : 0.36 + U.hash2i(x, z, worldSeed + 913) * 0.34,
        tone: U.hash2i(x, z, worldSeed + 914),
      });
    }
  }
}

/** True when the column already hosts a decorative plant. */
function plantAt(x, z) {
  const list = plantsByChunk.get(Math.floor(x / CS) + ',' + Math.floor(z / CS));
  if (!list) return false;
  for (let i = 0; i < list.length; i++) {
    if (list[i].x === x && list[i].z === z) return true;
  }
  return false;
}

function chunkPlants(cx, cz) {
  const key = cx + ',' + cz;
  let list = plantsByChunk.get(key);
  if (!list) {
    list = [];
    plantsByChunk.set(key, list);
  }
  return list;
}

function floatingIsland(rng, fx, fy, fz, rx, ry, rz) {
  const seedJ = worldSeed + 1000 + Math.floor(rng() * 1000);
  const ceilR = Math.ceil(Math.max(rx, rz)) + 2;
  const minY = Math.max(2, Math.floor(fy - ry - 2));
  const maxY = Math.min(SY - 2, Math.ceil(fy + ry + 2));

  for (let y = minY; y <= maxY; y++) {
    const dy = (y - fy) / ry;
    for (let z = Math.floor(fz) - ceilR; z <= Math.ceil(fz) + ceilR; z++) {
      for (let x = Math.floor(fx) - ceilR; x <= Math.ceil(fx) + ceilR; x++) {
        if (!inside(x, y, z)) continue;
        // Taper the underside so islands read as suspended stone.
        const taper = dy < 0 ? 1 + dy * 0.45 : 1 - dy * 0.25;
        if (taper <= 0.05) continue;
        const ex = (x - fx) / (rx * taper);
        const ez = (z - fz) / (rz * taper);
        const wobble = 1 + (U.noise3(x * 0.28, y * 0.28, z * 0.28, seedJ) - 0.5) * 0.4;
        if (ex * ex + ez * ez + dy * dy > wobble) continue;
        if (rawGet(x, y, z) !== AIR) continue;
        blocks[idx(x, y, z)] = dy > 0.45 ? DIRT : STONE;
      }
    }
  }

  // Grass cap: topmost solid cell of each column becomes grass over dirt.
  for (let z = Math.floor(fz) - ceilR; z <= Math.ceil(fz) + ceilR; z++) {
    for (let x = Math.floor(fx) - ceilR; x <= Math.ceil(fx) + ceilR; x++) {
      if (!inside(x, 0, z)) continue;
      let topY = -1;
      for (let y = maxY; y >= minY; y--) {
        if (isSolidType(rawGet(x, y, z))) {
          topY = y;
          break;
        }
      }
      if (topY < 0) continue;
      blocks[idx(x, topY, z)] = GRASS;
      if (isSolidType(rawGet(x, topY - 1, z))) blocks[idx(x, topY - 1, z)] = DIRT;
    }
  }

  // Hanging stone roots with crystal tips.
  const strands = 2 + Math.floor(rng() * 3);
  for (let s = 0; s < strands; s++) {
    const sx = Math.round(fx + (rng() - 0.5) * rx * 1.4);
    const sz = Math.round(fz + (rng() - 0.5) * rz * 1.4);
    let by = -1;
    for (let y = minY; y <= maxY; y++) {
      if (isSolidType(rawGet(sx, y, sz))) {
        by = y;
        break;
      }
    }
    if (by < 0) continue;
    const length = 1 + Math.floor(rng() * 4);
    for (let i = 1; i <= length; i++) {
      putIfAir(sx, by - i, sz, i === length ? CRYSTAL : BASALT);
    }
  }

  // Hanging vines on the rim.
  const vines = 4 + Math.floor(rng() * 5);
  for (let v = 0; v < vines; v++) {
    const ang = rng() * Math.PI * 2;
    const vx = Math.round(fx + Math.cos(ang) * rx * 0.92);
    const vz = Math.round(fz + Math.sin(ang) * rz * 0.92);
    if (!inside(vx, 0, vz)) continue;
    let topY = -1;
    for (let y = maxY; y >= minY; y--) {
      if (rawGet(vx, y, vz) === GRASS) {
        topY = y;
        break;
      }
    }
    if (topY < 0) continue;
    const length = 1 + Math.floor(rng() * 3);
    for (let i = 1; i <= length; i++) putIfAir(vx, topY - i, vz, LEAVES);
  }

  // A small tree on the larger islands, plus a glowstone accent underneath.
  if (rx > 5 && rng() > 0.35) growTree(rng, Math.round(fx), Math.round(fy + ry * 0.9), Math.round(fz), rng() > 0.5);
  if (rng() > 0.45) {
    const gx = Math.round(fx + (rng() - 0.5) * rx);
    const gz = Math.round(fz + (rng() - 0.5) * rz);
    let gy = -1;
    for (let y = minY; y <= maxY; y++) {
      if (isSolidType(rawGet(gx, y, gz))) {
        gy = y;
        break;
      }
    }
    if (gy > 0) putIfAir(gx, gy - 1, gz, GLOW);
  }
  if (rng() > 0.5) crystalSpire(Math.round(fx), Math.round(fy + ry * 0.9), Math.round(fz) + 2, 2 + Math.floor(rng() * 3), rng() > 0.5 ? 0.2 : -0.15);
}

function ruinedShrine(rng, x, z) {
  const h = heights[x + z * SX];
  if (h <= SEA + 3 || rawGet(x, h, z) !== GRASS) return;
  const height = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < height; i++) {
    put(x, h + 1 + i, z, BASALT);
    put(x + 3, h + 1 + i, z, BASALT);
  }
  for (let dx = 0; dx <= 3; dx++) put(x + dx, h + height + 1, z, BASALT);
  put(x + 1, h + height, z, GLOW);
  for (let dx = -1; dx <= 4; dx++) put(x + dx, h, z, PLANKS);
}

export function generate(newSeed) {
  worldSeed = (newSeed | 0) || 1;
  blocks.fill(AIR);
  edits.clear();
  plantsByChunk.clear();
  chunkMap.clear();

  const rng = U.mulberry32(worldSeed ^ 0x5f3759df);

  buildHeights(worldSeed);
  fillColumns(worldSeed);

  // Forests: broadleaf on the lowlands, pines on the higher shelves.
  const placed = [];
  let trees = 0;
  for (let attempt = 0; attempt < 700 && trees < 36; attempt++) {
    const x = 7 + Math.floor(rng() * (SX - 14));
    const z = 7 + Math.floor(rng() * (SZ - 14));
    const h = heights[x + z * SX];
    if (h <= SEA + 2 || h > SEA + 20) continue;
    if (Math.hypot(x - LAKE.x, z - LAKE.z) < 17) continue;
    if (rawGet(x, h, z) !== GRASS) continue;
    if (Math.abs(h - heights[x + 1 + z * SX]) + Math.abs(h - heights[x + (z + 1) * SX]) > 2) continue;
    let tooClose = false;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const dx = p[0] - x;
      const dz = p[1] - z;
      if (dx * dx + dz * dz < 16) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    const pine = h > SEA + 10 ? rng() > 0.3 : rng() > 0.78;
    if (!growTree(rng, x, h, z, pine)) continue;
    placed.push([x, z]);
    trees++;
  }

  scatterRocks(rng, 26);

  // Crystal spires: lake islet, mountain shoulder, a few wild ones.
  const lx = Math.round(LAKE.x);
  const lz = Math.round(LAKE.z);
  crystalSpire(lx - 1, SEA + 4, lz, 4, 0);
  crystalSpire(lx + 1, SEA + 4, lz + 1, 7, 0.16);
  crystalSpire(lx, SEA + 4, lz - 2, 3, -0.1);
  crystalSpire(Math.round(SX * 0.71) - 4, heights[Math.round(SX * 0.71) - 4 + (Math.round(SZ * 0.27) + 3) * SX] + 1, Math.round(SZ * 0.27) + 3, 5, 0.2);
  for (let i = 0; i < 10; i++) {
    const x = 8 + Math.floor(rng() * (SX - 16));
    const z = 8 + Math.floor(rng() * (SZ - 16));
    const h = heights[x + z * SX];
    if (h < SEA + 6 || h > SEA + 16) continue;
    const under = rawGet(x, h, z);
    if (under !== GRASS && under !== STONE && under !== SNOW) continue;
    crystalSpire(x, h + 1, z, 2 + Math.floor(rng() * 4), (rng() - 0.5) * 0.5);
  }

  // A handful of suspended islands, kept clear of the terrain below.
  let floaters = 0;
  for (let attempt = 0; attempt < 200 && floaters < 8; attempt++) {
    const fx = 24 + rng() * (SX - 48);
    const fz = 24 + rng() * (SZ - 48);
    const rx = 4 + rng() * 4.5;
    const rz = 4 + rng() * 4.5;
    const ry = 3 + rng() * 3;
    const fy = 46 + rng() * 12;
    if (fy - ry - 6 < heights[Math.floor(fx) + Math.floor(fz) * SX]) continue;
    floatingIsland(rng, fx, fy, fz, rx, ry, rz);
    floaters++;
  }

  // Coast-side ruins and a last scatter of glow.
  ruinedShrine(rng, 24 + Math.floor(rng() * 12), Math.round(SZ * 0.34));
  for (let i = 0; i < 40; i++) {
    const x = 6 + Math.floor(rng() * (SX - 12));
    const z = 6 + Math.floor(rng() * (SZ - 12));
    const h = heights[x + z * SX];
    if (h > SEA + 1) continue;
    if (rawGet(x, h, z) !== SAND) continue;
    putIfAir(x, h + 1, z, GLOW);
    putIfAir(x + 1, h + 1, z, GLOW);
    break;
  }

  scatterPlants(rng);

  // Cache the topmost solid voxel per column for lighting and spawn logic.
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) {
      let top = 0;
      for (let y = SY - 1; y >= 0; y--) {
        if (isSolidType(blocks[idx(x, y, z)])) {
          top = y;
          break;
        }
      }
      surface[x + z * SX] = top;
    }
  }

  rebuildAll();
}

// --------------------------------------------------------------------------
// chunk meshing
// --------------------------------------------------------------------------

const mask = new Int32Array(SY * CS);
const cell = [0, 0, 0];
const CORNER_U = [0, 1, 1, 0];
const CORNER_V = [0, 0, 1, 1];

function skyLightAt(x, y, z) {
  const top = surface[x + z * SX];
  if (y >= top) return 15;
  const l = 15 - (top - y) * 2;
  return l < 2 ? 2 : l;
}

function occupied(x, y, z) {
  if (y >= SY) return 0;
  if (!inside(x, y, z)) return 0;
  return isOpaqueType(blocks[idx(x, y, z)]) ? 1 : 0;
}

/** 0 = dark corner, 3 = fully open corner. */
function vertexAO(px, py, pz, ua, va, su, sv) {
  const ux = ua === 0 ? su : 0;
  const uy = ua === 1 ? su : 0;
  const uz = ua === 2 ? su : 0;
  const vx = va === 0 ? sv : 0;
  const vy = va === 1 ? sv : 0;
  const vz = va === 2 ? sv : 0;
  const s1 = occupied(px + ux, py + uy, pz + uz);
  const s2 = occupied(px + vx, py + vy, pz + vz);
  const cc = occupied(px + ux + vx, py + uy + vy, pz + uz + vz);
  const dark = s1 && s2 ? 3 : s1 + s2 + cc;
  return 3 - dark;
}

function buildChunk(cx, cz) {
  const x0 = cx * CS;
  const z0 = cz * CS;
  const solid = [];
  const water = [];
  const glows = [];

  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    const a = face.axis;
    const sgn = face.sign;
    const ua = face.u;
    const va = face.v;
    const aLen = a === 1 ? SY : CS;
    const uLen = ua === 1 ? SY : CS;
    const vLen = va === 1 ? SY : CS;
    const aStart = a === 0 ? x0 : a === 2 ? z0 : 0;
    const uStart = ua === 0 ? x0 : ua === 2 ? z0 : 0;
    const vStart = va === 0 ? x0 : va === 2 ? z0 : 0;
    const normal = NORMALS[f];
    const maskLen = uLen * vLen;

    for (let slice = 0; slice < aLen; slice++) {
      let any = false;
      for (let v = 0; v < vLen; v++) {
        for (let u = 0; u < uLen; u++) {
          const uu = uStart + u;
          const vv = vStart + v;
          cell[a] = aStart + slice;
          cell[ua] = uu;
          cell[va] = vv;
          const t = blocks[idx(cell[0], cell[1], cell[2])];
          if (t === AIR) continue;
          const nx = cell[0] + (a === 0 ? sgn : 0);
          const ny = cell[1] + (a === 1 ? sgn : 0);
          const nz = cell[2] + (a === 2 ? sgn : 0);
          const nt = inside(nx, ny, nz) ? blocks[idx(nx, ny, nz)] : AIR;
          if (t === WATER) {
            if (nt !== AIR) continue;
          } else if (isOpaqueType(nt)) {
            continue;
          }

          const lit = skyLightAt(nx, ny, nz);
          let code;
          if (t === WATER) {
            code = t | (lit << 8);
          } else {
            let a0 = vertexAO(nx, ny, nz, ua, va, -1, -1);
            let a1 = vertexAO(nx, ny, nz, ua, va, 1, -1);
            let a2 = vertexAO(nx, ny, nz, ua, va, 1, 1);
            let a3 = vertexAO(nx, ny, nz, ua, va, -1, 1);
            // Canopies are noisy by nature; one AO value per leaf face merges
            // far more of them without a visible difference in tone.
            if (t === LEAVES) {
              const avg = (a0 + a1 + a2 + a3 + 2) >> 2;
              a0 = a1 = a2 = a3 = avg;
            }
            code = t | (lit << 8) | (a0 << 12) | (a1 << 14) | (a2 << 16) | (a3 << 18);
          }
          mask[v * uLen + u] = code + 1;
          any = true;
        }
      }
      if (!any) continue;

      const cap = 12;
      for (let v = 0; v < vLen; v++) {
        for (let u = 0; u < uLen; u++) {
          const raw = mask[v * uLen + u];
          if (!raw) continue;
          const code = raw - 1;
          const t = code & 0xff;

          let w = 1;
          while (u + w < uLen && w < cap && mask[v * uLen + u + w] === raw) w++;
          let h = 1;
          outer: while (v + h < vLen && h < cap) {
            for (let k = 0; k < w; k++) {
              if (mask[(v + h) * uLen + u + k] !== raw) break outer;
            }
            h++;
          }
          for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) mask[(v + j) * uLen + u + i] = 0;
          }

          const plane = aStart + slice + (sgn > 0 ? 1 : 0);
          const u0 = uStart + u;
          const v0 = vStart + v;
          const corners = new Float32Array(12);
          const ao = [
            (code >>> 12) & 3,
            (code >>> 14) & 3,
            (code >>> 16) & 3,
            (code >>> 18) & 3,
          ];
          for (let ci = 0; ci < 4; ci++) {
            cell[a] = plane;
            cell[ua] = u0 + CORNER_U[ci] * w;
            cell[va] = v0 + CORNER_V[ci] * h;
            corners[ci * 3] = cell[0];
            corners[ci * 3 + 1] = cell[1];
            corners[ci * 3 + 2] = cell[2];
          }

          const isWater = t === WATER;
          let sink = 0;
          if (isWater && a === 1 && sgn > 0) {
            sink = 0.11;
            for (let ci = 0; ci < 4; ci++) corners[ci * 3 + 1] -= sink;
          }

          const cxw = (corners[0] + corners[3] + corners[6] + corners[9]) / 4;
          const cyw = (corners[1] + corners[4] + corners[7] + corners[10]) / 4;
          const czw = (corners[2] + corners[5] + corners[8] + corners[11]) / 4;
          const jitter = Math.floor(U.hash3i(Math.floor(cxw * 2.3), Math.floor(cyw * 2.3), Math.floor(czw * 2.3), 91) * 3);

          const quad = {
            x: cxw,
            y: cyw,
            z: czw,
            t,
            f,
            lit: (code >>> 8) & 0xf,
            ao,
            n: normal,
            jitter,
            corners,
            ds: false,
            plant: -1,
          };
          if (isWater) water.push(quad);
          else solid.push(quad);
        }
      }
    }
  }

  // Decorative plants as camera-independent crossed billboards.
  const plants = chunkPlants(cx, cz);
  for (let i = plants.length - 1; i >= 0; i--) {
    const p = plants[i];
    if (!isSolidType(blockAt(p.x, p.y - 1, p.z))) {
      plants.splice(i, 1);
      continue;
    }
    const h = p.h;
    const sets = [
      [p.x + 0.28, p.z + 0.28, p.x + 0.72, p.z + 0.72],
      [p.x + 0.72, p.z + 0.28, p.x + 0.28, p.z + 0.72],
    ];
    for (let s = 0; s < 2; s++) {
      const q = sets[s];
      const corners = new Float32Array(12);
      corners[0] = q[0]; corners[1] = p.y; corners[2] = q[1];
      corners[3] = q[2]; corners[4] = p.y; corners[5] = q[3];
      corners[6] = q[2]; corners[7] = p.y + h; corners[8] = q[3];
      corners[9] = q[0]; corners[10] = p.y + h; corners[11] = q[1];
      solid.push({
        x: p.x + 0.5,
        y: p.y + h * 0.5,
        z: p.z + 0.5,
        t: 0,
        f: 4,
        lit: 15,
        ao: [3, 3, 3, 3],
        n: [0, 1, 0],
        jitter: Math.floor(p.tone * 3),
        corners,
        ds: true,
        plant: p.kind,
      });
    }
  }

  // Emissive blocks in this chunk drive the bloom pass.
  for (let y = 0; y < SY; y++) {
    for (let z = z0; z < z0 + CS; z++) {
      for (let x = x0; x < x0 + CS; x++) {
        const t = blocks[idx(x, y, z)];
        if (t !== 0 && BLOCKS[t] && BLOCKS[t].emissive) {
          glows.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, t });
        }
      }
    }
  }

  const mesh = {
    cx,
    cz,
    solid,
    water,
    glows,
    centerX: x0 + CS / 2,
    centerZ: z0 + CS / 2,
  };
  chunkMap.set(cx + ',' + cz, mesh);
  return mesh;
}

export function rebuildAll() {
  chunkMap.clear();
  for (let cz = 0; cz < CHUNKS_Z; cz++) {
    for (let cx = 0; cx < CHUNKS_X; cx++) buildChunk(cx, cz);
  }
}

function rebuildAround(x, z) {
  const cx = Math.floor(x / CS);
  const cz = Math.floor(z / CS);
  const touchesWest = x % CS === 0;
  const touchesEast = x % CS === CS - 1;
  const touchesNorth = z % CS === 0;
  const touchesSouth = z % CS === CS - 1;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx < 0 && !touchesWest) continue;
      if (dx > 0 && !touchesEast) continue;
      if (dz < 0 && !touchesNorth) continue;
      if (dz > 0 && !touchesSouth) continue;
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= CHUNKS_X || nz >= CHUNKS_Z) continue;
      buildChunk(nx, nz);
    }
  }
}

function recomputeSurface(x, z) {
  let top = 0;
  for (let y = SY - 1; y >= 0; y--) {
    if (isSolidType(blocks[idx(x, y, z)])) {
      top = y;
      break;
    }
  }
  surface[x + z * SX] = top;
}

export function setBlock(x, y, z, t, record) {
  if (!inside(x, y, z)) return false;
  const i = idx(x, y, z);
  if (blocks[i] === t) return false;
  blocks[i] = t;
  if (record !== false) edits.set(i, t);
  recomputeSurface(x, z);

  // Plants sitting on or above a changed cell are no longer valid.
  const key = Math.floor(x / CS) + ',' + Math.floor(z / CS);
  const list = plantsByChunk.get(key);
  if (list) {
    for (let j = list.length - 1; j >= 0; j--) {
      const p = list[j];
      if (p.x === x && p.z === z && p.y >= y) list.splice(j, 1);
    }
  }

  rebuildAround(x, z);
  return true;
}

/** Serialisable edit set: [blockIndex, type] pairs, sorted for stable output. */
export function getEdits() {
  return Array.from(edits.entries()).sort((a, b) => a[0] - b[0]);
}

export function applyEdits(list) {
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i++) {
    const pair = list[i];
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const k = pair[0] | 0;
    const t = pair[1] | 0;
    const y = Math.floor(k / (SX * SZ));
    const rest = k - y * SX * SZ;
    const z = Math.floor(rest / SX);
    const x = rest - z * SX;
    if (!inside(x, y, z)) continue;
    blocks[idx(x, y, z)] = t & 0xff;
  }
  for (let z = 0; z < SZ; z++) {
    for (let x = 0; x < SX; x++) recomputeSurface(x, z);
  }
  rebuildAll();
}

export function findSpawn() {
  let bestX = -1;
  let bestZ = -1;
  let bestScore = -1e9;
  for (let z = 10; z < SZ - 10; z++) {
    for (let x = 10; x < SX - 10; x++) {
      const ground = heights[x + z * SX];
      if (ground <= SEA + 3 || ground > SEA + 16) continue;
      const top = columnTop(x, z);
      // Ground level only: never spawn on a floating island or a treetop.
      if (Math.abs(top - ground) > 1) continue;
      if (rawGet(x, top, z) !== GRASS) continue;
      if (rawGet(x, top + 1, z) !== AIR || rawGet(x, top + 2, z) !== AIR) continue;
      // Keep the spawn clear of tall grass and flowers so the first view is not
      // a wall of billboards.
      let crowded = false;
      for (let dz = -1; dz <= 1 && !crowded; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (plantAt(x + dx, z + dz)) {
            crowded = true;
            break;
          }
        }
      }
      if (crowded) continue;
      // Flat ground only: spawning on a cliff lip makes the first step a fall.
      let flat = true;
      for (let dz = -2; dz <= 2 && flat; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(top - columnTop(x + dx, z + dz)) > 2) {
            flat = false;
            break;
          }
        }
      }
      if (!flat) continue;
      const d = Math.hypot(x - LAKE.x, z - LAKE.z);
      // Elevated ground near the lake frames both the water and the sky.
      const score = top * 0.6 - Math.abs(d - 20) * 0.9 - Math.abs(x - SX / 2) * 0.05;
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestZ = z;
      }
    }
  }
  if (bestX < 0) {
    bestX = Math.floor(SX / 2);
    bestZ = Math.floor(SZ / 2);
  }
  const h = columnTop(bestX, bestZ);
  const yaw = Math.atan2(-(LAKE.x - bestX - 0.5), -(LAKE.z - bestZ - 0.5));
  return {
    x: bestX + 0.5,
    y: h + 1,
    z: bestZ + 0.5,
    yaw,
    height: h,
  };
}

export function stats() {
  let quads = 0;
  let waters = 0;
  let glows = 0;
  chunkMap.forEach((m) => {
    quads += m.solid.length;
    waters += m.water.length;
    glows += m.glows.length;
  });
  return { chunks: chunkMap.size, quads, waters, glows };
}
