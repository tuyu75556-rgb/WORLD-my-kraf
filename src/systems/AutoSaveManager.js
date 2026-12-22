export class AutoSaveManager {
  constructor({ save, interval = 60_000, onError = () => {} }) {
    this.save = save;
    this.interval = interval;
    this.onError = onError;
    this.timer = null;
    this.busy = false;
    this.boundExit = () => this.saveNow().catch(this.onError);
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.saveNow().catch(this.onError), this.interval);
    globalThis.addEventListener?.("pagehide", this.boundExit);
  }

  async saveNow() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.save();
    } finally {
      this.busy = false;
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    globalThis.removeEventListener?.("pagehide", this.boundExit);
  }
}
