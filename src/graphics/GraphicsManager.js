export const GRAPHICS_PRESETS = Object.freeze({
  low: { pixelRatio: 0.85, shadowMap: 512, shadows: false, textureSize: 32, radius: 1, particles: 250 },
  medium: { pixelRatio: 1.25, shadowMap: 1024, shadows: true, textureSize: 64, radius: 2, particles: 450 },
  high: { pixelRatio: 1.65, shadowMap: 1536, shadows: true, textureSize: 128, radius: 3, particles: 700 },
  ultra: { pixelRatio: 2, shadowMap: 2048, shadows: true, textureSize: 256, radius: 4, particles: 900 },
});

export class GraphicsManager {
  constructor(renderer, sun, settings = {}) {
    this.renderer = renderer;
    this.sun = sun;
    this.settings = { quality: "medium", renderDistance: null, textureQuality: null, shadows: true, ...settings };
    this.apply();
  }

  get preset() {
    return GRAPHICS_PRESETS[this.settings.quality] ?? GRAPHICS_PRESETS.medium;
  }

  apply() {
    const preset = this.preset;
    const ratio = Math.min(devicePixelRatio || 1, preset.pixelRatio);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    const shadowSize = Math.min(preset.shadowMap, this.renderer.capabilities.maxTextureSize);
    const shadowEnabled = Boolean(this.settings.shadows && preset.shadows);
    if (this.sun.shadow.mapSize.x !== shadowSize || this.sun.shadow.mapSize.y !== shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(shadowSize, shadowSize);
      this.sun.shadow.needsUpdate = true;
    }
    if (this.renderer.shadowMap.enabled !== shadowEnabled) {
      this.renderer.shadowMap.enabled = shadowEnabled;
      this.sun.shadow.needsUpdate = true;
    }
  }

  update(settings) {
    Object.assign(this.settings, settings);
    this.apply();
  }

  getTextureSize() {
    return this.settings.textureSize ?? this.preset.textureSize;
  }

  getRenderRadius() {
    return this.settings.renderDistance ?? this.preset.radius;
  }

  getParticleCount() {
    return this.preset.particles;
  }
}
