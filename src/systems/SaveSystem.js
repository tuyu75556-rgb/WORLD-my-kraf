export const SAVE_VERSION = 1;
const DATABASE_NAME = "blockverse-worlds";
const CHUNK_SIZE = 16;

export function validateWorldSnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("World save must be an object");
  }
  if (typeof value.id !== "string" || !value.id || typeof value.name !== "string" || !value.name.trim()) {
    throw new TypeError("World save requires an id and name");
  }
  if (!Number.isFinite(value.seed) || !Number.isFinite(value.worldTime)) {
    throw new TypeError("World save has invalid seed or world time");
  }
  if (!value.player || !Array.isArray(value.player.position) || value.player.position.length !== 3) {
    throw new TypeError("World save has invalid player data");
  }
  if (!value.weather || typeof value.weather.id !== "string") {
    throw new TypeError("World save has invalid weather data");
  }
  return {
    ...value,
    version: SAVE_VERSION,
    revision: Number.isInteger(value.revision) && value.revision >= 0 ? value.revision : 0,
    name: value.name.trim().slice(0, 48),
    lastPlayed: Number.isFinite(value.lastPlayed) ? value.lastPlayed : Date.now(),
  };
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

export class SaveSystem {
  constructor(indexedDBProvider = globalThis.indexedDB) {
    if (!indexedDBProvider) throw new Error("IndexedDB is unavailable in this browser");
    this.indexedDB = indexedDBProvider;
    this.database = null;
  }

  async open() {
    if (this.database) return this.database;
    const request = this.indexedDB.open(DATABASE_NAME, SAVE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("worlds")) database.createObjectStore("worlds", { keyPath: "id" });
      if (!database.objectStoreNames.contains("chunks")) {
        const chunks = database.createObjectStore("chunks", { keyPath: ["worldId", "id"] });
        chunks.createIndex("worldId", "worldId", { unique: false });
      }
      if (!database.objectStoreNames.contains("backups")) {
        const backups = database.createObjectStore("backups", { keyPath: "id" });
        backups.createIndex("worldId", "worldId", { unique: false });
      }
    };
    this.database = await requestResult(request);
    this.database.onversionchange = () => {
      this.database.close();
      this.database = null;
    };
    return this.database;
  }

  async listWorlds() {
    const database = await this.open();
    const values = await requestResult(database.transaction("worlds", "readonly").objectStore("worlds").getAll());
    return values.map((value) => this.#migrate(value)).sort((a, b) => b.lastPlayed - a.lastPlayed);
  }

  async createWorld({ name, seed = Math.floor(Math.random() * 2 ** 31), gameMode = "survival" }) {
    const now = Date.now();
    const snapshot = validateWorldSnapshot({
      id: crypto.randomUUID(),
      name,
      seed: Number(seed),
      gameMode,
      createdAt: now,
      lastPlayed: now,
      totalPlaytime: 0,
      worldTime: 8 * 60 * 60,
      day: 1,
      player: {
        id: crypto.randomUUID(),
        name: "ผู้เล่น",
        position: [0, 2, 0],
        rotation: [0, 0],
        health: 20,
        hunger: 20,
        inventory: { grass: 24, dirt: 16, stone: 12, oak_log: 8, oak_planks: 8 },
        hotbar: ["grass", "dirt", "stone", "oak_planks"],
        selectedItem: "grass",
        armor: {},
        offhand: null,
        activeEffects: [],
        experience: 0,
        statistics: {},
      },
      weather: { id: "clear", intensity: 0, durationRemaining: 180, transition: 1, from: "clear" },
      generatedChunks: [],
      villages: [],
      npcs: [],
      discoveredLocations: [],
      achievements: [],
      configuration: { difficulty: "normal" },
    });
    const database = await this.open();
    const transaction = database.transaction("worlds", "readwrite");
    const done = transactionDone(transaction);
    await requestResult(transaction.objectStore("worlds").add(snapshot));
    await done;
    return snapshot;
  }

  async loadWorld(id) {
    const database = await this.open();
    const transaction = database.transaction(["worlds", "chunks"], "readonly");
    const done = transactionDone(transaction);
    const [rawWorld, chunks] = await Promise.all([
      requestResult(transaction.objectStore("worlds").get(id)),
      requestResult(transaction.objectStore("chunks").index("worldId").getAll(id)),
    ]);
    await done;
    if (!rawWorld) throw new Error("World was not found");
    try {
      return {
        world: this.#migrate(rawWorld),
        chunks: chunks.map((chunk) => this.#validateChunk(chunk)),
      };
    } catch (error) {
      const recovered = await this.#recoverLatestBackup(id);
      if (recovered) return recovered;
      throw error;
    }
  }

  async saveWorld(snapshot, dirtyChunks = []) {
    const world = validateWorldSnapshot(snapshot);
    const chunks = dirtyChunks.map((chunk) => this.#validateChunk({ ...chunk, worldId: world.id }));
    const database = await this.open();
    const transaction = database.transaction(["worlds", "chunks", "backups"], "readwrite");
    const done = transactionDone(transaction);
    const worlds = transaction.objectStore("worlds");
    const previous = await requestResult(worlds.get(world.id));
    if (previous && world.revision !== (previous.revision ?? 0)) {
      transaction.abort();
      done.catch(() => {});
      throw new Error(`World save conflict: expected revision ${world.revision}, found ${previous.revision ?? 0}. Reload it before saving.`);
    }
    if (previous) {
      const currentChunks = await requestResult(transaction.objectStore("chunks").index("worldId").getAll(world.id));
      const backups = transaction.objectStore("backups");
      const backupRecords = await requestResult(backups.index("worldId").getAll(world.id));
      backups.put({
        id: `${world.id}:${Date.now()}:${crypto.randomUUID()}`,
        worldId: world.id,
        savedAt: Date.now(),
        snapshot: previous,
        chunks: currentChunks,
      });
      for (const backup of backupRecords.sort((a, b) => a.savedAt - b.savedAt).slice(0, Math.max(0, backupRecords.length - 2))) {
        backups.delete(backup.id);
      }
    }
    world.revision = (previous?.revision ?? 0) + 1;
    worlds.put(world);
    const chunkStore = transaction.objectStore("chunks");
    for (const chunk of chunks) chunkStore.put(chunk);
    await done;
    return world;
  }

  async renameWorld(id, name) {
    const { world } = await this.loadWorld(id);
    world.name = name;
    return this.saveWorld(world);
  }

  async duplicateWorld(id) {
    const { world, chunks } = await this.loadWorld(id);
    const now = Date.now();
    const copy = validateWorldSnapshot({
      ...world,
      id: crypto.randomUUID(),
      name: `${world.name} - สำเนา`,
      revision: 0,
      createdAt: now,
      lastPlayed: now,
      player: { ...world.player, id: crypto.randomUUID(), position: [...world.player.position] },
    });
    const database = await this.open();
    const transaction = database.transaction(["worlds", "chunks"], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore("worlds").add(copy);
    const store = transaction.objectStore("chunks");
    for (const chunk of chunks) store.put({ ...chunk, worldId: copy.id });
    await done;
    return copy;
  }

  async deleteWorld(id) {
    const database = await this.open();
    const transaction = database.transaction(["worlds", "chunks", "backups"], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore("worlds").delete(id);
    for (const storeName of ["chunks", "backups"]) {
      const store = transaction.objectStore(storeName);
      const index = store.index("worldId");
      await new Promise((resolve, reject) => {
        const cursor = index.openKeyCursor(IDBKeyRange.only(id));
        cursor.onerror = () => reject(cursor.error ?? new Error("Could not delete world data"));
        cursor.onsuccess = () => {
          if (!cursor.result) return resolve();
          store.delete(cursor.result.primaryKey);
          cursor.result.continue();
        };
      });
    }
    await done;
  }

  async listBackups(id) {
    const database = await this.open();
    return requestResult(database.transaction("backups", "readonly").objectStore("backups").index("worldId").getAll(id));
  }

  async #recoverLatestBackup(worldId) {
    const database = await this.open();
    const backups = await requestResult(
      database.transaction("backups", "readonly").objectStore("backups").index("worldId").getAll(worldId),
    );
    backups.sort((a, b) => b.savedAt - a.savedAt);
    const failures = [];
    for (const backup of backups) {
      try {
        const world = this.#migrate(backup.snapshot);
        const chunks = (backup.chunks ?? []).map((chunk) => this.#validateChunk(chunk));
        await this.#restoreBackup(world, chunks);
        return { world, chunks, recovered: true };
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, "World save is corrupted and no valid backup could be restored");
    return null;
  }

  async #restoreBackup(world, chunks) {
    const database = await this.open();
    const transaction = database.transaction(["worlds", "chunks"], "readwrite");
    const done = transactionDone(transaction);
    const chunkStore = transaction.objectStore("chunks");
    const index = chunkStore.index("worldId");
    await new Promise((resolve, reject) => {
      const cursor = index.openKeyCursor(IDBKeyRange.only(world.id));
      cursor.onerror = () => reject(cursor.error ?? new Error("Could not restore world chunks"));
      cursor.onsuccess = () => {
        if (!cursor.result) return resolve();
        chunkStore.delete(cursor.result.primaryKey);
        cursor.result.continue();
      };
    });
    transaction.objectStore("worlds").put(world);
    for (const chunk of chunks) chunkStore.put(chunk);
    await done;
  }

  #migrate(value) {
    if (!value || typeof value !== "object") throw new Error("World save is corrupted");
    const version = Number(value.version ?? 0);
    if (version > SAVE_VERSION) throw new Error("This world was saved by a newer game version");
    if (version < 1) {
      value.version = 1;
      value.weather ??= { id: "clear", intensity: 0, durationRemaining: 180, transition: 1, from: "clear" };
      value.player ??= { id: crypto.randomUUID(), name: "ผู้เล่น", position: [0, 2, 0], rotation: [0, 0], health: 20, hunger: 20, inventory: {}, hotbar: [], selectedItem: "grass", armor: {}, offhand: null, activeEffects: [], experience: 0, statistics: {} };
      value.totalPlaytime ??= 0;
      value.day ??= Math.floor(value.worldTime / 86400) + 1;
      value.revision ??= 0;
    }
    return validateWorldSnapshot(value);
  }

  #validateChunk(value) {
    if (!value || typeof value.worldId !== "string" || typeof value.id !== "string" || !Array.isArray(value.blocks)) {
      throw new TypeError("Chunk save is invalid");
    }
    if (Number(value.version) > SAVE_VERSION) throw new Error("Chunk was saved by a newer game version");
    const blocks = value.blocks.map((block) => {
      if (![block.x, block.y, block.z].every(Number.isInteger) || typeof block.type !== "string") {
        throw new TypeError("Chunk contains invalid block data");
      }
      return { x: block.x, y: block.y, z: block.z, type: block.type };
    });
    return { worldId: value.worldId, id: value.id, version: SAVE_VERSION, blocks };
  }
}

export function chunkIdFor(x, z) {
  return `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
}
