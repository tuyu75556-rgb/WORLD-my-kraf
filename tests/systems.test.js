import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { SaveQueue } from "../src/systems/SaveQueue.js";
import { validateWorldSnapshot } from "../src/systems/SaveSystem.js";
import { WeatherSystem, weatherChoicesFor } from "../src/systems/WeatherSystem.js";
import { VoxelWorld } from "../src/world/VoxelWorld.js";
import { PlayerCombat } from "../src/controls/PlayerCombat.js";
import { TouchControls } from "../src/controls/TouchControls.js";
import { blockTextureNames } from "../src/graphics/BlockTextureAtlas.js";
import { GRAPHICS_PRESETS } from "../src/graphics/GraphicsManager.js";

test("save queue serializes operations and continues after a failed save", async () => {
  const queue = new SaveQueue();
  const events = [];
  const first = queue.enqueue(async () => {
    events.push("first-start");
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.push("first-end");
    throw new Error("storage unavailable");
  });
  const second = queue.enqueue(() => events.push("second"));
  await assert.rejects(first, /storage unavailable/);
  await second;
  await queue.idle();
  assert.deepEqual(events, ["first-start", "first-end", "second"]);
  assert.equal(queue.pending, false);
});

test("world snapshots require identity, player position, weather, seed, and time", () => {
  const base = {
    id: "world-1",
    name: "โลกทดสอบ",
    seed: 47,
    worldTime: 1500,
    player: { position: [1, 2, 3] },
    weather: { id: "rain" },
  };
  assert.equal(validateWorldSnapshot(base).version, 1);
  assert.equal(validateWorldSnapshot({ ...base, revision: 8 }).revision, 8);
  assert.throws(() => validateWorldSnapshot({ ...base, seed: Number.NaN }), /seed or world time/);
  assert.throws(() => validateWorldSnapshot({ ...base, player: {} }), /player data/);
  assert.throws(() => validateWorldSnapshot({ ...base, weather: undefined }), /weather data/);
});

test("weather choices follow biome climate and reject incompatible loaded weather", () => {
  assert.ok(weatherChoicesFor("snow").includes("heavySnow"));
  assert.ok(!weatherChoicesFor("snow").includes("heavyRain"));
  assert.ok(!weatherChoicesFor("desert").includes("snow"));
  const system = new WeatherSystem({ id: "snow", durationRemaining: 21 }, () => 0);
  system.setBiome("desert");
  assert.equal(system.state.id, "clear");
});

test("weather saves and restores duration, transition, wind, and snow depth", () => {
  const saved = {
    id: "heavySnow",
    from: "cloudy",
    intensity: 0.96,
    transition: 0.4,
    durationRemaining: 73,
    wind: 0.8,
    snowDepth: 3.5,
    temperature: 0.05,
  };
  const system = new WeatherSystem(saved);
  assert.deepEqual(system.serialize(), saved);
  system.accumulateSnow(15);
  assert.ok(system.state.snowDepth > saved.snowDepth);
  system.change("thunderstorm");
  assert.equal(system.state.transition, 0);
  assert.equal(system.state.from, "heavySnow");
});

test("weather update transitions gradually and thunder flash stays storm-only", () => {
  const system = new WeatherSystem({ id: "clear", from: "cloudy", transition: 0, durationRemaining: 10 }, () => 0);
  system.update(1, "plains");
  assert.ok(system.state.transition > 0 && system.state.transition < 1);
  assert.equal(system.state.id, "clear");
  assert.equal(system.lightning(() => 0), false);
  system.change("thunderstorm");
  assert.equal(system.lightning(() => 0), true);
  assert.ok(system.state.flash > 0);
});

test("voxel edits are grouped by chunk and restored without marking chunks dirty", () => {
  const first = new VoxelWorld(new THREE.Scene(), 12345);
  const ground = [...first.blocks.values()].find((block) => block.x === 2 && block.z === 3);
  assert.ok(ground);
  first.changeBlock(ground.x, ground.y, ground.z, "air");
  first.changeBlock(18, 4, 18, "oak_planks");
  const chunks = first.getDirtyChunks();
  assert.deepEqual(chunks.map((chunk) => chunk.id).sort(), ["0,0", "1,1"]);

  const restored = new VoxelWorld(new THREE.Scene(), 12345);
  restored.restoreChunks(chunks);
  assert.equal(restored.blocks.has(`${ground.x},${ground.y},${ground.z}`), false);
  assert.equal(restored.blocks.get("18,4,18").type, "oak_planks");
  assert.deepEqual(restored.getDirtyChunks(), []);
  first.dispose();
  restored.dispose();
});

test("player combat applies weapon profiles and shield damage reduction", () => {
  const combat = new PlayerCombat();
  assert.equal(combat.weaponFor("Diamond Sword"), "sword");
  assert.equal(combat.weaponFor("Wooden Spear"), "spear");
  assert.equal(combat.getAttackProfile("Diamond Axe").damage, 5);
  const attack = combat.attack("Stone Sword");
  assert.equal(attack.allowed, true);
  assert.equal(combat.attack("Stone Sword").allowed, false);
  combat.setBlocking(true);
  assert.equal(combat.reduceDamage(20), 7);
});

test("world streaming loads nearby chunks and unloads distant chunks", () => {
  const world = new VoxelWorld(new THREE.Scene(), 9876);
  world.streamAround(80, 80, 2);
  assert.ok(world.loadedChunks.size > 1);
  assert.ok(world.loadedChunks.has("5,5"));
  world.streamAround(-200, -200, 1);
  assert.ok(world.loadedChunks.size <= 9);
  world.dispose();
});

test("procedural texture atlas contains material-specific original tiles", () => {
  const textures = blockTextureNames();
  for (const name of ["grassTop", "grassSide", "dirt", "stone", "sand", "oakBark", "logEnd", "leaves", "water"]) {
    assert.ok(textures.includes(name), `Missing texture tile: ${name}`);
  }
  assert.deepEqual(
    [GRAPHICS_PRESETS.low.textureSize, GRAPHICS_PRESETS.medium.textureSize, GRAPHICS_PRESETS.high.textureSize, GRAPHICS_PRESETS.ultra.textureSize],
    [32, 64, 128, 256],
  );
});
