export const WEATHER = Object.freeze({
  clear: { label: "ท้องฟ้าแจ่มใส", color: 0x87b8dc, fog: 0.0015, rain: 0, snow: 0, cloud: 0.12 },
  cloudy: { label: "มีเมฆมาก", color: 0x788b9d, fog: 0.002, rain: 0, snow: 0, cloud: 0.75 },
  rain: { label: "ฝนตก", color: 0x64798c, fog: 0.006, rain: 0.45, snow: 0, cloud: 0.82 },
  heavyRain: { label: "ฝนตกหนัก", color: 0x52677a, fog: 0.009, rain: 1, snow: 0, cloud: 0.94 },
  thunderstorm: { label: "พายุฝนฟ้าคะนอง", color: 0x3d4a59, fog: 0.012, rain: 1, snow: 0, cloud: 1 },
  snow: { label: "หิมะตก", color: 0xa3b5c2, fog: 0.006, rain: 0, snow: 0.5, cloud: 0.78 },
  heavySnow: { label: "หิมะตกหนัก", color: 0x9baab8, fog: 0.012, rain: 0, snow: 1, cloud: 0.96 },
  fog: { label: "หมอกหนา", color: 0xa0aeb2, fog: 0.022, rain: 0, snow: 0, cloud: 0.48 },
  windy: { label: "ลมแรง", color: 0x9cadb7, fog: 0.003, rain: 0, snow: 0, cloud: 0.5 },
});

const COLD_BIOMES = new Set(["snow", "mountain"]);
const WET_BIOMES = new Set(["forest", "jungle", "swamp", "ocean", "plains"]);

export function weatherChoicesFor(biome) {
  if (COLD_BIOMES.has(biome)) return ["clear", "cloudy", "snow", "heavySnow", "fog", "windy"];
  if (biome === "desert") return ["clear", "cloudy", "windy", "rain"];
  if (biome === "swamp" || biome === "jungle") return ["clear", "cloudy", "rain", "heavyRain", "thunderstorm", "fog"];
  return WET_BIOMES.has(biome)
    ? ["clear", "cloudy", "rain", "heavyRain", "thunderstorm", "fog", "windy"]
    : ["clear", "cloudy", "rain", "thunderstorm", "fog", "windy"];
}

export class WeatherSystem {
  constructor(savedState, random = Math.random) {
    this.random = random;
    this.state = this.#restore(savedState);
  }

  #restore(state) {
    const id = state && WEATHER[state.id] ? state.id : "clear";
    return {
      id,
      from: WEATHER[state?.from] ? state.from : id,
      intensity: clamp(state?.intensity ?? 0, 0, 1),
      transition: clamp(state?.transition ?? 1, 0, 1),
      durationRemaining: Math.max(0, Number(state?.durationRemaining) || 180),
      wind: clamp(state?.wind ?? 0.2, 0, 1),
      snowDepth: clamp(state?.snowDepth ?? 0, 0, 8),
      temperature: Number.isFinite(state?.temperature) ? state.temperature : 0.5,
      flash: 0,
    };
  }

  update(deltaSeconds, biome) {
    const delta = clamp(deltaSeconds, 0, 0.25);
    this.state.durationRemaining -= delta;
    this.state.transition = Math.min(1, this.state.transition + delta / 8);
    this.state.flash = Math.max(0, this.state.flash - delta * 1.8);
    if (this.state.durationRemaining <= 0) this.change(this.#nextWeather(biome), 180 + this.random() * 240);
    if (this.state.id === "windy" || this.state.id === "heavySnow" || this.state.id === "thunderstorm") {
      this.state.wind = Math.min(1, this.state.wind + delta * 0.05);
    } else {
      this.state.wind = Math.max(0.1, this.state.wind - delta * 0.03);
    }
    return this.state;
  }

  change(id, duration = 180) {
    if (!WEATHER[id]) throw new TypeError(`Unknown weather: ${id}`);
    this.state.from = this.state.id;
    this.state.id = id;
    this.state.intensity = WEATHER[id].rain || WEATHER[id].snow || WEATHER[id].cloud;
    this.state.durationRemaining = Math.max(1, duration);
    this.state.transition = 0;
    return this.state;
  }

  setBiome(biome) {
    this.state.temperature = COLD_BIOMES.has(biome) ? 0.05 : biome === "desert" ? 0.95 : 0.5;
    if (!weatherChoicesFor(biome).includes(this.state.id)) this.change("clear");
  }

  lightning(random = this.random) {
    if (this.state.id !== "thunderstorm" || random() > 0.025) return false;
    this.state.flash = 0.45 + random() * 0.25;
    return true;
  }

  accumulateSnow(deltaSeconds) {
    if (this.snow > 0 && this.state.temperature < 0.2) {
      this.state.snowDepth = clamp(this.state.snowDepth + deltaSeconds * this.snow * 0.002, 0, 8);
    } else if (this.state.temperature > 0.5) {
      this.state.snowDepth = Math.max(0, this.state.snowDepth - deltaSeconds * 0.004);
    }
  }

  get snow() {
    return WEATHER[this.state.id].snow;
  }

  get visual() {
    return WEATHER[this.state.id];
  }

  serialize() {
    const { id, from, intensity, transition, durationRemaining, wind, snowDepth, temperature } = this.state;
    return { id, from, intensity, transition, durationRemaining, wind, snowDepth, temperature };
  }

  #nextWeather(biome) {
    const choices = weatherChoicesFor(biome);
    const options = choices.filter((choice) => choice !== this.state.id);
    return options[Math.floor(this.random() * options.length)] ?? "clear";
  }
}

function clamp(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}
