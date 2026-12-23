import * as THREE from "three";
import { chunkIdFor } from "../systems/SaveSystem.js";
import { createBlockTextureAtlas } from "../graphics/BlockTextureAtlas.js";

const CHUNK_SIZE = 16;
const INITIAL_RENDER_RADIUS = 2;
const ADJACENT_OFFSETS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const BLOCK_COLORS = {
  grass: "#638f4b",
  dirt: "#806044",
  stone: "#777d82",
  sand: "#c7b478",
  water: "#4e91ad",
  snow: "#d8e5e9",
  oak_log: "#75502d",
  oak_planks: "#a77b48",
  leaves: "#47784b",
  cactus: "#2f7a45",
};

export class VoxelWorld {
  constructor(scene, seed, { textureSize = 128, anisotropy = 1, initialRenderRadius = INITIAL_RENDER_RADIUS } = {}) {
    this.scene = scene;
    this.seed = Number(seed) || 1;
    this.blocks = new Map();
    this.modifications = new Map();
    this.dirtyChunks = new Map();
    this.blockMeshes = [];
    this.loadedChunks = new Map();
    this.pendingChunks = new Set();
    this.blockGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.blockMaterials = new Map();
    this.blockGeometries = new Map();
    this.textureSize = textureSize;
    this.anisotropy = anisotropy;
    this.ambientOcclusion = true;
    this.waterQuality = "high";
    this.treeDensity = 1;
    this.initialRenderRadius = Math.max(1, Math.min(4, initialRenderRadius));
    this.#createTextures();
    this.generate();
  }

  #createTextures() {
    this.textureAtlas = typeof document !== "undefined"
      ? createBlockTextureAtlas(this.textureSize, this.anisotropy)
      : null;
    this.atlasMaterial = this.textureAtlas
      ? new THREE.MeshStandardMaterial({ map: this.textureAtlas.texture, roughness: 0.87, metalness: 0.015 })
      : null;
  }

  #disposeTextures() {
    for (const geometry of this.blockGeometries.values()) {
      if (geometry !== this.blockGeometry) geometry.dispose();
    }
    this.blockGeometries.clear();
    const materials = new Set(this.blockMaterials.values());
    for (const material of materials) material.dispose();
    this.blockMaterials.clear();
    this.textureAtlas?.texture.dispose();
    this.textureAtlas?.waterTexture.dispose();
    this.textureAtlas = null;
    this.atlasMaterial = null;
  }

  setTextureQuality(textureSize, anisotropy = this.anisotropy) {
    const size = Math.max(16, Math.min(256, Math.round(textureSize)));
    if (size === this.textureSize && anisotropy === this.anisotropy) return;
    this.textureSize = size;
    this.anisotropy = Math.max(1, anisotropy);
    this.#disposeTextures();
    this.#createTextures();
    this.render();
  }

  setAmbientOcclusion(enabled) {
    if (this.ambientOcclusion === Boolean(enabled)) return;
    this.ambientOcclusion = Boolean(enabled);
    this.render();
  }

  setWaterQuality(quality) {
    this.waterQuality = quality;
    const material = this.blockMaterials.get("water");
    if (!material) return;
    material.opacity = quality === "low" ? 0.54 : quality === "ultra" ? 0.84 : 0.74;
    material.roughness = quality === "low" ? 0.5 : quality === "ultra" ? 0.14 : 0.22;
  }

  setTreeDensity(density) {
    this.treeDensity = Math.max(0.2, Math.min(2, Number(density) || 1));
  }

  generate() {
    this.blocks.clear();
    this.modifications.clear();
    this.loadedChunks.clear();
    for (let cx = -this.initialRenderRadius; cx <= this.initialRenderRadius; cx += 1) {
      for (let cz = -this.initialRenderRadius; cz <= this.initialRenderRadius; cz += 1) this.generateChunk(cx, cz);
    }
    this.render();
  }

  generateChunk(cx, cz) {
    const id = `${cx},${cz}`;
    if (this.loadedChunks.has(id) || this.pendingChunks.has(id)) return false;
    this.pendingChunks.add(id);
    const random = seededRandom(this.seed ^ ((cx + 5000) * 73856093) ^ ((cz + 5000) * 19349663));
    for (let localX = 0; localX < CHUNK_SIZE; localX += 1) {
      for (let localZ = 0; localZ < CHUNK_SIZE; localZ += 1) {
        const x = cx * CHUNK_SIZE + localX;
        const z = cz * CHUNK_SIZE + localZ;
        const biome = biomeAt(this.seed, x, z);
        const height = terrainHeight(this.seed, x, z, biome);
        if (height < -1) {
          for (let y = -4; y <= -1; y += 1) this.blocks.set(key(x, y, z), { x, y, z, type: y < -2 ? "stone" : "sand" });
          for (let y = 0; y <= -height - 1; y += 1) this.blocks.set(key(x, y, z), { x, y, z, type: "water" });
          continue;
        }
        const surface = biome === "desert" ? "sand" : biome === "snow" || biome === "mountain" ? "snow" : "grass";
        for (let y = -5; y <= height; y += 1) {
          let type = y === height ? surface : y > height - 3 ? (surface === "snow" ? "dirt" : "dirt") : "stone";
          if (biome === "mountain" && y === height && height > 4) type = "stone";
          this.blocks.set(key(x, y, z), { x, y, z, type });
        }
        if (random() < 0.006 * this.treeDensity && (biome === "jungle" || biome === "forest" || biome === "plains")) {
          this.#generateTree(x, height + 1, z, random);
        }
        if (random() < 0.018 && (biome === "desert")) this.#generateCactus(x, height + 1, z, random);
        if (random() < 0.012 && biome === "jungle") this.#generateVines(x, height + 1, z, random);
      }
    }
    this.generateStructure(cx, cz, random);
    for (const [blockId, type] of this.modifications) {
      const [x, y, z] = blockId.split(",").map(Number);
      if (Math.floor(x / CHUNK_SIZE) === cx && Math.floor(z / CHUNK_SIZE) === cz) {
        if (type === "air") this.blocks.delete(blockId);
        else this.blocks.set(blockId, { x, y, z, type });
      }
    }
    this.loadedChunks.set(id, { cx, cz, generatedAt: Date.now() });
    this.pendingChunks.delete(id);
    return true;
  }

  generateStructure(cx, cz, random) {
    if (random() > 0.018) return;
    const x = cx * CHUNK_SIZE + 6 + Math.floor(random() * 5);
    const z = cz * CHUNK_SIZE + 6 + Math.floor(random() * 5);
    const height = terrainHeight(this.seed, x, z, biomeAt(this.seed, x, z));
    if (biomeAt(this.seed, x, z) === "mountain" || height < 0) return;
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -2; dz <= 2; dz += 1) {
        this.blocks.set(key(x + dx, height + 1, z + dz), { x: x + dx, y: height + 1, z: z + dz, type: "oak_planks" });
      }
    }
  }

  #generateCactus(x, y, z, random) {
    const height = 2 + Math.floor(random() * 3);
    for (let offset = 0; offset < height; offset += 1) {
      this.blocks.set(key(x, y + offset, z), { x, y: y + offset, z, type: "cactus" });
    }
  }

  #generateVines(x, y, z, random) {
    for (let offset = 0; offset < 3; offset += 1) {
      this.blocks.set(key(x, y + offset, z), { x, y: y + offset, z, type: "leaves" });
    }
  }

  streamAround(worldX, worldZ, radius = INITIAL_RENDER_RADIUS) {
    const cx = Math.floor(worldX / CHUNK_SIZE);
    const cz = Math.floor(worldZ / CHUNK_SIZE);
    let generated = 0;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (this.generateChunk(cx + dx, cz + dz)) generated += 1;
      }
    }
    for (const [id, chunk] of this.loadedChunks) {
      if (Math.max(Math.abs(chunk.cx - cx), Math.abs(chunk.cz - cz)) > radius + 1) this.unloadChunk(chunk.cx, chunk.cz);
    }
    if (generated > 0) this.render();
  }

  unloadChunk(cx, cz) {
    const id = `${cx},${cz}`;
    for (let x = cx * CHUNK_SIZE; x < (cx + 1) * CHUNK_SIZE; x += 1) {
      for (let z = cz * CHUNK_SIZE; z < (cz + 1) * CHUNK_SIZE; z += 1) {
        for (let y = -5; y < 20; y += 1) {
          const blockId = key(x, y, z);
          if (!this.modifications.has(blockId)) this.blocks.delete(blockId);
        }
      }
    }
    this.loadedChunks.delete(id);
  }

  #generateTree(x, y, z, random) {
    const height = 3 + Math.floor(random() * 3);
    for (let offset = 0; offset < height; offset += 1) {
      this.blocks.set(key(x, y + offset, z), { x, y: y + offset, z, type: "oak_log" });
    }
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -2; dz <= 2; dz += 1) {
        for (let dy = height - 2; dy <= height; dy += 1) {
          if (Math.abs(dx) + Math.abs(dz) + Math.max(0, dy - height) <= 3 && random() > 0.12) {
            const lx = x + dx;
            const ly = y + dy;
            const lz = z + dz;
            this.blocks.set(key(lx, ly, lz), { x: lx, y: ly, z: lz, type: "leaves" });
          }
        }
      }
    }
  }

  restoreChunks(chunks) {
    for (const chunk of chunks) {
      for (const block of chunk.blocks) {
        const id = key(block.x, block.y, block.z);
        this.modifications.set(id, block.type);
        if (block.type === "air") this.blocks.delete(id);
        else this.blocks.set(id, { ...block });
      }
    }
    this.dirtyChunks.clear();
    this.render();
  }

  changeBlock(x, y, z, type) {
    const bx = Math.round(x);
    const by = Math.round(y);
    const bz = Math.round(z);
    const id = key(bx, by, bz);
    if (type !== "air" && !BLOCK_COLORS[type]) return false;
    const block = { x: bx, y: by, z: bz, type };
    this.modifications.set(id, type);
    if (type === "air") this.blocks.delete(id);
    else this.blocks.set(id, block);
    const chunkId = chunkIdFor(bx, bz);
    if (!this.dirtyChunks.has(chunkId)) this.dirtyChunks.set(chunkId, new Map());
    this.dirtyChunks.get(chunkId).set(id, block);
    this.render();
    return true;
  }

  getDirtyChunks() {
    return [...this.dirtyChunks].map(([id, blocks]) => ({
      id,
      blocks: [...blocks.values()],
    }));
  }

  update(deltaSeconds) {
    if (this.textureAtlas) {
      this.textureAtlas.waterTexture.offset.x = (this.textureAtlas.waterTexture.offset.x + deltaSeconds * 0.018) % 1;
    }
  }

  markChunksSaved(savedChunks) {
    for (const saved of savedChunks) {
      const current = this.dirtyChunks.get(saved.id);
      if (current && JSON.stringify([...current.values()]) === JSON.stringify(saved.blocks)) {
        this.dirtyChunks.delete(saved.id);
      }
    }
  }

  terrainAt(x, z) {
    const bx = Math.round(x);
    const bz = Math.round(z);
    return terrainHeight(this.seed, bx, bz, biomeAt(this.seed, bx, bz));
  }

  biomeAt(x, z) {
    return biomeAt(this.seed, Math.round(x), Math.round(z));
  }

  render() {
    for (const mesh of this.blockMeshes) {
      this.scene.remove(mesh);
      mesh.dispose?.();
    }
    this.blockMeshes = [];
    const groups = new Map();
    for (const block of this.blocks.values()) {
      if (!this.#isVisible(block)) continue;
      if (!groups.has(block.type)) groups.set(block.type, []);
      groups.get(block.type).push(block);
    }
    const dummy = new THREE.Object3D();
    const instanceColor = new THREE.Color();
    for (const [type, blocks] of groups) {
      let material = this.blockMaterials.get(type);
      if (!material) {
        if (this.atlasMaterial) {
          material = type === "water"
            ? new THREE.MeshStandardMaterial({
              map: this.textureAtlas.waterTexture,
              color: "#b6e8f4",
              transparent: true,
              opacity: 0.74,
              depthWrite: false,
              roughness: 0.22,
              metalness: 0.08,
            })
            : this.atlasMaterial;
        } else {
          material = new THREE.MeshStandardMaterial({
            color: BLOCK_COLORS[type] ?? "#ffffff",
            roughness: type === "water" ? 0.22 : 0.92,
            transparent: type === "water",
            opacity: type === "water" ? 0.74 : 1,
          });
        }
        this.blockMaterials.set(type, material);
      }
      let geometry = this.blockGeometries.get(type);
      if (!geometry) {
        geometry = this.textureAtlas
          ? this.textureAtlas.createGeometry(type, this.blockGeometry)
          : this.blockGeometry;
        this.blockGeometries.set(type, geometry);
      }
      const mesh = new THREE.InstancedMesh(geometry, material, blocks.length);
      mesh.userData.blocks = blocks;
      mesh.userData.blockType = type;
      mesh.castShadow = type !== "leaves";
      mesh.receiveShadow = true;
      blocks.forEach((block, index) => {
        dummy.position.set(block.x, block.y, block.z);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        const adjacent = this.ambientOcclusion
          ? ADJACENT_OFFSETS.reduce((count, [dx, dy, dz]) => count + Number(this.blocks.has(key(block.x + dx, block.y + dy, block.z + dz))), 0)
          : 0;
        const occlusion = Math.max(0.76, 1 - adjacent * 0.028);
        const variation = (0.91 + hash(this.seed, block.x, block.z) * 0.16) * occlusion;
        mesh.setColorAt(index, instanceColor.setScalar(variation));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      this.blockMeshes.push(mesh);
    }
  }

  #isVisible(block) {
    for (const [dx, dy, dz] of ADJACENT_OFFSETS) {
      const neighbor = this.blocks.get(key(block.x + dx, block.y + dy, block.z + dz));
      if (block.type === "water") {
        if (!neighbor || neighbor.type !== "water") return true;
      } else if (block.type === "leaves") {
        if (!neighbor || neighbor.type !== "leaves") return true;
      } else if (!neighbor || neighbor.type === "water" || neighbor.type === "leaves") {
        return true;
      }
    }
    return false;
  }

  dispose() {
    for (const mesh of this.blockMeshes) this.scene.remove(mesh);
    this.blockGeometry.dispose();
    this.#disposeTextures();
    this.blockGeometry.dispose();
  }
}

export function biomeAt(seed, x, z) {
  const oceanNoise = hash(seed, Math.floor(x / 26), Math.floor(z / 26));
  if (oceanNoise < 0.09) return "ocean";
  const regional = hash(seed, Math.floor(x / 18), Math.floor(z / 18));
  const blend = hash(seed, Math.floor(x / 7), Math.floor(z / 7));
  const region = (regional * 0.72 + blend * 0.28);
  if (terrainHeight(seed, x, z, "unknown") > 5) return "mountain";
  if (region < 0.12) return "desert";
  if (region < 0.25) return "snow";
  if (region < 0.38) return "mountain";
  if (region < 0.52) return "forest";
  if (region < 0.64) return "jungle";
  if (region < 0.76) return "swamp";
  return "plains";
}

function terrainHeight(seed, x, z, biome = "plains") {
  const continental = Math.sin((x + seed % 19) * 0.075) * 2.2
    + Math.cos((z - seed % 23) * 0.09) * 1.8;
  const ridge = Math.sin((x + z + seed % 31) * 0.038) * 1.2
    + (hash(seed, x, z) - 0.5) * 1.5;
  let height = continental + ridge;
  if (biome === "mountain") height += 4.5 + Math.abs(Math.sin(x * 0.09 + z * 0.06)) * 3;
  if (biome === "desert") height *= 0.72;
  if (biome === "swamp" || biome === "ocean") height -= 2.2;
  if (biome === "snow") height += 0.8;
  return Math.round(Math.max(-4, Math.min(10, height)));
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function hash(seed, x, z) {
  const value = Math.sin(seed * 0.00017 + x * 127.1 + z * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function key(x, y, z) {
  return `${x},${y},${z}`;
}
