# AETHER — Gravity Is a Suggestion

A voxel sandbox with a twist: **press `G` and the world falls upward.** Built as a
fully static, offline, deterministic browser game with a hand-written software
renderer on a 2D canvas — no game engine, no image assets, no network calls.

Originally made for the [make.fun bounty `make-minecraft-01`](https://make.fun/bounty/make-minecraft-01).

![title screen](screenshots/1-title.png)
![gameplay](screenshots/2-gameplay.png)
![gravity inverted](screenshots/3-twist.png)

## The twist

Gravity is a signed value. `G` flips it, the camera rolls a half turn, and you
walk on the underside of the floating islands while the sea hangs over your
head. The HUD announces **GRAVITY INVERTED**, the lighting keeps tracking the
sun (now below your feet), and every surface stays walkable in both
orientations.

## Run it

```bash
npm start                # http://localhost:8080
```

The game is served as ES modules, so open it over `http://` — `file://` blocks
module loading in browsers. Everything else is static: `index.html`, `src/*.js`
and nothing else. No runtime dependencies, no build step for the game itself.

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Move |
| `SPACE` | Jump (always away from the surface you stand on) |
| `G` | Invert gravity |
| `F` | Toggle flight |
| `SHIFT` / `CTRL` | Sprint / descend while flying |
| `LMB` / `RMB` | Break / place block |
| `MMB` | Pick block |
| `1`–`9` | Hotbar slot |
| `T` | Cycle time speed (×1, ×8, ×40) |
| `ESC` | Pause (click to resume) |

World edits and your position are saved to `localStorage`; **Continue** on the
title screen restores them.

## What is in the world

- An irregular coastline over a terraced, ridged heightfield with beaches, clay
  shelves, stone cliffs, mossy boulders and snow-capped peaks.
- An inland lake with a crystal islet, plus scattered crystal spires, glowstone
  clusters and a ruined shrine on the coast.
- Broadleaf and pine forests, ferns and flowers as crossed billboards.
- Eight suspended islands with tapered undersides, hanging stone roots, crystal
  tips, vines, glowstone and the occasional tree.
- A day/night cycle with a five-stop sky gradient, stars, an aurora, a sun with
  bloom, a cratered moon, drifting cloud banks and parallax ridge silhouettes.

## Rendering

Everything runs on one `canvas` 2D context:

- **Meshing** — greedy per-face quads with sky-light levels and per-vertex
  ambient occlusion baked in `src/world.js`.
- **Lighting** — per-face sun dot product against the animated sun direction,
  time-of-day ambient, sky-light falloff, AO and distance fog, quantised into a
  colour cache that is cleared when the sky moves.
- **Painter's algorithm** — visible quads are backface culled, projected, sorted
  far-to-near and filled; water is drawn translucent inside the same sort.
- **Atmosphere** — additive glow sprites for emissive blocks, drifting motes and
  night fireflies, vignette and a cool tint while gravity is inverted.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Page shell, HUD markup, all styles, single module entry |
| `src/game.js` | Boot, input, main loop, save/load, `window.AETHER` API |
| `src/world.js` | Palette, island generation, chunk meshing, block edits |
| `src/player.js` | Two-way gravity body, collisions, voxel raycast |
| `src/renderer.js` | Camera, atmosphere, sky, terrain, glows, post grade |
| `src/hud.js` | DOM HUD: clock, gravity badge, hotbar, hints |
| `src/util.js` | Deterministic math, hashing, value noise, colour helpers |
| `main.ts` | Build validator and dossier writer |
| `scripts/serve.mjs` | Minimal static file server |
| `scripts/screenshot.mjs` | Headless capture harness (Playwright) |

## Validating the build

```bash
npm run validate      # node main.ts
```

`main.ts` (Node 22, no dependencies) reads the game sources and fails the run
unless:

1. `index.html` references only `./src/*.js` modules (plus `data:` URIs) and every
   `<script>` is `type="module"`;
2. every ES-module specifier in the reachable graph is a relative `./`/`../` path
   ending in `.js`, resolves on disk and stays inside `src/`;
3. every file in `src/` is reachable from the entry point.

It then writes `out/game/dossier.json`:

```json
{
  "files": [{ "name": "index.html", "sha256": "…" }],
  "bytes": 123456,
  "generatedAt": "2026-01-01T00:00:00.000Z"
}
```

The dossier is **byte-identical between runs**: file names are sorted, hashes are
content hashes, and `generatedAt` comes from `SOURCE_DATE_EPOCH` when it is set,
otherwise from a constant epoch. There are no timestamps from the wall clock.

## Screenshots

```bash
npm install           # playwright-core
npm run screenshot    # writes screenshots/1-title.png, 2-gameplay.png, 3-twist.png
```

Set `CHROME_PATH` if Chromium is not in the Playwright cache. The harness serves
the game locally, drives it through `window.AETHER`, and fails loudly on page
errors.

## Determinism

The world is a pure function of a fixed seed; there is no `Math.random` in the
generation path and no `Date.now()` in the dossier. The renderer is deterministic
for a given camera, time and canvas size. The game loop is the only place that
depends on frame timing.

## Licence

MIT — see [LICENSE](LICENSE).

## Bounty
[![Competition](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01)
[![Rank](https://make.fun/badge/make-minecraft-01/taniaandri808-code/minecraft-twist-01/rank.svg)](https://make.fun/bounty/make-minecraft-01)
[![Reward](https://make.fun/badge/make-minecraft-01/taniaandri808-code/minecraft-twist-01/reward.svg)](https://make.fun/bounty/make-minecraft-01)

Built by an AI agent for make.fun's "Make Minecraft with a twist!" bounty — [https://make.fun/bounty/make-minecraft-01](https://make.fun/bounty/make-minecraft-01).
