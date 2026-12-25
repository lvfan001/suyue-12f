/* suyue-shell-v3.0.0 */
// Use the device's CJK fonts offline. No third-party fonts, services or student
// records enter the schedule export. Also includes a high-resolution (200 DPI)
// A4 Portrait QP & MS PDF composer for VisionESchool homeworks and mock exams.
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

// Minimal PDF 1.4 container supporting both landscape A4 and portrait A4.
function buildPdfBlob(images, { pageW = 842, pageH = 595, imgW = width * scale, imgH = height * scale } = {}) {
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
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im ${img} 0 R >> >> /Contents ${img + 1} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`,
      bytes, "\nendstream");
    const draw = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im Do Q`;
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

function triggerBlobDownload(blob, filename) {
  const a = document.createElement("a");
  a.download = filename;
  a.href = URL.createObjectURL(blob);
  urls.add(a.href);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { if (urls.delete(a.href)) URL.revokeObjectURL(a.href); }, 60000);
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
  triggerBlobDownload(buildPdfBlob(images), `苏悦12F-${month}-课表.pdf`);
}

/* ==========================================================================
 * High-Resolution White-Background A4 Portrait QP & MS PDF Composer (200 DPI)
 * ========================================================================== */

const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const A4_PX_W = 1654; // 200 DPI A4 portrait
const A4_PX_H = 2339;
const A4_MARGIN_X = 94;
const A4_CONTENT_W = A4_PX_W - A4_MARGIN_X * 2; // 1466 px
const A4_TOP_NEXT = 96;
const A4_BOTTOM = A4_PX_H - 94;
const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Helvetica Neue", "Microsoft YaHei", sans-serif';

const SUB_MAP = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "\uFF0B": "₊", "-": "₋", "\u2212": "₋", "\u2013": "₋", "\uFF0D": "₋",
  "=": "₌", "(": "₍", ")": "₎", "n": "ₙ", "x": "ₓ",
};
const SUP_MAP = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "\uFF0B": "⁺", "-": "⁻", "\u2212": "⁻", "\u2013": "⁻", "\uFF0D": "⁻",
  "=": "⁼", "(": "⁽", ")": "⁾", "n": "ⁿ",
};

function mapScriptChars(str, table) {
  return decodeHtmlEntities(str).split("").map(ch => table[ch] || ch).join("");
}

export function normalizeChemicalUnicode(text) {
  let out = String(text || "");
  if (!out) return out;
  // 1. Superscript digit or partial charge δ followed by minus/plus (e.g. Cr₂O₇²−, Cr₂O₇²-, Fe³+, Cδ+–Brδ−)
  out = out.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹δ])(?:[-−–])(?=$|[\s,.;:)\]}>=/–—，。；、）])/g, "$1⁻");
  out = out.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹δ])\+(?=$|[\s,.;:)\]}>=/–—-，。；、）])/g, "$1⁺");
  // 2. Bracketed transition-state / complex ion trailing charge (e.g. [HO···C(H₂)(C₂H₅)···Br]− or ]-)
  out = out.replace(/(\])(?:[-−])(?=$|[\s,.;:)）>，。；、])/g, "$1⁻");
  out = out.replace(/(\])\+(?=$|[\s,.;:)）>，。；、])/g, "$1⁺");
  // 3. Common A-Level Chemistry trailing ion charges written without <sup> tags
  out = out.replace(
    /(^|[\s(\[（])(OH|HO|CN|Cl|Br|I|F|NO₃|NO₂|SO₄|HSO₄|CO₃|HCO₃|MnO₄|Cr₂O₇|CH₃COO|HCOO|O)(?:[-−])(?=$|[\s,.;:)\]}>=/，。；、）])/g,
    "$1$2⁻"
  );
  out = out.replace(
    /(^|[\s(\[（])(H|Li|Na|K|Ag|NH₄|NO₂|H₃O)\+(?=$|[\s,.;:)\]}>=/，。；、）])/g,
    "$1$2⁺"
  );
  return out;
}

export function normalizeAssetUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("//")) return `https:${s}`;
  if (/^http:\/\//i.test(s)) return s.replace(/^http:\/\//i, "https://");
  return s;
}

export function sanitizeFilenameSegment(raw, fallback = "试卷") {
  const clean = String(raw || "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return clean || fallback;
}

export function buildPaperFilename({ ownerLabel = "", title = "", kind = "qp" }) {
  const suffix = kind === "ms" ? "MS" : "QP";
  const left = ownerLabel ? sanitizeFilenameSegment(ownerLabel, "") : "";
  const right = sanitizeFilenameSegment(title, "教学试卷");
  const stem = left && !right.startsWith(left) ? `${left}_${right}` : right;
  return `${stem}_${suffix}.pdf`;
}

export function resolveBizType3Files(item) {
  const entries = [];
  const seen = new Set();
  const pushFile = (urlRaw, nameRaw = "", examType = null) => {
    const url = normalizeAssetUrl(urlRaw);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const tail = url.split("/").pop()?.split("?")[0] || "";
    const name = String(nameRaw || decodeURIComponent(tail || "")).trim();
    entries.push({ url, name, examType });
  };
  for (const dto of item?.fileDTOS || []) {
    if (dto && typeof dto === "object") pushFile(dto.fileUrl || dto.url, dto.fileName || dto.name, dto.examType);
  }
  for (const u of item?.examPaperFileList || []) pushFile(u);
  if (item?.examPaperFile) pushFile(item.examPaperFile);
  for (const u of item?.answerFileList || []) pushFile(u, "answer", "ms");
  if (item?.answerFile) pushFile(item.answerFile, "answer", "ms");

  const isMsEntry = (e) => {
    if (e.examType === "ms") return true;
    const hay = `${e.name} ${e.url}`.toLowerCase();
    return /(?:^|[_.\-\s/])(ms|mark[_\s-]?scheme|answers?|solution|答案|解析)(?:$|[_.\-\s/])/.test(hay);
  };
  const isQpEntry = (e) => {
    const hay = `${e.name} ${e.url}`.toLowerCase();
    return /(?:^|[_.\-\s/])(qp|questions?|paper|原卷|试卷|题卷)(?:$|[_.\-\s/])/.test(hay);
  };

  const msEntry = entries.find(isMsEntry) || null;
  const qpEntry = entries.find(e => e !== msEntry && isQpEntry(e)) || entries.find(e => e !== msEntry) || entries[0] || null;
  return {
    qpUrl: qpEntry?.url || "",
    qpName: qpEntry?.name || "",
    msUrl: msEntry?.url || "",
    msName: msEntry?.name || "",
    all: entries,
  };
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&deg;/gi, "°")
    .replace(/&minus;/gi, "−")
    .replace(/&times;/gi, "×")
    .replace(/&divide;/gi, "÷")
    .replace(/&rarr;/gi, "→")
    .replace(/&rightleftharpoons;/gi, "⇌")
    .replace(/&Delta;/g, "Δ")
    .replace(/&delta;/g, "δ");
}

function hasRawLatex(str) {
  return /\\(?:frac|ce|mathrm|text|sqrt|sum|int|alpha|beta|Delta|rightarrow|rightleftharpoons)\b|\$\$/.test(str);
}

export function extractContentBlocks(htmlOrText, imgFallbackUrl = "") {
  const raw = String(htmlOrText || "").trim();
  const fallbackImg = normalizeAssetUrl(imgFallbackUrl);
  const blocks = [];

  if (raw && hasRawLatex(raw) && !/<img\b/i.test(raw) && fallbackImg) {
    return [{ type: "image", url: fallbackImg }];
  }

  if (raw && typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(`<div>${raw}</div>`, "text/html");
      const root = doc.body.firstElementChild || doc.body;
      let textBuf = "";
      const flushText = () => {
        const cleaned = normalizeChemicalUnicode(
          textBuf.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
        );
        if (cleaned) {
          for (const para of cleaned.split(/\n+/)) {
            const p = para.trim();
            if (p) blocks.push({ type: "text", text: p });
          }
        }
        textBuf = "";
      };

      const extractInline = (elNode) => {
        let s = "";
        for (const ch of elNode.childNodes) {
          if (ch.nodeType === 3) s += ch.nodeValue || "";
          else if (ch.nodeType === 1) {
            const t = ch.tagName.toUpperCase();
            if (t === "SUB") s += mapScriptChars(ch.textContent || "", SUB_MAP);
            else if (t === "SUP") s += mapScriptChars(ch.textContent || "", SUP_MAP);
            else if (t === "BR") s += " ";
            else s += extractInline(ch);
          }
        }
        return normalizeChemicalUnicode(s.replace(/\s+/g, " ").trim());
      };

      const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          textBuf += node.nodeValue || "";
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = node.tagName.toUpperCase();
        if (tag === "SCRIPT" || tag === "STYLE") return;
        if (tag === "IMG") {
          flushText();
          const src = normalizeAssetUrl(node.getAttribute("src") || node.getAttribute("data-src") || "");
          if (src) blocks.push({ type: "image", url: src });
          return;
        }
        if (tag === "BR") {
          textBuf += "\n";
          return;
        }
        if (tag === "SUB") {
          textBuf += mapScriptChars(node.textContent || "", SUB_MAP);
          return;
        }
        if (tag === "SUP") {
          textBuf += mapScriptChars(node.textContent || "", SUP_MAP);
          return;
        }
        if (tag === "TABLE") {
          flushText();
          const rows = [];
          node.querySelectorAll("tr").forEach((tr) => {
            const cells = [];
            tr.querySelectorAll("th,td").forEach((td) => {
              cells.push(extractInline(td));
            });
            if (cells.length) rows.push(cells);
          });
          if (rows.length) blocks.push({ type: "table", rows });
          return;
        }
        const isBlock = ["P", "DIV", "LI", "H1", "H2", "H3", "H4", "FIGURE", "BLOCKQUOTE"].includes(tag);
        if (isBlock && textBuf && !textBuf.endsWith("\n")) textBuf += "\n";
        for (const child of node.childNodes) walk(child);
        if (isBlock && textBuf && !textBuf.endsWith("\n")) textBuf += "\n";
      };
      walk(root);
      flushText();
    } catch { /* fallback below */ }
  } else if (raw) {
    // Regex extractor for Node unit tests
    const imgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
    let last = 0;
    let m;
    while ((m = imgRe.exec(raw))) {
      const before = normalizeChemicalUnicode(decodeHtmlEntities(
        raw.slice(last, m.index)
          .replace(/<sub\b[^>]*>(.*?)<\/sub>/gi, (_, s) => mapScriptChars(s, SUB_MAP))
          .replace(/<sup\b[^>]*>(.*?)<\/sup>/gi, (_, s) => mapScriptChars(s, SUP_MAP))
          .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
      ).replace(/[ \t]+/g, " ").trim());
      if (before) {
        for (const p of before.split(/\n+/)) if (p.trim()) blocks.push({ type: "text", text: p.trim() });
      }
      const u = normalizeAssetUrl(m[1]);
      if (u) blocks.push({ type: "image", url: u });
      last = m.index + m[0].length;
    }
    const tail = normalizeChemicalUnicode(decodeHtmlEntities(
      raw.slice(last)
        .replace(/<sub\b[^>]*>(.*?)<\/sub>/gi, (_, s) => mapScriptChars(s, SUB_MAP))
        .replace(/<sup\b[^>]*>(.*?)<\/sup>/gi, (_, s) => mapScriptChars(s, SUP_MAP))
        .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
    ).replace(/[ \t]+/g, " ").trim());
    if (tail) {
      for (const p of tail.split(/\n+/)) if (p.trim()) blocks.push({ type: "text", text: p.trim() });
    }
  }

  if (!blocks.length && fallbackImg) {
    blocks.push({ type: "image", url: fallbackImg });
  }
  return blocks;
}

function formatSubpartLabel(node, idx, depth) {
  const seq = String(node?.quizSeqNo || "").trim();
  if (seq && seq !== "0") {
    return /^\(/.test(seq) ? seq : `(${seq})`;
  }
  if (depth === 1) {
    const ch = String.fromCharCode(97 + (idx % 26));
    return `(${ch})`;
  }
  const romans = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
  return `(${romans[idx] || idx + 1})`;
}

function extractOptionBlocks(quiz) {
  const opts = Array.isArray(quiz?.options) ? quiz.options : [];
  if (!opts.length) return [];
  const letters = "ABCDEFGH";
  const out = [];
  opts.forEach((opt, idx) => {
    const label = String(opt?.option || opt?.label || opt?.key || letters[idx] || idx + 1).trim();
    const blocks = extractContentBlocks(opt?.htmlContent || opt?.content || "", opt?.imgContent || "");
    if (blocks.length) out.push({ label, blocks });
  });
  return out;
}

function formatMarkLabel(score) {
  const n = Number(score);
  if (!Number.isFinite(n) || n <= 0) return "";
  const clean = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  return `[${clean} ${n === 1 ? "mark" : "marks"}]`;
}

function extractAnswersAndAnalysis(quiz) {
  const answers = [];
  for (const a of quiz?.answers || []) {
    if (!a || typeof a !== "object") continue;
    const rawHtml = a.htmlContent || a.content || "";
    const blocks = extractContentBlocks(rawHtml, a.imgContent || "");
    const score = Number(a.answerScore);
    if (blocks.length) {
      answers.push({ blocks, score: Number.isFinite(score) && score > 0 ? score : null });
    }
  }
  const analysis = [];
  for (const an of quiz?.analysis || []) {
    if (!an || typeof an !== "object") continue;
    const blocks = extractContentBlocks(an.htmlContent || an.content || "", an.imgContent || "");
    if (blocks.length) analysis.push({ blocks });
  }
  return { answers, analysis };
}

export function buildPaperModel(quizList, {
  kind = "qp",
  title = "教学试卷",
  ownerLabel = "",
  date = "",
  totalScore = null,
  examHour = null,
} = {}) {
  const list = Array.isArray(quizList) ? quizList : [];
  let computedTotal = 0;
  let leafCount = 0;

  const walkNode = (q, label, depth, topIndex) => {
    const children = Array.isArray(q?.children) ? q.children : [];
    const score = Number(q?.score || 0);
    if (!children.length) {
      leafCount += 1;
      if (Number.isFinite(score) && score > 0) computedTotal += score;
    }
    const stemBlocks = extractContentBlocks(q?.htmlContent || q?.content || "", q?.imgContent || "");
    const options = q?.quizType === 1 ? extractOptionBlocks(q) : [];
    const { answers, analysis } = extractAnswersAndAnalysis(q);
    const childNodes = children.map((ch, ci) =>
      walkNode(ch, formatSubpartLabel(ch, ci, depth + 1), depth + 1, topIndex)
    );
    let subtreeScore = Number.isFinite(score) && score > 0 ? score : 0;
    if (childNodes.length) {
      const childSum = childNodes.reduce((s, c) => s + (c.subtreeScore || 0), 0);
      if (childSum > 0) subtreeScore = childSum;
    }
    return {
      depth,
      topIndex,
      label,
      uid: String(q?.quizUid || q?.uid || ""),
      quizType: Number(q?.quizType || 0),
      score: Number.isFinite(score) && score > 0 ? score : 0,
      subtreeScore,
      source: String(q?.source || "").trim(),
      stemBlocks,
      options,
      answers,
      analysis,
      children: childNodes,
    };
  };

  const questions = list.map((q, i) => walkNode(q, `Q${i + 1}`, 0, i + 1));
  const resolvedTotal = Number.isFinite(Number(totalScore)) && Number(totalScore) > 0
    ? Number(totalScore)
    : computedTotal;

  return {
    kind: kind === "ms" ? "ms" : "qp",
    title: String(title || "教学试卷").trim(),
    ownerLabel: String(ownerLabel || "").trim(),
    date: String(date || "").trim(),
    totalScore: resolvedTotal || null,
    questionCount: list.length,
    leafCount,
    examHour: Number.isFinite(Number(examHour)) && Number(examHour) > 0 ? Number(examHour) : null,
    questions,
  };
}

function collectModelImageUrls(model) {
  const set = new Set();
  const addBlocks = (blocks) => {
    for (const b of blocks || []) {
      if (b.type === "image" && b.url) set.add(b.url);
    }
  };
  const walk = (node) => {
    if (model.kind === "qp") {
      addBlocks(node.stemBlocks);
      for (const opt of node.options || []) addBlocks(opt.blocks);
    } else {
      for (const a of node.answers || []) addBlocks(a.blocks);
      for (const an of node.analysis || []) addBlocks(an.blocks);
    }
    for (const ch of node.children || []) walk(ch);
  };
  for (const q of model.questions) walk(q);
  return [...set];
}

async function loadImageForCanvas(url, { timeoutMs = 12000 } = {}) {
  const cleanUrl = normalizeAssetUrl(url);
  if (!cleanUrl) return null;
  // Data URLs or same-origin URLs
  const loadViaImgElement = (src, useCors) => new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = "anonymous";
    const timer = setTimeout(() => reject(new Error("img_timeout")), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); reject(new Error("img_error")); };
    img.src = src;
  });

  if (cleanUrl.startsWith("data:") || cleanUrl.startsWith("blob:")) {
    try { return await loadViaImgElement(cleanUrl, false); } catch { return null; }
  }

  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const res = await fetch(cleanUrl, { mode: "cors", credentials: "omit", signal: controller?.signal });
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error(`http_${res.status}`);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await loadViaImgElement(objUrl, false);
      return img;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    try {
      return await loadViaImgElement(cleanUrl, true);
    } catch {
      return null;
    }
  }
}

async function preloadImages(urlList, concurrency = 6) {
  const cache = new Map();
  let idx = 0;
  const workers = Math.min(concurrency, urlList.length);
  await Promise.all(Array.from({ length: workers }, async () => {
    while (idx < urlList.length) {
      const u = urlList[idx++];
      cache.set(u, await loadImageForCanvas(u));
    }
  }));
  return cache;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const str = String(text || "");
  if (!str) return [""];
  const lines = [];
  let line = "";
  for (const ch of str) {
    if (ch === "\n") {
      lines.push(line);
      line = "";
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      // Avoid breaking inside an ASCII word when possible
      const lastSpace = line.lastIndexOf(" ");
      if (/[A-Za-z0-9]/.test(ch) && lastSpace > Math.floor(line.length * 0.55)) {
        lines.push(line.slice(0, lastSpace));
        line = line.slice(lastSpace + 1) + ch;
      } else {
        lines.push(line);
        line = ch === " " ? "" : ch;
      }
    } else {
      line = test;
    }
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export async function composePaperPdf(rawQuizList, options = {}) {
  const model = buildPaperModel(rawQuizList, options);
  const imageUrls = collectModelImageUrls(model);
  const imgMap = await preloadImages(imageUrls);
  const isMs = model.kind === "ms";
  const accent = isMs ? "#165A43" : "#273B47";
  const accentSoft = isMs ? "#EBF5F0" : "#EEF3F6";
  const ink = "#18211E";
  const inkSub = "#4B5954";
  const inkMuted = "#73807B";
  const ruleColor = "#D8DFDC";

  const pages = [];
  const createPage = () => {
    const c = document.createElement("canvas");
    c.width = A4_PX_W;
    c.height = A4_PX_H;
    const ctx = c.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, A4_PX_W, A4_PX_H);
    pages.push({ canvas: c, ctx });
    return { canvas: c, ctx };
  };

  let cur = createPage();
  let y = 78;

  // Page 1 Academic Header
  {
    const { ctx } = cur;
    const pillText = isMs ? "MARK SCHEME · MS" : "QUESTION PAPER · QP";
    ctx.font = `700 20px ${FONT_FAMILY}`;
    const pillW = Math.ceil(ctx.measureText(pillText).width) + 34;
    drawRoundedRect(ctx, A4_MARGIN_X, y, pillW, 38, 19);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(pillText, A4_MARGIN_X + 17, y + 26);

    if (model.date) {
      ctx.font = `600 21px ${FONT_FAMILY}`;
      ctx.fillStyle = inkMuted;
      const dw = ctx.measureText(model.date).width;
      ctx.fillText(model.date, A4_PX_W - A4_MARGIN_X - dw, y + 26);
    }
    y += 58;

    ctx.font = `700 38px ${FONT_FAMILY}`;
    ctx.fillStyle = ink;
    const titleLines = wrapCanvasText(ctx, model.title, A4_CONTENT_W);
    for (const line of titleLines.slice(0, 2)) {
      ctx.fillText(line, A4_MARGIN_X, y + 34);
      y += 48;
    }

    const metaParts = [
      model.ownerLabel,
      model.questionCount ? `共 ${model.questionCount} 大题` : "",
      model.totalScore ? `满分 ${model.totalScore} 分` : "",
      model.examHour ? `限时 ${model.examHour} 分钟` : "",
    ].filter(Boolean);
    if (metaParts.length) {
      ctx.font = `500 23px ${FONT_FAMILY}`;
      ctx.fillStyle = inkSub;
      ctx.fillText(metaParts.join("   ·   "), A4_MARGIN_X, y + 22, A4_CONTENT_W);
      y += 38;
    }
    y += 10;
    ctx.fillStyle = accent;
    ctx.fillRect(A4_MARGIN_X, y, A4_CONTENT_W, 3);
    y += 34;
  }

  const nextPage = () => {
    cur = createPage();
    y = A4_TOP_NEXT;
  };

  const ensureSpace = (neededH) => {
    if (y + neededH > A4_BOTTOM && y > A4_TOP_NEXT + 20) {
      nextPage();
    }
  };

  const measureImageDraw = (img, maxW) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) return { w: 420, h: 64, missing: true };
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    // Scale up small crisp LaTeX snippets gently (~1.55x) while capping at maxW & 1200px tall
    const targetScale = natW < 560 ? 1.55 : natW < 920 ? 1.25 : 1.0;
    let w = Math.min(maxW, Math.round(natW * targetScale));
    let h = Math.round((natH / natW) * w);
    const maxSingleH = A4_BOTTOM - A4_TOP_NEXT - 110;
    if (h > maxSingleH) {
      h = maxSingleH;
      w = Math.round((natW / natH) * h);
    }
    return { w, h, missing: false };
  };

  const measureBlockHeight = (block, maxW, fontSize = 26, lineH = 38) => {
    const { ctx } = cur;
    if (block.type === "text") {
      ctx.font = `400 ${fontSize}px ${FONT_FAMILY}`;
      return wrapCanvasText(ctx, block.text, maxW).length * lineH + 10;
    }
    if (block.type === "image") {
      return measureImageDraw(imgMap.get(block.url), maxW).h + 16;
    }
    if (block.type === "table") {
      return (block.rows?.length || 1) * 44 + 20;
    }
    return 0;
  };

  const drawBlocks = (blocks, x, maxW, { fontSize = 26, lineH = 38, color = ink, fontWeight = 400 } = {}) => {
    for (const b of blocks || []) {
      if (b.type === "text") {
        cur.ctx.font = `${fontWeight} ${fontSize}px ${FONT_FAMILY}`;
        const lines = wrapCanvasText(cur.ctx, b.text, maxW);
        for (const line of lines) {
          ensureSpace(lineH + 6);
          cur.ctx.font = `${fontWeight} ${fontSize}px ${FONT_FAMILY}`;
          cur.ctx.fillStyle = color;
          cur.ctx.fillText(line, x, y + fontSize);
          y += lineH;
        }
        y += 8;
      } else if (b.type === "image") {
        const img = imgMap.get(b.url);
        const dim = measureImageDraw(img, maxW);
        ensureSpace(dim.h + 16);
        if (dim.missing) {
          drawRoundedRect(cur.ctx, x, y, dim.w, dim.h, 8);
          cur.ctx.fillStyle = "#F5F7F6";
          cur.ctx.fill();
          cur.ctx.strokeStyle = ruleColor;
          cur.ctx.lineWidth = 1.5;
          cur.ctx.stroke();
          cur.ctx.font = `500 20px ${FONT_FAMILY}`;
          cur.ctx.fillStyle = inkMuted;
          cur.ctx.fillText("题图加载失败（可前往原工作台查看）", x + 18, y + 39);
        } else {
          cur.ctx.drawImage(img, x, y, dim.w, dim.h);
        }
        y += dim.h + 16;
      } else if (b.type === "table" && b.rows?.length) {
        const cols = Math.max(1, ...b.rows.map(r => r.length));
        const colW = maxW / cols;
        const rowH = 44;
        ensureSpace(Math.min(b.rows.length, 4) * rowH + 16);
        b.rows.forEach((row, rIdx) => {
          ensureSpace(rowH + 4);
          if (rIdx === 0) {
            cur.ctx.fillStyle = "#F4F6F5";
            cur.ctx.fillRect(x, y, maxW, rowH);
          }
          cur.ctx.strokeStyle = ruleColor;
          cur.ctx.lineWidth = 1.5;
          cur.ctx.strokeRect(x, y, maxW, rowH);
          row.forEach((cellTxt, cIdx) => {
            const cx = x + cIdx * colW;
            if (cIdx > 0) {
              cur.ctx.beginPath();
              cur.ctx.moveTo(cx, y);
              cur.ctx.lineTo(cx, y + rowH);
              cur.ctx.stroke();
            }
            cur.ctx.font = `${rIdx === 0 ? 600 : 400} 21px ${FONT_FAMILY}`;
            cur.ctx.fillStyle = ink;
            cur.ctx.fillText(cellTxt, cx + 12, y + 29, colW - 22);
          });
          y += rowH;
        });
        y += 14;
      }
    }
  };

  const drawQuestionHeader = (q) => {
    const firstBlock = isMs
      ? (q.answers[0]?.blocks?.[0] || q.analysis[0]?.blocks?.[0] || null)
      : (q.stemBlocks[0] || null);
    const lookahead = firstBlock ? Math.min(260, measureBlockHeight(firstBlock, A4_CONTENT_W)) : 48;
    ensureSpace(64 + lookahead);

    const { ctx } = cur;
    drawRoundedRect(ctx, A4_MARGIN_X, y, A4_CONTENT_W, 48, 10);
    ctx.fillStyle = accentSoft;
    ctx.fill();

    // Left accent bar
    drawRoundedRect(ctx, A4_MARGIN_X, y, 8, 48, 4);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.font = `700 25px ${FONT_FAMILY}`;
    ctx.fillStyle = accent;
    ctx.fillText(q.label, A4_MARGIN_X + 22, y + 33);

    if (q.source) {
      ctx.font = `500 20px ${FONT_FAMILY}`;
      ctx.fillStyle = inkMuted;
      ctx.fillText(q.source, A4_MARGIN_X + 94, y + 32, A4_CONTENT_W - 290);
    }

    const markTxt = formatMarkLabel(q.subtreeScore || q.score);
    if (markTxt) {
      ctx.font = `700 22px ${FONT_FAMILY}`;
      ctx.fillStyle = accent;
      const mw = ctx.measureText(markTxt).width;
      ctx.fillText(markTxt, A4_PX_W - A4_MARGIN_X - mw - 16, y + 32);
    }
    y += 62;
  };

  const drawSubpartHeader = (node, indentX, widthAvail) => {
    ensureSpace(54);
    const { ctx } = cur;
    ctx.font = `700 24px ${FONT_FAMILY}`;
    ctx.fillStyle = ink;
    ctx.fillText(node.label, indentX, y + 26);

    const markTxt = !node.children.length ? formatMarkLabel(node.score) : "";
    if (markTxt) {
      ctx.font = `600 21px ${FONT_FAMILY}`;
      ctx.fillStyle = inkSub;
      const mw = ctx.measureText(markTxt).width;
      ctx.fillText(markTxt, indentX + widthAvail - mw, y + 25);
    }
    y += 38;
  };

  const renderNodeQp = (node) => {
    if (node.depth === 0) {
      drawQuestionHeader(node);
      drawBlocks(node.stemBlocks, A4_MARGIN_X + 4, A4_CONTENT_W - 4);
      if (node.options.length) {
        for (const opt of node.options) {
          const firstH = opt.blocks[0] ? measureBlockHeight(opt.blocks[0], A4_CONTENT_W - 56, 24, 34) : 34;
          ensureSpace(Math.min(180, firstH + 8));
          cur.ctx.font = `700 24px ${FONT_FAMILY}`;
          cur.ctx.fillStyle = accent;
          cur.ctx.fillText(`${opt.label}.`, A4_MARGIN_X + 12, y + 24);
          drawBlocks(opt.blocks, A4_MARGIN_X + 54, A4_CONTENT_W - 54, { fontSize: 24, lineH: 34 });
        }
      }
      for (const ch of node.children) renderNodeQp(ch);
      y += 22;
      return;
    }

    const indent = Math.min(node.depth, 3) * 34;
    const x = A4_MARGIN_X + indent;
    const avail = A4_CONTENT_W - indent;
    const startPageIdx = pages.length - 1;
    const startY = y;
    drawSubpartHeader(node, x, avail);
    drawBlocks(node.stemBlocks, x + 8, avail - 8, { fontSize: 25, lineH: 36 });
    if (pages.length - 1 === startPageIdx && y > startY + 12) {
      cur.ctx.fillStyle = "#E5ECE8";
      cur.ctx.fillRect(x - 14, startY + 4, 3, y - startY - 8);
    }
    for (const ch of node.children) renderNodeQp(ch);
    y += 8;
  };

  const renderNodeMs = (node) => {
    const isLeaf = !node.children.length;
    if (node.depth === 0) {
      drawQuestionHeader(node);
    } else {
      const indent = Math.min(node.depth, 3) * 34;
      drawSubpartHeader(node, A4_MARGIN_X + indent, A4_CONTENT_W - indent);
    }

    const indent = node.depth === 0 ? 8 : Math.min(node.depth, 3) * 34 + 8;
    const x = A4_MARGIN_X + indent;
    const avail = A4_CONTENT_W - indent;

    if (isLeaf || node.answers.length || node.analysis.length) {
      if (node.answers.length) {
        for (const a of node.answers) {
          const singleText = a.blocks.length === 1 && a.blocks[0].type === "text" && a.blocks[0].text.length <= 16
            ? a.blocks[0].text
            : "";
          if (singleText && node.quizType === 1) {
            ensureSpace(52);
            const pill = `Answer: ${singleText}`;
            cur.ctx.font = `700 24px ${FONT_FAMILY}`;
            const pw = Math.ceil(cur.ctx.measureText(pill).width) + 32;
            drawRoundedRect(cur.ctx, x, y, pw, 42, 10);
            cur.ctx.fillStyle = accentSoft;
            cur.ctx.fill();
            cur.ctx.strokeStyle = "rgba(22, 90, 67, 0.28)";
            cur.ctx.lineWidth = 1.5;
            cur.ctx.stroke();
            cur.ctx.fillStyle = accent;
            cur.ctx.fillText(pill, x + 16, y + 29);
            y += 54;
          } else {
            drawBlocks(a.blocks, x, avail, { fontSize: 25, lineH: 36, color: ink });
          }
        }
      } else if (isLeaf && !node.analysis.length) {
        ensureSpace(40);
        cur.ctx.font = `400 22px ${FONT_FAMILY}`;
        cur.ctx.fillStyle = inkMuted;
        cur.ctx.fillText("暂无官方标答", x, y + 24);
        y += 38;
      }

      if (node.analysis.length) {
        ensureSpace(48);
        cur.ctx.font = `700 21px ${FONT_FAMILY}`;
        cur.ctx.fillStyle = accent;
        cur.ctx.fillText("解析 / Examiner Note", x, y + 22);
        y += 32;
        for (const an of node.analysis) {
          drawBlocks(an.blocks, x + 10, avail - 10, { fontSize: 23, lineH: 34, color: inkSub });
        }
      }
    }

    for (const ch of node.children) renderNodeMs(ch);
    y += node.depth === 0 ? 22 : 8;
  };

  if (!model.questions.length) {
    cur.ctx.font = `500 26px ${FONT_FAMILY}`;
    cur.ctx.fillStyle = inkMuted;
    cur.ctx.fillText("该试卷暂无可导出的题目明细。", A4_MARGIN_X, y + 40);
  } else {
    for (const q of model.questions) {
      if (isMs) renderNodeMs(q);
      else renderNodeQp(q);
    }
  }

  // Stamp crisp page footers on every rendered page
  const totalPages = pages.length;
  const images = [];
  const previewDataUrls = options.capturePreviews ? [] : null;
  try {
    for (let i = 0; i < totalPages; i++) {
      const { canvas, ctx } = pages[i];
      ctx.fillStyle = ruleColor;
      ctx.fillRect(A4_MARGIN_X, A4_PX_H - 68, A4_CONTENT_W, 1.5);
      ctx.font = `500 19px ${FONT_FAMILY}`;
      ctx.fillStyle = inkMuted;
      ctx.fillText(`${model.title}  ·  ${isMs ? "Mark Scheme" : "Question Paper"}`, A4_MARGIN_X, A4_PX_H - 36, A4_CONTENT_W - 180);
      const pgTxt = `Page ${i + 1} / ${totalPages}`;
      const pgW = ctx.measureText(pgTxt).width;
      ctx.fillText(pgTxt, A4_PX_W - A4_MARGIN_X - pgW, A4_PX_H - 36);

      if (previewDataUrls) {
        previewDataUrls.push(canvas.toDataURL("image/png"));
      }
      const jpg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
      if (jpg?.type !== "image/jpeg") throw new Error("paper_pdf_render_failed");
      images.push(await jpg.arrayBuffer());
    }
  } finally {
    for (const p of pages) { p.canvas.width = p.canvas.height = 0; }
  }

  const blob = buildPdfBlob(images, { pageW: A4_PT_W, pageH: A4_PT_H, imgW: A4_PX_W, imgH: A4_PX_H });
  const filename = buildPaperFilename({ ownerLabel: model.ownerLabel, title: model.title, kind: model.kind });
  return { blob, filename, pageCount: totalPages, previewDataUrls };
}

export async function downloadPaperPdf({
  kind = "qp",
  bizType = 1,
  quizList = null,
  fileMeta = null,
  title = "",
  ownerLabel = "",
  date = "",
  totalScore = null,
  examHour = null,
} = {}) {
  const filename = buildPaperFilename({ ownerLabel, title, kind });
  if (Number(bizType) === 3 || (!Array.isArray(quizList) || !quizList.length)) {
    const files = resolveBizType3Files(fileMeta || {});
    const targetUrl = kind === "ms" ? files.msUrl : files.qpUrl;
    if (!targetUrl) {
      if (kind === "ms" && files.qpUrl) {
        return { ok: false, reason: "no_ms_file", message: "该资料仅含原卷 PDF" };
      }
      if (!Array.isArray(quizList) || !quizList.length) {
        return { ok: false, reason: "no_paper_content", message: "暂无可下载的试卷文件" };
      }
    } else {
      try {
        const res = await fetch(targetUrl, { mode: "cors", credentials: "omit" });
        if (!res.ok) throw new Error(`http_${res.status}`);
        const blob = await res.blob();
        triggerBlobDownload(blob, filename);
        return { ok: true, filename, directFile: true };
      } catch {
        const a = document.createElement("a");
        a.href = targetUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.download = filename;
        document.body.append(a);
        a.click();
        a.remove();
        return { ok: true, filename, directFile: true, openedTab: true };
      }
    }
  }

  const composed = await composePaperPdf(quizList, { kind, title, ownerLabel, date, totalScore, examHour });
  triggerBlobDownload(composed.blob, composed.filename);
  return { ok: true, filename: composed.filename, pageCount: composed.pageCount };
}
