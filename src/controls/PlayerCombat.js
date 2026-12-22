export class PlayerCombat {
  constructor() {
    this.lastAttack = -Infinity;
    this.blocking = false;
  }

  weaponFor(selectedItem) {
    const name = String(selectedItem ?? "").toLowerCase();
    if (name.includes("spear")) return "spear";
    if (name.includes("axe")) return "axe";
    if (name.includes("sword")) return "sword";
    if (name.includes("bow")) return "bow";
    if (name.includes("crossbow")) return "crossbow";
    if (name.includes("shield")) return "shield";
    return "hand";
  }

  getAttackProfile(selectedItem) {
    const weapon = this.weaponFor(selectedItem);
    return {
      hand: { damage: 1, range: 3, cooldown: 420 },
      sword: { damage: 4, range: 4, cooldown: 520 },
      axe: { damage: 5, range: 3.5, cooldown: 850 },
      spear: { damage: 3.5, range: 6, cooldown: 680 },
      bow: { damage: 3, range: 25, cooldown: 750 },
      crossbow: { damage: 4.5, range: 30, cooldown: 1100 },
      shield: { damage: 1, range: 2.5, cooldown: 500 },
    }[weapon];
  }

  attack(selectedItem) {
    const profile = this.getAttackProfile(selectedItem);
    const now = performance.now();
    if (now - this.lastAttack < profile.cooldown) return { allowed: false, reason: "กำลังรอคูลดาวน์", profile };
    this.lastAttack = now;
    return { allowed: true, profile };
  }

  setBlocking(held) {
    this.blocking = Boolean(held);
  }

  reduceDamage(damage) {
    return this.blocking ? damage * 0.35 : damage;
  }
}
