import * as THREE from "three";

const BLOCK_TILES = {
  grass: { top: "grassTop", side: "grassSide", bottom: "dirt" },
  dirt: { top: "dirt", side: "dirt", bottom: "dirt" },
  stone: { top: "stone", side: "stone", bottom: "stone" },
  sand: { top: "sand", side: "sand", bottom: "sand" },
  snow: { top: "snow", side: "snow", bottom: "snow" },
  oak_log: { top: "logEnd", side: "oakBark", bottom: "logEnd" },
  oak_planks: { top: "oakPlank", side: "oakPlank", bottom: "oakPlank" },
  leaves: { top: "leaves", side: "leaves", bottom: "leaves" },
  cactus: { top: "cactus", side: "cactus", bottom: "cactus" },
  water: { top: "water", side: "water", bottom: "water" },
};

const PALETTES = {
  grassTop: ["#568f43", "#6eaa50", "#83b85d", "#4b7b3c"],
  grassSide: ["#568f43", "#806046", "#936c4b", "#725238"],
  dirt: ["#806044", "#96724e", "#6d503a", "#aa8155"],
  stone: ["#747c83", "#858d91", "#646d75", "#a0a5a3"],
  sand: ["#c9b574", "#d9c484", "#bda668", "#e5d293"],
  snow: ["#d8e5e9", "#eff5f4", "#bfd2d8", "#e5edf0"],
  oakBark: ["#75502d", "#94633a", "#603f28", "#a27648"],
  logEnd: ["#b38a55", "#c59b61", "#8e683f", "#d1ab70"],
  oakPlank: ["#a77b48", "#bd9257", "#956a3f", "#c6a06a"],
  leaves: ["#47784b", "#568d50", "#6ba45d", "#376742"],
  cactus: ["#2f7a45", "#4c9651", "#23693e", "#70a957"],
  water: ["#357b9a", "#4799b0", "#25627f", "#71b7c6"],
};

const COLUMNS = 4;
const ROWS = Math.ceil(Object.keys(PALETTES).length / COLUMNS);
const PADDING = 3;

export function blockTextureNames() {
  return Object.keys(PALETTES);
}

export function createBlockTextureAtlas(textureSize = 128, anisotropy = 1) {
  if (typeof document === "undefined") throw new Error("Block textures require a browser canvas");
  const tileSize = Math.max(16, Math.min(256, Math.round(textureSize)));
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS * tileSize;
  canvas.height = ROWS * tileSize;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Could not create block texture canvas");
  context.imageSmoothingEnabled = false;
  const tileNames = Object.keys(PALETTES);
  const tileIndex = new Map(tileNames.map((name, index) => [name, index]));

  tileNames.forEach((name, index) => {
    const tile = drawTextureTile(name, tileSize);
    const x = (index % COLUMNS) * tileSize;
    const y = Math.floor(index / COLUMNS) * tileSize;
    context.drawImage(tile, x, y);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.max(1, anisotropy);
  const waterTexture = new THREE.CanvasTexture(drawTextureTile("water", tileSize));
  waterTexture.colorSpace = THREE.SRGBColorSpace;
  waterTexture.wrapS = THREE.RepeatWrapping;
  waterTexture.wrapT = THREE.RepeatWrapping;
  waterTexture.magFilter = THREE.LinearFilter;
  waterTexture.minFilter = THREE.LinearMipmapLinearFilter;
  waterTexture.generateMipmaps = true;
  waterTexture.anisotropy = Math.max(1, anisotropy);

  return {
    texture,
    waterTexture,
    createGeometry(type, sourceGeometry) {
      const faces = BLOCK_TILES[type] ?? BLOCK_TILES.stone;
      const geometry = sourceGeometry.toNonIndexed();
      if (type === "water") return geometry;
      const uv = geometry.attributes.uv;
      const groups = geometry.groups;
      for (let face = 0; face < groups.length; face += 1) {
        const tileName = face === 2 ? faces.top : face === 3 ? faces.bottom : faces.side;
        const index = tileIndex.get(tileName) ?? 0;
        const col = index % COLUMNS;
        const row = Math.floor(index / COLUMNS);
        const group = groups[face];
        for (let vertex = group.start; vertex < group.start + group.count; vertex += 1) {
          const u = uv.getX(vertex);
          const v = uv.getY(vertex);
          const inset = PADDING / tileSize;
          uv.setXY(
            vertex,
            (col + inset + u * (1 - inset * 2)) / COLUMNS,
            1 - (row + inset + v * (1 - inset * 2)) / ROWS,
          );
        }
      }
      uv.needsUpdate = true;
      return geometry;
    },
  };
}

function drawTextureTile(name, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { alpha: false });
  const palette = PALETTES[name];
  const seed = hashString(name);
  context.fillStyle = palette[seed % palette.length];
  context.fillRect(0, 0, size, size);

  const cell = Math.max(2, Math.floor(size / 32));
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const n = hash2(x / cell, y / cell, seed);
      const shade = palette[Math.floor(n * palette.length)];
      context.globalAlpha = name === "water" ? 0.68 : 0.2 + n * 0.42;
      context.fillStyle = shade;
      context.fillRect(x, y, cell, cell);
    }
  }

  context.globalAlpha = 1;
  if (name === "grassTop" || name === "leaves") {
    for (let i = 0; i < size * 2; i += 1) {
      const x = hash2(i, seed, 13) * size;
      const y = hash2(i, seed, 29) * size;
      context.fillStyle = palette[i % palette.length];
      context.globalAlpha = 0.3 + hash2(i, 7, seed) * 0.55;
      context.fillRect(Math.floor(x / cell) * cell, Math.floor(y / cell) * cell, cell, cell);
    }
  } else if (name === "grassSide") {
    context.globalAlpha = 1;
    context.fillStyle = "#578c43";
    context.fillRect(0, 0, size, Math.max(cell * 2, size * 0.18));
    for (let x = 0; x < size; x += cell * 2) {
      const depth = Math.floor(hash2(x, seed, 11) * size * 0.12);
      context.fillRect(x, size * 0.12, cell, depth);
    }
  } else if (name === "oakBark") {
    context.globalAlpha = 0.65;
    for (let x = cell; x < size; x += cell * 4) {
      context.fillStyle = palette[(x / cell) % palette.length | 0];
      context.fillRect(x, 0, cell, size);
    }
  } else if (name === "logEnd") {
    context.globalAlpha = 0.85;
    context.strokeStyle = "#75502d";
    context.lineWidth = Math.max(1, cell);
    for (let ring = size * 0.12; ring < size * 0.55; ring += size * 0.13) {
      context.beginPath();
      context.ellipse(size / 2, size / 2, ring, ring * (0.88 + ring / size * 0.2), 0, 0, Math.PI * 2);
      context.stroke();
    }
  } else if (name === "stone") {
    context.strokeStyle = "rgba(40,48,54,.5)";
    context.lineWidth = Math.max(1, cell);
    context.beginPath();
    context.moveTo(size * 0.18, size * 0.2);
    context.lineTo(size * 0.4, size * 0.38);
    context.lineTo(size * 0.33, size * 0.52);
    context.moveTo(size * 0.75, size * 0.58);
    context.lineTo(size * 0.59, size * 0.72);
    context.stroke();
  } else if (name === "water") {
    context.strokeStyle = "rgba(205,245,250,.62)";
    context.lineWidth = Math.max(1, cell);
    for (let row = cell * 3; row < size; row += cell * 7) {
      context.beginPath();
      context.moveTo(cell * 2, row);
      context.bezierCurveTo(size * 0.4, row - cell * 2, size * 0.65, row + cell * 2, size - cell * 2, row);
      context.stroke();
    }
  } else {
    for (let i = 0; i < size / 3; i += 1) {
      const x = hash2(i, seed, 31) * size;
      const y = hash2(i, seed, 37) * size;
      context.fillStyle = palette[(i + 1) % palette.length];
      context.globalAlpha = 0.65;
      context.fillRect(Math.floor(x / cell) * cell, Math.floor(y / cell) * cell, cell, cell);
    }
  }
  context.globalAlpha = 1;
  return canvas;
}

function hashString(value) {
  return [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7);
}

function hash2(x, y, seed) {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}
