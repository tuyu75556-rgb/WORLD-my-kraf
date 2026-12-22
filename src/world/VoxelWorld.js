import * as THREE from "three";
import { chunkIdFor } from "../systems/SaveSystem.js";

const SIZE = 32;
const BLOCK_COLORS = {
  grass: "#638f4b",
  dirt: "#806044",
  stone: "#777d82",
  sand: "#c7b478",
  snow: "#d8e5e9",
  oak_log: "#75502d",
  oak_planks: "#a77b48",
  leaves: "#47784b",
};

export class VoxelWorld {
  constructor(scene, seed) {
    this.scene = scene;
    this.seed = Number(seed) || 1;
    this.blocks = new Map();
    this.modifications = new Map();
    this.dirtyChunks = new Map();
    this.blockMeshes = [];
    this.blockGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.blockMaterials = new Map();
    this.generate();
  }

  generate() {
    this.blocks.clear();
    this.modifications.clear();
    const random = seededRandom(this.seed);
    for (let x = -SIZE / 2; x < SIZE / 2; x += 1) {
      for (let z = -SIZE / 2; z < SIZE / 2; z += 1) {
        const biome = biomeAt(this.seed, x, z);
        const height = terrainHeight(this.seed, x, z);
        const type = biome === "desert" ? "sand" : biome === "snow" ? "snow" : "grass";
        this.blocks.set(key(x, height, z), { x, y: height, z, type });
        if (type === "grass" && random() < 0.055 && Math.abs(x) > 2 && Math.abs(z) > 2) {
          this.#generateTree(x, height + 1, z, random);
        }
      }
    }
    this.render();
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

  markChunksSaved(savedChunks) {
    for (const saved of savedChunks) {
      const current = this.dirtyChunks.get(saved.id);
      if (current && JSON.stringify([...current.values()]) === JSON.stringify(saved.blocks)) {
        this.dirtyChunks.delete(saved.id);
      }
    }
  }

  terrainAt(x, z) {
    return terrainHeight(this.seed, Math.round(x), Math.round(z));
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
      if (!groups.has(block.type)) groups.set(block.type, []);
      groups.get(block.type).push(block);
    }
    const dummy = new THREE.Object3D();
    for (const [type, blocks] of groups) {
      let material = this.blockMaterials.get(type);
      if (!material) {
        material = new THREE.MeshStandardMaterial({ color: BLOCK_COLORS[type] ?? "#ffffff", roughness: 0.92 });
        this.blockMaterials.set(type, material);
      }
      const mesh = new THREE.InstancedMesh(this.blockGeometry, material, blocks.length);
      mesh.userData.blocks = blocks;
      mesh.userData.blockType = type;
      mesh.castShadow = type !== "leaves";
      mesh.receiveShadow = true;
      blocks.forEach((block, index) => {
        dummy.position.set(block.x, block.y, block.z);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      this.blockMeshes.push(mesh);
    }
  }

  dispose() {
    for (const mesh of this.blockMeshes) this.scene.remove(mesh);
    this.blockGeometry.dispose();
    for (const material of this.blockMaterials.values()) material.dispose();
    this.blockMaterials.clear();
  }
}

export function biomeAt(seed, x, z) {
  const region = hash(seed, Math.floor(x / 12), Math.floor(z / 12));
  if (region < 0.12) return "desert";
  if (region < 0.25) return "snow";
  if (region < 0.38) return "mountain";
  if (region < 0.52) return "forest";
  if (region < 0.64) return "jungle";
  if (region < 0.76) return "swamp";
  return "plains";
}

function terrainHeight(seed, x, z) {
  const ridge = Math.sin((x + seed % 17) * 0.29) + Math.cos((z - seed % 13) * 0.24);
  const noise = (hash(seed, x, z) - 0.5) * 0.5;
  return Math.round(Math.max(-1, Math.min(3, ridge * 0.65 + noise)));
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
