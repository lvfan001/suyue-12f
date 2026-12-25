/* suyue-shell-v2.9.0 */
// Use the device's CJK fonts offline. No third-party fonts, services or student
// records enter the export. Each A4 landscape page holds complete calendar weeks.
// OMO is unified with offline ("线下") in both color and legend.
const width = 1273;
const height = 900;
const scale = 2;
const margin = 31;
const cell = (width - margin * 2) / 7;
const tableTop = 119;
const available = height - tableTop - 45;
const rowHeight = 19;
const urls = new Set();
const colors = { offline: "#20634e", online: "#366787" };

export const visualMode = mode => (mode === "online" ? "online" : "offline");

export function monthPages(lessons, month, days) {
  const slots = days.map(date => ({
    date, rows: lessons.filter(l => date.startsWith(month + "-") && date === l.date)
      .sort((a, b) => a.startMs - b.startMs)
      .map(l => ({
        time: l.startTime + "–" + l.endTime,
        room: l.roomId || "线上",
        mode: visualMode(l.mode),
        course: l.courseShort,
      })),
  }));
  const pages = [[]];
  let used = 0;
  const limit = Math.floor((available - 40) / rowHeight);
  for (let i = 0; i < slots.length; i += 7) {
    const week = slots.slice(i, i + 7);
    const max = Math.max(1, ...week.map(d => d.rows.length));
    for (let j = 0; j < max; j += limit) {
      const size = 40 + Math.min(max - j, limit) * rowHeight;
      if (used + size > available) {
        pages.push([]);
        used = 0;
      }
      pages.at(-1).push({ size, week: week.map(({ date, rows }) => ({ date, rows: rows.slice(j, j + limit) })) });
      used += size;
    }
  }
  return pages;
}

function paintPage(canvas, page, month, count, pageNumber, pageCount) {
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.scale(scale, scale);
  const rect = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const ink = "#1a302a";
  const muted = "#536a61";
  const pine = "#125c4b";
  const rule = "#dce3df";
  const text = (str, x, y, size, color = ink, weight = 500, max = width) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px -apple-system, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(str, x, y, max);
  };
  rect(0, 0, width, height, "white");
  const [year, m] = month.split("-");
  text(`${year}年${Number(m)}月课表`, margin, 56, 30, pine, 700);
  text(`共 ${count} 节`, margin + 255, 54, 16, muted);
  Object.entries({ offline: "线下", online: "线上" }).forEach(([key, label], i) => {
    const x = width - margin - 165 + 88 * i;
    rect(x, 42, 8, 12, colors[key]);
    text(label, x + 15, 54, 15, colors[key], 600);
  });
  rect(margin, 80, 7 * cell, tableTop - 80, pine);
  [..."一二三四五六日"].forEach((day, i) => text("周" + day, margin + i * cell + 9, 105, 15, "white", 600));
  let y = tableTop;
  const extra = (available - page.reduce((sum, r) => sum + r.size, 0)) / page.length;
  for (const { size, week } of page) {
    const h = size + extra;
    week.forEach(({ date, rows }, i) => {
      const x = margin + i * cell;
      if (!date.startsWith(month)) rect(x, y, cell, h, "#f4f3ef");
      else {
        if (i >= 5) rect(x, y, cell, h, "#f8fbf9");
        text(String(Number(date.slice(8))), x + 9, y + 23, 17, i >= 5 ? pine : ink, 700);
        rows.forEach(({ time, room, mode, course }, k) => {
          const baseline = y + 44 + k * rowHeight;
          const tone = colors[visualMode(mode)];
          rect(x + 8, baseline - 10, 3, 11, tone);
          text(time, x + 15, baseline, 12, ink, 500, 73);
          text(room, x + 92, baseline, 12, tone, 700, 25);
          text(course, x + 121, baseline, 12, muted, 500, cell - 127);
        });
      }
      rect(x, y, 1, h, rule);
    });
    rect(width - margin, y, 1, h, rule);
    y += h;
    rect(margin, y - 1, cell * 7, 1, rule);
  }
  text("苏悦 12F    /    北京时间", margin, height - 16, 13, muted);
  text(`${pageNumber} / ${pageCount}`, width - margin - 40, height - 16, 13, muted);
}

// Minimal PDF 1.4 container. Only the JPEG streams are binary. The object
// offsets below are byte offsets, independent of the user's locale.
function pdfBlob(images) {
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const write = data => {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    chunks.push(bytes);
    length += bytes.byteLength;
  };
  const object = (...parts) => {
    offsets.push(length);
    write(offsets.length - 1 + " 0 obj\n");
    parts.forEach(write);
    write("\nendobj\n");
  };
  write("%PDF-1.4\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  const kids = images.map((_, i) => (3 + i * 3) + " 0 R").join(" ");
  object(`<< /Type /Pages /Count ${images.length} /Kids [${kids}] >>`);
  images.forEach((bytes, i) => {
    const img = 4 + i * 3;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im ${img} 0 R >> >> /Contents ${img + 1} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`,
      bytes, "\nendstream");
    const draw = "q 842 0 0 595 0 0 cm /Im Do Q";
    object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });
  const xref = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const pos of offsets.slice(1)) write(String(pos).padStart(10, "0") + " 00000 n \n");
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: "application/pdf" });
}

export function revokeAllExportUrls() {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}

export async function exportMonthPdf(lessons, month, days, current) {
  const pages = monthPages(lessons, month, days);
  const count = lessons.filter(l => l.date.startsWith(month + "-")).length;
  const canvas = document.createElement("canvas");
  const images = [];
  try {
    for (const [i, page] of pages.entries()) {
      if (!current()) return;
      paintPage(canvas, page, month, count, i + 1, pages.length);
      const jpg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .96));
      if (jpg?.type !== "image/jpeg") throw new Error("pdf_render_failed");
      images.push(await jpg.arrayBuffer());
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  if (!current()) return;
  const a = document.createElement("a");
  a.download = `苏悦12F-${month}-课表.pdf`;
  a.href = URL.createObjectURL(pdfBlob(images));
  urls.add(a.href);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { if (urls.delete(a.href)) URL.revokeObjectURL(a.href); }, 60000);
}
