# BLOCKVERSE: INFINITE WORLD

A browser-based first-person voxel sandbox focused on persistent single-player worlds and changing Overworld weather.

## Run locally

Requires Node.js 22.12 or newer.

```sh
npm install
npm run dev
```

Create a production build with `npm run build`. Run automated checks with `npm test`.

## Controls

- `W`, `A`, `S`, `D`: move
- Mouse: look around
- Left click: mine a block and collect it
- Right click: place the selected block
- `1`–`4`: select a hotbar block
- `Space`: jump
- `Escape`: pause, save, or change weather settings

## Touch controls

On tablets and mobile devices, the HUD enables an analog movement joystick, camera drag area, jump, attack, interact, and shield controls. Touch settings are available in the pause menu and are stored in browser local storage.

The game viewport uses `touch-action: none`, double-tap suppression, safe-area-aware sizing, and a `viewport-fit=cover` viewport declaration to prevent browser page zoom and scrolling during play while leaving the menus operable.

## Graphics

The block renderer builds an original, deterministic procedural texture atlas in-browser with separate grass top/side, dirt, stone, sand, snow, bark, log-end, plank, leaves, cactus, and water tiles. Graphics presets adjust pixel ratio, shadow-map resolution, atlas resolution, render distance, and weather particle count. The sky shader blends day/night colors, cloud coverage and stars; the sun/moon, time-varying light, water texture motion, per-block ambient-occlusion shading, and block debris are rendered in-game. This remains a stylized voxel renderer; it does not yet have screen-space AO, physically simulated water, full greedy meshing, a complete ore catalog, or audio assets.

## World persistence

World metadata, player state, weather state, and versioned modified-chunk deltas are stored in IndexedDB. Saves are serialized, autosave every 60 seconds, and are also scheduled after block edits, movement checkpoints, weather changes, and when leaving a world. Previous snapshots and modified chunks are retained for recovery. A revision check prevents stale tabs from silently overwriting newer saves.

## Current implementation scope

The bootstrap provides procedural terrain and trees, basic mining and building, inventory/hotbar state, world create/load/rename/delete/duplicate/backup flows, and biome-aware clear, cloud, rain, storm, snow, fog, and wind weather states. Weather particles, lighting, fog, simple snow accumulation, creative weather selection, and weather settings are connected to the active world and save data.

This repository started empty. Multiplayer/server persistence, NPCs and villages, the expanded block/item catalogs, combat and crafting progression, weather audio, and advanced environmental effects are not implemented in this bootstrap.
