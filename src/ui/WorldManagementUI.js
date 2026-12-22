export function renderWorldList(worlds) {
  if (!worlds.length) return '<p class="empty-state">ยังไม่มีโลกที่บันทึกไว้ สร้างโลกใหม่เพื่อเริ่มเล่น</p>';
  return worlds.map((world) => `
    <article class="world-card" data-world-id="${escapeHtml(world.id)}">
      <div class="world-preview"><span>BLOCKVERSE</span><small>${escapeHtml(world.weather?.id ?? "clear")}</small></div>
      <div class="world-details">
        <h3>${escapeHtml(world.name)}</h3>
        <p>Seed ${world.seed} · ${world.gameMode === "creative" ? "สร้างสรรค์" : "เอาชีวิตรอด"}</p>
        <p>วันที่ ${world.day ?? 1} · เล่น ${formatPlaytime(world.totalPlaytime)} · ${formatDate(world.lastPlayed)}</p>
        <div class="world-actions">
          <button data-action="load">เข้าเล่น</button>
          <button data-action="rename">เปลี่ยนชื่อ</button>
          <button data-action="duplicate">ทำสำเนา</button>
          <button data-action="backup">สำรอง</button>
          <button class="danger" data-action="delete">ลบโลก</button>
        </div>
      </div>
    </article>`).join("");
}

export function formatPlaytime(seconds = 0) {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(totalMinutes / 60)} ชม. ${totalMinutes % 60} นาที`;
}

function formatDate(timestamp = Date.now()) {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium" }).format(new Date(timestamp));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
