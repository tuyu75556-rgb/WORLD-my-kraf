export class TouchControls {
  constructor(onMovement, onCamera, onAction) {
    this.onMovement = onMovement;
    this.onCamera = onCamera;
    this.onAction = onAction;
    this.settings = {
      enabled: matchMedia("(pointer: coarse)").matches || innerWidth < 900,
      movement: "joystick",
      joystickSensitivity: 1,
      cameraSensitivity: 0.0022,
      buttonSize: 64,
      buttonOpacity: 0.72,
    };
    try {
      const saved = JSON.parse(localStorage.getItem("blockverse-control-settings"));
      if (saved && typeof saved === "object") Object.assign(this.settings, saved);
    } catch {}
    this.element = null;
    this.moveVector = { x: 0, y: 0 };
    this.lookPointers = new Map();
  }

  mount(container) {
    if (this.element) this.element.remove();
    if (!this.settings.enabled) return;
    this.element = document.createElement("div");
    this.element.className = "touch-controls";
    this.element.innerHTML = `
      <div class="touch-joystick" role="group" aria-label="เดิน"><div class="touch-joystick-base"><div class="touch-joystick-knob"></div></div></div>
      <div class="touch-camera-area" aria-label="หมุนกล้อง"></div>
      <div class="touch-actions">
        <button class="touch-action shield" data-action="shield" aria-label="ป้องกัน">ป้องกัน</button>
        <button class="touch-action interact" data-action="interact" aria-label="โต้ตอบ">โต้ตอบ</button>
        <button class="touch-action attack" data-action="attack" aria-label="โจมตี">โจมตี</button>
        <button class="touch-action jump" data-action="jump" aria-label="กระโดด">กระโดด</button>
      </div>`;
    container.append(this.element);
    this.element.style.setProperty("--touch-button-size", `${this.settings.buttonSize}px`);
    this.element.style.setProperty("--touch-button-opacity", this.settings.buttonOpacity);

    const base = this.element.querySelector(".touch-joystick-base");
    const knob = this.element.querySelector(".touch-joystick-knob");
    let joystickPointer = null;

    const moveJoystick = (event) => {
      if (event.pointerId !== joystickPointer) return;
      const rect = base.getBoundingClientRect();
      const x = event.clientX - (rect.left + rect.width / 2);
      const y = event.clientY - (rect.top + rect.height / 2);
      const limit = rect.width * 0.36;
      const distance = Math.hypot(x, y);
      const scale = distance > limit ? limit / distance : 1;
      const dx = x * scale;
      const dy = y * scale;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.moveVector.x = Math.abs(dx / limit) < 0.12 ? 0 : dx / limit;
      this.moveVector.y = Math.abs(dy / limit) < 0.12 ? 0 : -dy / limit;
      this.onMovement({ x: this.moveVector.x, y: this.moveVector.y * this.settings.joystickSensitivity });
    };
    base.addEventListener("pointerdown", (event) => {
      joystickPointer = event.pointerId;
      try { base.setPointerCapture(event.pointerId); } catch {}
      moveJoystick(event);
    });
    base.addEventListener("pointermove", moveJoystick);
    const resetJoystick = (event) => {
      if (event.pointerId !== joystickPointer) return;
      joystickPointer = null;
      knob.style.transform = "translate(0, 0)";
      this.moveVector = { x: 0, y: 0 };
      this.onMovement({ x: 0, y: 0 });
    };
    base.addEventListener("pointerup", resetJoystick);
    base.addEventListener("pointercancel", resetJoystick);

    const cameraArea = this.element.querySelector(".touch-camera-area");
    cameraArea.addEventListener("pointerdown", (event) => {
      try { cameraArea.setPointerCapture(event.pointerId); } catch {}
      this.lookPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    cameraArea.addEventListener("pointermove", (event) => {
      const previous = this.lookPointers.get(event.pointerId);
      if (!previous) return;
      const dx = event.clientX - previous.x;
      const dy = event.clientY - previous.y;
      this.lookPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.onCamera(dx * this.settings.cameraSensitivity, dy * this.settings.cameraSensitivity);
    });
    const endLook = (event) => this.lookPointers.delete(event.pointerId);
    cameraArea.addEventListener("pointerup", endLook);
    cameraArea.addEventListener("pointercancel", endLook);

    this.element.querySelectorAll("[data-action]").forEach((button) => {
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        try { button.setPointerCapture(event.pointerId); } catch {}
        button.classList.add("pressed");
        this.onAction(button.dataset.action, true);
      });
      const release = (event) => {
        button.classList.remove("pressed");
        this.onAction(button.dataset.action, false);
      };
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
    });
  }

  dispose() {
    this.element?.remove();
    this.element = null;
  }

  saveSettings(settings) {
    Object.assign(this.settings, settings);
    localStorage.setItem("blockverse-control-settings", JSON.stringify(this.settings));
  }
}
