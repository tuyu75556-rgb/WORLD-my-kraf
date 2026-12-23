import * as THREE from "three";
import { AutoSaveManager } from "./systems/AutoSaveManager.js";
import { SaveQueue } from "./systems/SaveQueue.js";
import { SaveSystem } from "./systems/SaveSystem.js";
import { WEATHER, WeatherSystem } from "./systems/WeatherSystem.js";
import { VoxelWorld } from "./world/VoxelWorld.js";
import { renderWorldList } from "./ui/WorldManagementUI.js";
import { TouchControls } from "./controls/TouchControls.js";
import { PlayerCombat } from "./controls/PlayerCombat.js";
import { GraphicsManager } from "./graphics/GraphicsManager.js";
import { SkySystem } from "./graphics/SkySystem.js";
import "./ui/styles.css";

const BLOCK_DEBRIS_COLORS = {
  grass: "#638f4b",
  dirt: "#806044",
  stone: "#777d82",
  sand: "#c7b478",
  snow: "#d8e5e9",
  oak_log: "#75502d",
  oak_planks: "#a77b48",
  leaves: "#47784b",
  cactus: "#2f7a45",
};

const worldElement = document.querySelector("#world");
const menuElement = document.querySelector("#menu");
const pauseElement = document.querySelector("#pause");
const hudElement = document.querySelector("#hud");
const toastElement = document.querySelector("#toast");
const saves = new SaveSystem();
const saveQueue = new SaveQueue();
const settings = {
  weatherEnabled: true,
  weatherQuality: "medium",
  rainDensity: 0.75,
  snowDensity: 0.65,
  fogEnabled: true,
  windEnabled: true,
};
let game = null;
let toastTimer = null;
let lastFrame = performance.now();

renderMainMenu().catch((error) => showToast(`เปิดเมนูไม่ได้: ${error.message}`));
window.addEventListener("resize", () => game?.resize());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") game?.saveNow().catch(() => {});
});

async function renderMainMenu() {
  const worlds = await saves.listWorlds();
  menuElement.innerHTML = `
    <div class="panel">
      <h1 class="brand">BLOCKVERSE<span>INFINITE WORLD</span></h1>
      <p class="subtitle">สำรวจ สร้าง และเก็บรักษาโลกของคุณ</p>
      <div class="section-title"><h2>สร้างโลกใหม่</h2></div>
      <form id="create-world" class="form-grid">
        <label>ชื่อโลก<input name="name" maxlength="48" value="โลกใหม่" required></label>
        <label>Seed<input name="seed" type="number" value="${Math.floor(Math.random() * 999999)}"></label>
        <label>โหมดเกม<select name="gameMode"><option value="survival">เอาชีวิตรอด</option><option value="creative">สร้างสรรค์</option></select></label>
        <div class="instructions">โลกจะบันทึกอัตโนมัติทุก 60 วินาทีและเมื่อมีการเปลี่ยนแปลงสำคัญ</div>
        <button type="submit">สร้างและเข้าเล่น</button>
      </form>
      <div class="section-title"><h2>โลกของฉัน</h2><button id="refresh-worlds" class="secondary">รีเฟรช</button></div>
      <div id="world-list" class="world-list">${renderWorldList(worlds)}</div>
      <p class="instructions">ควบคุม: WASD เดิน · เมาส์มอง · คลิกซ้ายขุด · คลิกขวาวาง · Space กระโดด · Esc พัก · 1-4 เลือกบล็อก</p>
    </div>`;
  menuElement.classList.remove("hidden");
  menuElement.querySelector("#create-world").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const world = await saves.createWorld({
        name: String(form.get("name")).trim(),
        seed: Number(form.get("seed")) || 1,
        gameMode: String(form.get("gameMode")),
      });
      startGame(world, []);
    } catch (error) {
      showToast(`สร้างโลกไม่สำเร็จ: ${error.message}`);
    }
  });
  menuElement.querySelector("#refresh-worlds").addEventListener("click", () => renderMainMenu().catch(showError));
  menuElement.querySelector("#world-list").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    const card = event.target.closest("[data-world-id]");
    if (!button || !card) return;
    const id = card.dataset.worldId;
    try {
      if (button.dataset.action === "load") {
        const saved = await saves.loadWorld(id);
        startGame(saved.world, saved.chunks);
        if (saved.recovered) showToast("กู้คืนโลกจากข้อมูลสำรองแล้ว");
      } else if (button.dataset.action === "rename") {
        const name = window.prompt("ตั้งชื่อโลกใหม่");
        if (name?.trim()) await saves.renameWorld(id, name);
        await renderMainMenu();
      } else if (button.dataset.action === "delete") {
        if (window.confirm("ยืนยันลบโลกนี้หรือไม่? การลบไม่สามารถย้อนกลับได้")) {
          await saves.deleteWorld(id);
          await renderMainMenu();
        }
      } else if (button.dataset.action === "duplicate") {
        await saves.duplicateWorld(id);
        await renderMainMenu();
      } else if (button.dataset.action === "backup") {
        await saveQueue.enqueue(async () => {
          const saved = await saves.loadWorld(id);
          await saves.saveWorld(saved.world, []);
        });
        const backups = await saves.listBackups(id);
        showToast(`สำรองโลกเรียบร้อย (${backups.length} ชุด)`);
      }
    } catch (error) {
      showError(error);
    }
  });
}

function startGame(snapshot, chunks) {
  game?.dispose();
  game = new Game(snapshot, chunks);
  menuElement.classList.add("hidden");
  pauseElement.classList.add("hidden");
  hudElement.classList.remove("hidden");
  game.renderHud();
  if (!matchMedia("(pointer: coarse)").matches) game.renderer.domElement.requestPointerLock?.();
}

class Game {
  constructor(snapshot, savedChunks) {
    this.worldData = snapshot;
    this.player = structuredClone(snapshot.player);
    this.worldTime = snapshot.worldTime;
    this.playtime = snapshot.totalPlaytime ?? 0;
    this.elapsed = 0;
    this.dirty = false;
    this.lastCheckpoint = [...this.player.position];
    this.inventory = { ...this.player.inventory };
    this.hotbar = [...this.player.hotbar];
    this.selectedItem = this.player.selectedItem ?? this.hotbar[0] ?? "grass";
    this.settings = {
      ...settings,
      ...snapshot.configuration?.weatherSettings,
      graphicsQuality: snapshot.configuration?.graphicsQuality ?? "medium",
      renderDistance: snapshot.configuration?.renderDistance,
      textureSize: snapshot.configuration?.textureSize,
      shadowsEnabled: snapshot.configuration?.shadowsEnabled ?? true,
      ambientOcclusion: snapshot.configuration?.ambientOcclusion ?? true,
      waterQuality: snapshot.configuration?.waterQuality ?? "high",
      cloudQuality: snapshot.configuration?.cloudQuality ?? 1,
      particleDensity: snapshot.configuration?.particleDensity ?? 1,
      treeDensity: snapshot.configuration?.treeDensity ?? 1,
    };
    this.velocityY = 0;
    this.keys = new Set();
    this.pointerLocked = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 120);
    this.camera.rotation.order = "YXZ";
    this.yaw = this.player.rotation?.[0] ?? 0;
    this.pitch = this.player.rotation?.[1] ?? 0;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    worldElement.replaceChildren(this.renderer.domElement);

    this.ambientLight = new THREE.HemisphereLight(0xcce7ff, 0x514b37, 1.2);
    this.scene.add(this.ambientLight);
    this.moonLight = new THREE.DirectionalLight(0x829bd2, 0.18);
    this.scene.add(this.moonLight);
    this.sun = new THREE.DirectionalLight(0xffedc4, 2.2);
    this.sun.position.set(-15, 30, 12);
    this.sun.castShadow = true;
    this.sun.shadow.camera.left = -38;
    this.sun.shadow.camera.right = 38;
    this.sun.shadow.camera.top = 38;
    this.sun.shadow.camera.bottom = -38;
    this.sun.shadow.bias = -0.0002;
    this.sun.target.position.set(...this.player.position);
    this.scene.add(this.sun.target);
    this.graphics = new GraphicsManager(this.renderer, this.sun, {
      quality: this.settings.graphicsQuality,
      shadows: this.settings.shadowsEnabled !== false,
      textureSize: this.settings.textureSize,
      renderDistance: this.settings.renderDistance,
    });
    this.scene.add(this.sun);
    const anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.world = new VoxelWorld(this.scene, snapshot.seed, {
      textureSize: this.settings.textureSize ?? this.graphics.getTextureSize(),
      anisotropy,
      initialRenderRadius: this.getRenderRadius(),
    });
    this.world.setAmbientOcclusion(this.settings.ambientOcclusion !== false);
    this.world.setTreeDensity(this.settings.treeDensity ?? 1);
    this.world.restoreChunks(savedChunks);
    this.world.streamAround(this.player.position[0], this.player.position[2], this.getRenderRadius());
    this.touchMove = { x: 0, y: 0 };
    this.touchControls = new TouchControls(
      (move) => { this.touchMove = move; },
      (dx, dy) => {
        this.yaw -= dx;
        this.pitch = Math.max(-1.52, Math.min(1.52, this.pitch - dy));
      },
      (action, held) => this.handleTouchAction(action, held),
    );
    if (snapshot.configuration?.controlSettings) this.touchControls.saveSettings(snapshot.configuration.controlSettings);
    this.touchControls.mount(worldElement);
    this.combat = new PlayerCombat();
    this.weather = new WeatherSystem(snapshot.weather);
    this.weather.setBiome(this.world.biomeAt(this.player.position[0], this.player.position[2]));
    this.sky = new SkySystem(this.scene);
    this.camera.position.set(...this.player.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.scene.fog = new THREE.FogExp2(0x87b8dc, 0.0015);
    this.fogDayColor = new THREE.Color(0xb9c6cc);
    this.fogNightColor = new THREE.Color(0x111a31);
    this.world.setWaterQuality(this.settings.waterQuality);
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 6;
    this.pointer = new THREE.Vector2(0, 0);
    this.particleCount = 900;
    this.activeParticleCount = Math.min(
      this.particleCount,
      Math.round(this.graphics.getParticleCount() * this.settings.particleDensity),
    );
    this.particlePositions = new Float32Array(this.particleCount * 3);
    this.particleGeometry = new THREE.BufferGeometry();
    this.particleGeometry.setAttribute("position", new THREE.BufferAttribute(this.particlePositions, 3));
    this.particleMaterial = new THREE.PointsMaterial({ color: "#e7f3ff", size: 0.075, transparent: true, opacity: 0.72, depthWrite: false });
    this.particles = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.scene.add(this.particles);
    this.debris = [];
    this.debrisCursor = 0;
    this.debrisGeometry = new THREE.BufferGeometry();
    this.debrisPositions = new Float32Array(120 * 3);
    this.debrisGeometry.setAttribute("position", new THREE.BufferAttribute(this.debrisPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.debrisMaterial = new THREE.PointsMaterial({ color: "#e7c99b", size: 0.095, transparent: true, opacity: 0.9, depthWrite: false });
    this.debrisPoints = new THREE.Points(this.debrisGeometry, this.debrisMaterial);
    this.scene.add(this.debrisPoints);
    this.snowOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshBasicMaterial({ color: "#e8f1f5", transparent: true, opacity: 0, depthWrite: false }),
    );
    this.snowOverlay.rotation.x = -Math.PI / 2;
    this.snowOverlay.position.y = 0.06;
    this.scene.add(this.snowOverlay);
    this.hudElement = hudElement;
    this.paused = false;

    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onKeyUp = (event) => this.keys.delete(event.code);
    this.onMouseMove = (event) => {
      if (!this.pointerLocked) return;
      this.yaw -= event.movementX * 0.0022;
      this.pitch = Math.max(-1.52, Math.min(1.52, this.pitch - event.movementY * 0.0022));
    };
    this.onPointerLock = () => {
      this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
      if (!this.pointerLocked && !this.paused) this.openPause();
    };
    this.onMouseDown = (event) => {
      if (!this.pointerLocked) {
        this.renderer.domElement.requestPointerLock?.();
        return;
      }
      this.interact(event.button);
    };
    this.onContextMenu = (event) => event.preventDefault();
    this.renderer.domElement.addEventListener("mousedown", this.onMouseDown);
    this.renderer.domElement.addEventListener("contextmenu", this.onContextMenu);
    this.onCanvasPointerDown = (event) => {
      if (event.pointerType === "touch") event.preventDefault();
    };
    this.onGameTouchEnd = (event) => {
      if (!event.target.closest("canvas, .touch-controls")) return;
      const now = performance.now();
      if (now - (this.lastTouchEnd ?? 0) < 350) event.preventDefault();
      this.lastTouchEnd = now;
    };
    this.renderer.domElement.addEventListener("pointerdown", this.onCanvasPointerDown, { passive: false });
    worldElement.addEventListener("touchend", this.onGameTouchEnd, { passive: false });
    document.addEventListener("pointerlockchange", this.onPointerLock);
    document.addEventListener("mousemove", this.onMouseMove);
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("keyup", this.onKeyUp);
    this.onHotbarClick = (event) => {
      const slot = event.target.closest(".slot[data-item]");
      if (!slot) return;
      this.selectedItem = slot.dataset.item;
      this.markDirty();
      this.renderHud();
    };
    hudElement.addEventListener("click", this.onHotbarClick);
    this.autosave = new AutoSaveManager({
      save: () => this.saveNow(),
      onError: () => showToast("เกิดข้อผิดพลาดในการบันทึกโลก"),
    });
    this.autosave.start();
    this.frame = requestAnimationFrame((time) => this.animate(time));
  }

  handleKeyDown(event) {
    if (event.code === "Escape") {
      if (!this.paused) this.openPause();
      return;
    }
    if (event.code.startsWith("Digit")) {
      const index = Number(event.code.slice(-1)) - 1;
      if (this.hotbar[index]) {
        this.selectedItem = this.hotbar[index];
        this.markDirty();
        this.renderHud();
      }
    }
    if (["KeyW", "KeyA", "KeyS", "KeyD", "Space"].includes(event.code)) {
      event.preventDefault();
      this.keys.add(event.code);
    }
  }

  animate(now) {
    const delta = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    if (!this.paused) {
      this.elapsed += delta;
      this.playtime += delta;
      this.worldTime = (this.worldTime + delta * 60) % 86400;
      this.move(delta);
      this.world.update(delta);
      this.updateWeather(delta);
      this.renderHud();
    }
    this.renderer.render(this.scene, this.camera);
    this.frame = requestAnimationFrame((time) => this.animate(time));
  }

  move(delta) {
    const speed = 5.2 * delta;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const movement = new THREE.Vector3();
    if (this.keys.has("KeyW")) movement.add(forward);
    if (this.keys.has("KeyS")) movement.sub(forward);
    if (this.keys.has("KeyD")) movement.add(right);
    if (this.touchMove.y > 0.12) movement.add(forward.clone().multiplyScalar(this.touchMove.y));
    if (this.touchMove.y < -0.12) movement.add(forward.clone().multiplyScalar(this.touchMove.y));
    if (this.touchMove.x > 0.12) movement.add(right.clone().multiplyScalar(this.touchMove.x));
    if (this.touchMove.x < -0.12) movement.add(right.clone().multiplyScalar(this.touchMove.x));
    if (this.keys.has("KeyA")) movement.sub(right);
    if (movement.lengthSq()) {
      movement.normalize().multiplyScalar(speed);
      this.player.position[0] += movement.x;
      this.player.position[2] += movement.z;
    }
    const floor = this.world.terrainAt(this.player.position[0], this.player.position[2]) + 1.72;
    if (this.keys.has("Space") && this.player.position[1] <= floor + 0.03) this.velocityY = 6.2;
    this.velocityY -= 15 * delta;
    this.player.position[1] = Math.max(floor, this.player.position[1] + this.velocityY * delta);
    if (this.player.position[1] === floor) this.velocityY = 0;
    this.camera.position.set(this.player.position[0], this.player.position[1], this.player.position[2]);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.world.streamAround(this.player.position[0], this.player.position[2], this.getRenderRadius());
    if (Math.hypot(this.player.position[0] - this.lastCheckpoint[0], this.player.position[2] - this.lastCheckpoint[2]) > 8) {
      this.lastCheckpoint = [...this.player.position];
      this.markDirty();
      this.scheduleSave();
    }
  }

  interact(button) {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.world.blockMeshes, false)[0];
    if (!hit) return;
    const block = hit.object.userData.blocks[hit.instanceId];
    if (button === 0) {
      if (block.y <= this.world.terrainAt(block.x, block.z) - 1) return;
      this.spawnBlockDebris(block, BLOCK_DEBRIS_COLORS[block.type]);
      this.world.changeBlock(block.x, block.y, block.z, "air");
      this.inventory[block.type] = (this.inventory[block.type] ?? 0) + 1;
      this.markDirty();
      this.scheduleSave();
      this.renderHud();
    } else if (button === 2 && this.selectedItem && (this.inventory[this.selectedItem] ?? 0) > 0) {
      const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const target = {
        x: Math.round(block.x + normal.x),
        y: Math.round(block.y + normal.y),
        z: Math.round(block.z + normal.z),
      };
      const playerBlockX = Math.round(this.player.position[0]);
      const playerBlockZ = Math.round(this.player.position[2]);
      if (Math.abs(target.x - playerBlockX) < 1 && Math.abs(target.z - playerBlockZ) < 1 && target.y >= this.player.position[1] - 1) return;
      if (!this.world.changeBlock(target.x, target.y, target.z, this.selectedItem)) return;
      this.inventory[this.selectedItem] -= 1;
      this.markDirty();
      this.scheduleSave();
      this.renderHud();
    }
  }

  getRenderRadius() {
    const quality = this.settings.graphicsQuality ?? "medium";
    if (Number.isFinite(this.settings.renderDistance)) return this.settings.renderDistance;
    const base = matchMedia("(pointer: coarse)").matches ? 2 : 3;
    return quality === "low" ? 1 : quality === "high" || quality === "ultra" ? base + 1 : base;
  }

  handleTouchAction(action, held) {
    if (action === "jump" && held) {
      const floor = this.world.terrainAt(this.player.position[0], this.player.position[2]) + 1.72;
      if (this.player.position[1] <= floor + 0.03) this.velocityY = 6.2;
      return;
    }
    if (action === "shield") {
      this.combat.setBlocking(held);
      showToast(held ? "กางโล่ป้องกัน" : "ยกเลิกการป้องกัน");
      return;
    }
    if (!held) return;
    if (action === "attack") this.attack();
    if (action === "interact") this.interactNearby();
  }

  attack() {
    const result = this.combat.attack(this.selectedItem);
    if (!result.allowed) {
      showToast(result.reason);
      return;
    }
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.far = result.profile.range;
    const hit = this.raycaster.intersectObjects(this.world.blockMeshes, false)[0];
    if (!hit) {
      showToast("ไม่ได้โจมตีเป้าหมาย");
      return;
    }
    const block = hit.object.userData.blocks[hit.instanceId];
    if (block.type === "bedrock") return;
    if (this.combat.weaponFor(this.selectedItem) === "hand") {
      showToast("ใช้ปุ่มโจมตีถือว่าออกแรงเตรียมต่อสู้");
      return;
    }
    if (["oak_log", "leaves", "stone", "dirt", "grass"].includes(block.type)) {
      this.spawnBlockDebris(block, BLOCK_DEBRIS_COLORS[block.type]);
      this.world.changeBlock(block.x, block.y, block.z, "air");
      this.inventory[block.type] = (this.inventory[block.type] ?? 0) + 1;
      this.markDirty();
      this.scheduleSave();
      this.renderHud();
      showToast(`โจมตีสำเร็จ · ความเสียหาย ${result.profile.damage}`);
    }
  }

  interactNearby() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.far = 5;
    const hit = this.raycaster.intersectObjects(this.world.blockMeshes, false)[0];
    if (!hit) {
      showToast("ไม่พบสิ่งที่โต้ตอบได้");
      return;
    }
    const block = hit.object.userData.blocks[hit.instanceId];
    if (["oak_log", "oak_planks", "oak_leaves"].includes(block.type) || block.type === "leaves") {
      showToast("เก็บวัสดุใกล้ตัว");
      this.spawnBlockDebris(block, BLOCK_DEBRIS_COLORS[block.type]);
      this.inventory[block.type] = (this.inventory[block.type] ?? 0) + 1;
      this.world.changeBlock(block.x, block.y, block.z, "air");
      this.markDirty();
      this.scheduleSave();
      this.renderHud();
      return;
    }
    showToast("โต้ตอบบล็อกเรียบร้อย");
  }

  updateWeather(delta) {
    const biome = this.world.biomeAt(this.player.position[0], this.player.position[2]);
    const previousWeather = this.weather.state.id;
    this.weather.setBiome(biome);
    this.weather.update(delta, biome);
    if (this.weather.state.id !== previousWeather) {
      this.markDirty();
      this.scheduleSave();
    }
    this.weather.accumulateSnow(delta);
    const visual = this.weather.visual;
    const transition = this.weather.state.transition;
    const targetColor = new THREE.Color(visual.color);
    const previousColor = new THREE.Color(WEATHER[this.weather.state.from].color);
    const atmosphereColor = previousColor.lerp(targetColor, transition);
    const targetFog = this.settings.fogEnabled ? visual.fog : 0;
    this.scene.fog.density += (targetFog - this.scene.fog.density) * Math.min(1, delta * 0.4);
    const dayPhase = (this.worldTime % 86400) / 86400;
    const daylight = Math.max(0.16, Math.sin(dayPhase * Math.PI * 2 - Math.PI / 2) * 0.5 + 0.5);
    const solarAngle = dayPhase * Math.PI * 2 - Math.PI / 2;
    const solarX = Math.cos(solarAngle);
    const solarY = Math.sin(solarAngle);
    this.sun.position.set(
      this.player.position[0] + solarX * 42,
      this.player.position[1] + Math.max(4, solarY * 48),
      this.player.position[2] + 20,
    );
    this.sun.target.position.set(...this.player.position);
    this.moonLight.position.set(
      this.player.position[0] - solarX * 34,
      this.player.position[1] + Math.max(8, -solarY * 30),
      this.player.position[2] - 16,
    );
    this.moonLight.intensity = (1 - daylight) * 0.24;
    this.sun.intensity = daylight * (1.8 - visual.cloud * 1.1) + this.weather.state.flash * 2;
    this.sun.color.setRGB(
      1,
      0.72 + daylight * 0.22,
      0.48 + daylight * 0.48,
    );
    this.ambientLight.intensity = 0.18 + daylight * (1.02 - visual.cloud * 0.4);
    this.sky.update(this.camera, delta, daylight, visual.cloud * (this.settings.cloudQuality ?? 1), dayPhase);
    this.scene.fog.color.copy(atmosphereColor).lerp(this.fogNightColor, 1 - daylight).lerp(this.fogDayColor, daylight);
    const particleRate = this.settings.weatherQuality === "off" ? 0 : this.settings.weatherQuality === "low" ? 0.35 : 1;
    const precipitation = this.settings.weatherEnabled ? Math.max(
      visual.rain * this.settings.rainDensity,
      visual.snow * this.settings.snowDensity,
    ) * particleRate : 0;
    const positions = this.particleGeometry.attributes.position.array;
    const wind = this.settings.windEnabled ? this.weather.state.wind : 0;
    for (let index = 0; index < this.activeParticleCount; index += 1) {
      const offset = index * 3;
      positions[offset + 1] -= delta * (visual.snow ? 3 : 18) * precipitation;
      positions[offset] += delta * wind * 2;
      if (positions[offset + 1] < this.camera.position.y - 7 || positions[offset + 1] > this.camera.position.y + 16) {
        positions[offset] = this.camera.position.x + (Math.random() - 0.5) * 26;
        positions[offset + 1] = this.camera.position.y + 8 + Math.random() * 10;
        positions[offset + 2] = this.camera.position.z + (Math.random() - 0.5) * 26;
      }
      if (precipitation === 0) positions[offset + 1] = this.camera.position.y + 200;
    }
    for (let index = this.activeParticleCount; index < this.particleCount; index += 1) {
      positions[index * 3 + 1] = this.camera.position.y + 200;
    }
    this.particleGeometry.attributes.position.needsUpdate = true;
    this.particleMaterial.size = visual.snow ? 0.12 : 0.05;
    this.particleMaterial.opacity = precipitation > 0 ? Math.min(0.78, precipitation * 0.8) : 0;
    this.particleMaterial.color.set(visual.snow ? "#f5fbff" : "#b6d8ee");
    this.snowOverlay.position.set(this.player.position[0], this.world.terrainAt(this.player.position[0], this.player.position[2]) + 0.06 + this.weather.state.snowDepth * 0.02, this.player.position[2]);
    this.snowOverlay.material.opacity = Math.min(0.68, this.weather.state.snowDepth * 0.12);
    this.updateDebris(delta);
  }

  spawnBlockDebris(block, color) {
    const palette = new THREE.Color(color ?? "#93836f");
    for (let index = 0; index < 12; index += 1) {
      const slot = this.debrisCursor % 120;
      const particle = this.debris[slot] ?? {};
      Object.assign(particle, {
        x: block.x + (Math.random() - 0.5) * 0.8,
        y: block.y + (Math.random() - 0.5) * 0.8,
        z: block.z + (Math.random() - 0.5) * 0.8,
        vx: (Math.random() - 0.5) * 2.5,
        vy: 0.8 + Math.random() * 2.2,
        vz: (Math.random() - 0.5) * 2.5,
        life: 0.35 + Math.random() * 0.5,
        color: palette.clone().multiplyScalar(0.78 + Math.random() * 0.4),
      });
      this.debris[slot] = particle;
      this.debrisCursor += 1;
    }
    this.updateDebris(0);
  }

  updateDebris(delta) {
    let visible = 0;
    for (const particle of this.debris) {
      particle.life -= delta;
      if (particle.life <= 0) continue;
      particle.vy -= delta * 7.5;
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.z += particle.vz * delta;
      const offset = visible * 3;
      this.debrisPositions[offset] = particle.x;
      this.debrisPositions[offset + 1] = particle.y;
      this.debrisPositions[offset + 2] = particle.z;
      visible += 1;
    }
    this.debrisGeometry.setDrawRange(0, visible);
    this.debrisGeometry.attributes.position.needsUpdate = true;
    this.debrisMaterial.opacity = visible ? 0.82 : 0;
  }

  createSnapshot() {
    this.player.position = [...this.player.position];
    this.player.rotation = [this.yaw, this.pitch];
    this.player.inventory = { ...this.inventory };
    this.player.hotbar = [...this.hotbar];
    this.player.selectedItem = this.selectedItem;
    this.worldData.player = this.player;
    this.worldData.worldTime = this.worldTime;
    this.worldData.day = Math.floor(this.worldTime / 86400) + 1;
    this.worldData.weather = this.weather.serialize();
    this.worldData.configuration = {
      ...this.worldData.configuration,
      weatherSettings: { ...this.settings },
      controlSettings: { ...this.touchControls.settings },
      graphicsQuality: this.settings.graphicsQuality ?? "medium",
      renderDistance: this.settings.renderDistance ?? this.getRenderRadius(),
      textureSize: this.graphics.getTextureSize(),
      shadowsEnabled: this.settings.shadowsEnabled,
      ambientOcclusion: this.settings.ambientOcclusion,
      waterQuality: this.settings.waterQuality,
      cloudQuality: this.settings.cloudQuality,
      particleDensity: this.settings.particleDensity,
      treeDensity: this.settings.treeDensity,
    };
    this.worldData.totalPlaytime = this.playtime;
    this.worldData.generatedChunks = [...this.world.loadedChunks.keys()];
    return this.worldData;
  }

  async saveNow() {
    if (!this.worldData) return;
    await saveQueue.enqueue(async () => {
      if (!this.worldData) return;
      const chunks = this.world.getDirtyChunks();
      const snapshot = structuredClone(this.createSnapshot());
      const stored = await saves.saveWorld(snapshot, chunks);
      this.worldData.revision = stored.revision;
      this.world.markChunksSaved(chunks);
      this.dirty = false;
    });
  }

  markDirty() {
    this.dirty = true;
  }

  scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow().catch(() => showToast("เกิดข้อผิดพลาดในการบันทึกโลก")), 1600);
  }

  renderHud() {
    if (!this.hudElement || !this.weather) return;
    const biome = this.world.biomeAt(this.player.position[0], this.player.position[2]);
    const biomeNames = { plains: "ที่ราบ", forest: "ป่า", mountain: "ภูเขา", desert: "ทะเลทราย", snow: "เขตหิมะ", jungle: "ป่าดิบชื้น", swamp: "หนองน้ำ" };
    const slots = this.hotbar.map((item) => `
      <button type="button" class="slot ${item === this.selectedItem ? "active" : ""}" data-item="${escapeHtml(item)}" aria-label="เลือก ${escapeHtml(item)}">${escapeHtml(item)}<small>${this.inventory[item] ?? 0}</small></button>`).join("");
    this.hudElement.innerHTML = `
      <div class="hud-top"><strong>${escapeHtml(this.worldData.name)}</strong>
        <span>หัวใจ 20 · หิว 20 · เกราะ 0 · ${biomeNames[biome]} · ${this.weather.visual.label} · วันที่ ${Math.floor(this.worldTime / 86400) + 1}</span></div>
      <div class="crosshair"></div><div class="hotbar">${slots}</div>
      <div class="controls-hint">WASD เดิน · คลิกซ้ายขุด · คลิกขวาวาง · Esc พัก</div>`;
  }

  openPause() {
    if (this.paused) return;
    this.paused = true;
    document.body.classList.add("game-paused");
    this.keys.clear();
    pauseElement.innerHTML = `
      <div class="panel pause-panel"><h2>หยุดเกม</h2>
        <p class="subtitle">${escapeHtml(this.worldData.name)} · ${this.weather.visual.label}</p>
        <div class="button-row">
          <button id="resume-game">เล่นต่อ</button>
          <button id="save-world" class="secondary">บันทึกโลก</button>
          <button id="game-settings" class="secondary">ตั้งค่า</button>
          <button id="exit-world" class="danger">กลับเมนูโลก</button>
        </div>
        <div id="settings-area"></div></div>`;
    pauseElement.classList.remove("hidden");
    pauseElement.querySelector("#resume-game").addEventListener("click", () => {
      pauseElement.classList.add("hidden");
      this.paused = false;
      document.body.classList.remove("game-paused");
      this.renderer.domElement.requestPointerLock?.();
    });
    pauseElement.querySelector("#save-world").addEventListener("click", async () => {
      try {
        await this.saveNow();
        showToast("บันทึกโลกเรียบร้อยแล้ว");
      } catch {
        showToast("เกิดข้อผิดพลาดในการบันทึกโลก");
      }
    });
    pauseElement.querySelector("#game-settings").addEventListener("click", () => this.renderSettings());
    pauseElement.querySelector("#exit-world").addEventListener("click", async () => {
      try {
        await this.saveNow();
        document.exitPointerLock?.();
        this.dispose();
        document.body.classList.remove("game-paused");
        pauseElement.classList.add("hidden");
        hudElement.classList.add("hidden");
        await renderMainMenu();
      } catch {
        showToast("เกิดข้อผิดพลาดในการบันทึกโลก");
      }
    });
  }

  renderSettings() {
    const area = pauseElement.querySelector("#settings-area");
    area.innerHTML = `
      <h3>ตั้งค่าสภาพอากาศ</h3>
      <div class="settings-list">
        <label class="checkbox-row">เปิดสภาพอากาศ<input type="checkbox" data-setting="weatherEnabled" ${this.settings.weatherEnabled ? "checked" : ""}></label>
        <label>คุณภาพเอฟเฟกต์<select data-setting="weatherQuality"><option value="high">สูง</option><option value="medium">ปานกลาง</option><option value="low">ต่ำ</option><option value="off">ปิดอนุภาค</option></select></label>
        <label class="checkbox-row">หมอก<input type="checkbox" data-setting="fogEnabled" ${this.settings.fogEnabled ? "checked" : ""}></label>
        <label class="checkbox-row">ลมและพืชไหว<input type="checkbox" data-setting="windEnabled" ${this.settings.windEnabled ? "checked" : ""}></label>
        ${this.worldData.gameMode === "creative" ? `<label>ควบคุมอากาศ (โหมดสร้างสรรค์)<select data-weather-control><option value="">เลือกอากาศ</option>${Object.entries(WEATHER).map(([id, weather]) => `<option value="${id}">${weather.label}</option>`).join("")}</select></label>` : ""}
        <h3>ตั้งค่าการควบคุมมือถือ</h3>
        <div class="settings-list">
          <label class="checkbox-row">เปิดปุ่มควบคุมบนหน้าจอ<input type="checkbox" id="touch-enabled" ${this.touchControls.settings.enabled ? "checked" : ""}></label>
          <label>ความไวกล้อง<input type="range" id="touch-camera" min="0.0008" max="0.005" step="0.0002" value="${this.touchControls.settings.cameraSensitivity}"></label>
          <label>ความไวจอยสติ๊ก<input type="range" id="touch-movement" min="0.5" max="1.5" step="0.1" value="${this.touchControls.settings.joystickSensitivity}"></label>
          <label>ขนาดปุ่ม<input type="range" id="touch-size" min="48" max="88" step="4" value="${this.touchControls.settings.buttonSize}"></label>
          <label>ความโปร่งใสปุ่ม<input type="range" id="touch-opacity" min="0.35" max="1" step="0.05" value="${this.touchControls.settings.buttonOpacity}"></label>
          <label>คุณภาพกราฟิก<select id="graphics-quality"><option value="low">ต่ำ</option><option value="medium">ปานกลาง</option><option value="high">สูง</option><option value="ultra">สุดยอด</option></select></label>
          <label>ระยะการมองเห็น<select id="render-distance"><option value="1">ใกล้</option><option value="2">ปานกลาง</option><option value="3">ไกล</option><option value="4">สูงสุด</option></select></label>
          <label>ความละเอียดพื้นผิว<select id="texture-size"><option value="32">ต่ำ 32</option><option value="64">ปานกลาง 64</option><option value="128">สูง 128</option><option value="256">สุดยอด 256</option></select></label>
          <label class="checkbox-row">เงา<input type="checkbox" id="shadows-enabled" ${this.settings.shadowsEnabled ? "checked" : ""}></label>
          <label class="checkbox-row">Ambient Occlusion<input type="checkbox" id="ao-enabled" ${this.settings.ambientOcclusion ? "checked" : ""}></label>
          <label>คุณภาพน้ำ<select id="water-quality"><option value="low">ต่ำ</option><option value="medium">ปานกลาง</option><option value="high">สูง</option><option value="ultra">สุดยอด</option></select></label>
          <label>คุณภาพเมฆ<select id="cloud-quality"><option value="0">ปิด</option><option value="0.5">ต่ำ</option><option value="1">สูง</option></select></label>
          <label>ความหนาแน่นอนุภาค<input type="range" id="particle-density" min="0.2" max="1.5" step="0.1" value="${this.settings.particleDensity}"></label>
          <label>ความหนาแน่นต้นไม้<input type="range" id="tree-density" min="0.2" max="2" step="0.1" value="${this.settings.treeDensity}"></label>
          <button type="button" id="touch-reset" class="secondary">คืนค่าการควบคุมเริ่มต้น</button>
        </div>
      </div>`;
    area.querySelector('[data-setting="weatherQuality"]').value = this.settings.weatherQuality;
    area.querySelectorAll("[data-setting]").forEach((control) => {
      control.addEventListener("change", () => {
        this.settings[control.dataset.setting] = control.type === "checkbox" ? control.checked : control.value;
        this.markDirty();
        this.scheduleSave();
      });
    });
    area.querySelector("[data-weather-control]")?.addEventListener("change", (event) => {
      if (!event.target.value) return;
      try {
        this.weather.change(event.target.value);
        this.markDirty();
        this.scheduleSave();
      } catch (error) {
        showError(error);
      }
    });
    area.querySelector("#graphics-quality").value = this.settings.graphicsQuality ?? "medium";
    area.querySelector("#render-distance").value = String(this.settings.renderDistance ?? this.getRenderRadius());
    area.querySelector("#texture-size").value = String(this.settings.textureSize ?? this.graphics.getTextureSize());
    area.querySelector("#water-quality").value = this.settings.waterQuality;
    area.querySelector("#cloud-quality").value = String(this.settings.cloudQuality);
    area.querySelectorAll("#touch-enabled,#touch-camera,#touch-movement,#touch-size,#touch-opacity,#graphics-quality,#render-distance,#texture-size,#shadows-enabled,#ao-enabled,#water-quality,#cloud-quality,#particle-density,#tree-density").forEach((control) => {
      control.addEventListener("change", () => {
        if (control.id === "touch-enabled") this.touchControls.settings.enabled = control.checked;
        if (control.id === "touch-camera") this.touchControls.settings.cameraSensitivity = Number(control.value);
        if (control.id === "touch-movement") this.touchControls.settings.joystickSensitivity = Number(control.value);
        if (control.id === "touch-size") this.touchControls.settings.buttonSize = Number(control.value);
        if (control.id === "touch-opacity") this.touchControls.settings.buttonOpacity = Number(control.value);
        if (control.id === "graphics-quality") this.settings.graphicsQuality = control.value;
        if (control.id === "render-distance") this.settings.renderDistance = Number(control.value);
        if (control.id === "texture-size") this.settings.textureSize = Number(control.value);
        if (control.id === "shadows-enabled") this.settings.shadowsEnabled = control.checked;
        if (control.id === "ao-enabled") this.settings.ambientOcclusion = control.checked;
        if (control.id === "water-quality") this.settings.waterQuality = control.value;
        if (control.id === "cloud-quality") this.settings.cloudQuality = Number(control.value);
        if (control.id === "particle-density") this.settings.particleDensity = Number(control.value);
        if (control.id === "tree-density") this.settings.treeDensity = Number(control.value);
        this.graphics.update({
          quality: this.settings.graphicsQuality,
          renderDistance: this.settings.renderDistance,
          textureSize: this.settings.textureSize,
          shadows: this.settings.shadowsEnabled,
        });
        this.world.setTextureQuality(this.graphics.getTextureSize(), this.renderer.capabilities.getMaxAnisotropy());
        this.world.setAmbientOcclusion(this.settings.ambientOcclusion);
        this.world.setWaterQuality(this.settings.waterQuality);
        this.world.setTreeDensity(this.settings.treeDensity);
        this.activeParticleCount = Math.min(
          this.particleCount,
          Math.round(this.graphics.getParticleCount() * this.settings.particleDensity),
        );
        this.renderer.setSize(innerWidth, innerHeight);
        this.touchControls.saveSettings(this.touchControls.settings);
        this.touchControls.mount(worldElement);
        this.markDirty();
        this.scheduleSave();
      });
    });
    area.querySelector("#touch-reset").addEventListener("click", () => {
      const reset = { enabled: true, joystickSensitivity: 1, cameraSensitivity: 0.0022, buttonSize: 64, buttonOpacity: 0.72 };
      this.touchControls.saveSettings(reset);
      this.touchControls.mount(worldElement);
      this.renderSettings();
      showToast("คืนค่าการควบคุมเริ่มต้นแล้ว");
    });
  }

  resize() {
    if (!this.renderer) return;
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
  }

  dispose() {
    this.touchControls?.dispose();
    this.autosave?.stop();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    cancelAnimationFrame(this.frame);
    this.renderer?.domElement.removeEventListener("mousedown", this.onMouseDown);
    this.renderer?.domElement.removeEventListener("contextmenu", this.onContextMenu);
    document.removeEventListener("pointerlockchange", this.onPointerLock);
    document.removeEventListener("mousemove", this.onMouseMove);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("keyup", this.onKeyUp);
    this.world?.dispose();
    this.sky?.dispose();
    this.particleGeometry?.dispose();
    this.particleMaterial?.dispose();
    this.snowOverlay?.geometry.dispose();
    this.snowOverlay?.material.dispose();
    this.moonLight?.dispose();
    this.sun?.shadow.map?.dispose();
    this.renderer?.dispose();
    this.worldData = null;
  }
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove("show"), 2700);
}

function showError(error) {
  showToast(error instanceof Error ? error.message : String(error));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
