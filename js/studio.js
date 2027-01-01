/* suyue-shell-v5.4.3 */
import { sparkline, updateDial } from "../kit/dial.js?v=5.4.3";

const SCENERY = '<div class="subject-stage" aria-hidden="true"></div><div class="subject-footer" aria-hidden="true"></div>';

export const THEMES = [
  { id: "green", label: "绿矾", sub: "晶簇深炭", themeColor: "#091110", dark: true },
  { id: "chem-light", label: "化学 · 明", sub: "明室玻皿", themeColor: "#f5f8fb", dark: false },
  { id: "chem-dark", label: "化学 · 暗", sub: "暗室光谱", themeColor: "#0a111d", dark: true },
  { id: "econ-light", label: "经济 · 明", sub: "典籍暖纸", themeColor: "#f6f0e6", dark: false },
  { id: "econ-dark", label: "经济 · 暗", sub: "午夜金线", themeColor: "#0b101a", dark: true },
];

const THEME_MAP = new Map(THEMES.map(t => [t.id, t]));
const THEME_KEY = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-theme-v4";

export function normalizeTheme(value) {
  if (value === "sea") return "chem-light";
  if (typeof value === "string" && THEME_MAP.has(value)) return value;
  return "green";
}

export function setTheme(value) {
  const choice = normalizeTheme(value);
  const meta = THEME_MAP.get(choice) || THEMES[0];
  if (typeof document !== "undefined") {
    const changed = document.documentElement.dataset.theme !== choice;
    document.documentElement.dataset.theme = choice;
    if (changed) {
      document.querySelectorAll(".trend-plot").forEach(drawTrend);
      document.querySelectorAll("[data-sy-live]").forEach(node => updateDial(node, node.kind, node.progress, true));
    }
    const tag = document.querySelector("meta[name=theme-color]");
    if (tag) tag.content = meta.themeColor;
    for (const button of document.querySelectorAll("[data-choice]")) {
      button.setAttribute("aria-pressed", String(button.dataset.choice === choice));
    }
  }
  try { localStorage.setItem(THEME_KEY, choice); } catch {}
  return choice;
}

if (typeof document !== "undefined") {
  try { setTheme(localStorage.getItem(THEME_KEY)); } catch { setTheme("green"); }
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", e => {
    if (e.key === THEME_KEY && e.newValue !== document.documentElement.dataset.theme) setTheme(e.newValue);
  });
}

export function landscape(variant = "") {
  const layer = document.createElement("div");
  layer.className = variant ? `landscape is-${variant}` : "landscape";
  layer.innerHTML = SCENERY; // Trusted, static artwork from the approved visual reference.
  return layer;
}

function vector(cls, path, viewBox = "0 0 24 24") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox", viewBox);
  node.setAttribute("class", cls);
  node.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(node.namespaceURI, "path");
  line.setAttribute("d", path);
  node.append(line);
  return node;
}
const arrow = () => vector("arrow", "m9 6 6 6-6 6");

function trend(rows) {
  const points = rows.map(r => r.acc).filter(Number.isFinite).slice(0, 12).reverse();
  if (points.length < 2) return document.createElement("span");
  const chart = document.createElement("span");
  chart.className = "trend-plot";
  chart.dataset.series = JSON.stringify(points);
  drawTrend(chart);
  return chart;
}

function drawTrend(chart) {
  chart.innerHTML = sparkline(document.documentElement.dataset.theme, JSON.parse(chart.dataset.series));
}

function scored(row) {
  if (!row || row.submitted === false || row.graded === false || !Number.isFinite(row.score)) return false;
  return true;
}

function status(row) {
  if (!row) return "暂无记录";
  if (row.formal === false) return "资料";
  if (row.submitted === false || row.reportStatus === "未提交") return "未交";
  return "待批改";
}

export function rowActivity(row) {
  if (!row || typeof row !== "object") return "";
  const candidates = [row.gradedAt, row.submittedAt, row.assignedAt, row.date]
    .map(v => String(v || "").trim())
    .filter(Boolean);
  return candidates.sort().at(-1) || "";
}

export function sortStudentRows(rows) {
  return [...(rows || [])].sort((a, b) =>
    rowActivity(b).localeCompare(rowActivity(a)) ||
    String(b?.date || "").localeCompare(String(a?.date || "")));
}

export function matchesPaper(row, query) {
  const fields = [row.student, row.name, row.className, row.homeworkUid, row.mockUid,
    row.date, row.assignedAt, row.submittedAt, row.gradedAt, row.graded ? "已批改" : status(row)];
  const text = fields.filter(Boolean).join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(term =>
    text.includes(term) || (/^\d{2,4}\/\d{2}/.test(term) && text.includes(term.replaceAll("/", "-"))));
}

function rateTier(rate) {
  if (!Number.isFinite(rate)) return "";
  if (rate < 50) return "rate-low";
  if (rate < 80) return "rate-mid";
  return "rate-high";
}

function fmtNum(val) {
  if (!Number.isFinite(val)) return "—";
  return Number.isInteger(val) ? String(val) : String(Math.round(val * 10) / 10);
}

function cohortClassName(rows) {
  const explicit = rows.map(r => String(r.className || "").trim()).find(Boolean);
  if (explicit) return explicit;
  const students = [...new Set(rows.map(r => r.student).filter(Boolean))];
  if (students.length >= 2 && students.length <= 3) return students.join(" & ");
  return rows[0]?.classType && rows[0].classType !== "1v1" ? rows[0].classType : `${students.length}人班`;
}

function cohortStats(rows) {
  const submitted = rows.filter(r => r.submitted ?? scored(r)).length;
  const graded = rows.filter(scored);
  const total = graded.find(r => Number.isFinite(r.total))?.total ?? rows.find(r => Number.isFinite(r.total))?.total ?? null;
  const avgScore = graded.length ? Math.round((graded.reduce((a, r) => a + r.score, 0) / graded.length) * 10) / 10 : null;
  const avgRate = avgScore != null && total > 0 ? Math.round((avgScore / total) * 100) : null;
  return { assigned: rows.length, submitted, graded: graded.length, avgScore, total, avgRate };
}

const dateTag = date => date?.slice(5, 10).replace("-", "/") || "—";

export function isLostQuestion(q) {
  return Number.isFinite(q.earned) && Number.isFinite(q.max) && q.earned < q.max;
}

// Review gestures are scoped to one open paper. No state survives closing it.
function bindSplitReview(modal, strip, bodies, divider, step) {
  function alignStrip() {
    if (!strip.clientWidth) return;
    const gap = parseFloat(getComputedStyle(strip).columnGap);
    const min = strip.clientWidth < 740 ? 50 : 56;
    const count = Math.max(1, Math.min(20, Math.floor((strip.clientWidth + gap) / (min + gap))));
    strip.style.setProperty("--tiles", count);
    const active = strip.querySelector('[aria-current="true"]');
    if (active) strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
  }
  const observer = new ResizeObserver(alignStrip);
  observer.observe(strip);
  modal.addEventListener("close", () => observer.disconnect(), { once: true });
  strip.addEventListener("wheel", e => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const start = strip.scrollLeft;
    strip.scrollLeft += e.deltaY;
    if (start !== strip.scrollLeft) e.preventDefault();
  }, { passive: false });

  let ratio = 50;
  function split(value) {
    ratio = Math.min(62, Math.max(38, Math.round(value)));
    bodies.style.setProperty("--left", ratio + "fr");
    bodies.style.setProperty("--right", (100 - ratio) + "fr");
    divider.setAttribute("aria-valuenow", String(ratio));
  }
  divider.addEventListener("pointerdown", e => {
    if (e.button !== 0 || !e.isPrimary) return;
    divider.setPointerCapture(e.pointerId);
  });
  divider.addEventListener("pointermove", e => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    const rect = bodies.getBoundingClientRect();
    split(100 * (e.clientX - rect.left - divider.offsetWidth / 2) / (rect.width - divider.offsetWidth));
  });
  divider.addEventListener("lostpointercapture", () => divider.blur());
  divider.addEventListener("dblclick", () => split(50));
  modal.addEventListener("keydown", e => {
    if (e.metaKey || e.altKey || e.ctrlKey || e.target.matches("input,select,textarea") || e.target.closest("dialog") !== modal ||
        !modal.classList.contains("split-review") || bodies.hidden) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const direction = e.key === "ArrowRight" ? 1 : -1;
    if (e.target === divider) split(ratio + direction);
    else step(direction);
  });
  return alignStrip;
}

// Only the stem's immediate image/text blocks participate. Render at intrinsic
// resolution, independent of pane width, screen density and answer visibility.
async function questionPng(stem) {
  const blocks = await Promise.all([...stem.children].map(async img => {
    if (img.tagName !== "IMG") return img;
    if (img.dataset.loading) await new Promise(resolve => img.addEventListener("assetready", resolve, { once: true }));
    if (!img.src) throw new Error("Missing image");
    if (/^https?:/.test(img.src) && new URL(img.src).origin !== location.origin) {
      // The private site may serve external images. Keep the visible image intact.
      const copy = new Image();
      copy.referrerPolicy = "no-referrer";
      copy.crossOrigin = "anonymous";
      copy.src = img.src;
      img = copy;
    }
    await img.decode();
    return img;
  }));
  if (!stem.isConnected) throw new Error("Question changed");
  const images = blocks.filter(b => b.tagName === "IMG");
  const width = Math.max(images.length === blocks.length ? 1 : 1600, ...images.map(i => i.naturalWidth));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const unit = Math.ceil(width / 40);
  const font = unit + 'px Arial, "PingFang SC", sans-serif';
  ctx.font = font;
  let y = 0;
  const draw = [];
  for (const b of blocks) {
    if (y) y += unit;
    if (b.tagName === "IMG") {
      const x = Math.floor((width - b.naturalWidth) / 2), top = y;
      draw.push(() => ctx.drawImage(b, x, top));
      y += b.naturalHeight;
    } else {
      function line(text) {
        const top = y + unit;
        draw.push(() => ctx.fillText(text, unit, top));
        y += Math.ceil(unit * 1.45);
      }
      for (const paragraph of b.textContent.trim().split("\n")) {
        let row = "";
        for (const c of paragraph) {
          if (ctx.measureText(row + c).width > width - 2 * unit) { line(row); row = ""; }
          row += c;
        }
        line(row);
      }
    }
  }
  // Stay within mobile canvas limits for unusually long scans.
  const scale = Math.min(1, 16384 / Math.max(width, y), Math.sqrt(16e6 / (width * y)));
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(y * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, y);
  ctx.fillStyle = "#162435";
  ctx.font = font;
  draw.forEach(fn => fn());
  try {
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png"));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function createStudio({ el, request, download, setup, localFiles, openPrivateSite, getPrivateSiteUrl, lock, mode, resolveImage, directGateway, revokeDevice }) {
  const btn = (text, onClick, attrs = {}) => el("button", { type: "button", text, onClick, ...attrs });
  const label = (cls, text) => el("span", { class: cls, text });
  const header = title => el("header", { class: "v-heading" }, [
    el("h1", { class: "v-title", text: title }),
  ]);
  const inputSearch = placeholder => {
    const input = el("input", { type: "search", placeholder, "aria-label": placeholder, autocomplete: "off" });
    const clear = el("button", {
      type: "button",
      class: "search-clear",
      "aria-label": "清除搜索",
      tabindex: "-1",
      onClick: e => {
        e.preventDefault();
        input.value = "";
        syncClear();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      },
    }, [vector("x", "M6 6l12 12M18 6 6 18")]);
    const wrap = el("label", { class: "search" }, [vector("mag", "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M16 16l5 5"), input, clear]);
    const syncClear = () => {
      const has = input.value.length > 0;
      wrap.classList.toggle("has-value", has);
      clear.tabIndex = has ? 0 : -1;
    };
    input.addEventListener("input", syncClear);
    return { input, wrap, syncClear };
  };
  const memory = { byPaper: false, query: "", expanded: new Set(), top: 0 };
  let dialog = null, liveReview = null, liveLibrary = null;
  const gradeStamp = rows => JSON.stringify(rows.map(r =>
    [r.studentUid, r.submitted, r.graded, r.score, r.total, r.submittedAt, r.gradedAt]).sort());
  const fresh = new Map();
  const gradeKey = r => JSON.stringify([r.studentUid, r.homeworkUid]);
  let picker = null;
  function renderNew() {
    const root = document.getElementById("app");
    let badge = root.querySelector(".new-grades");
    if (!fresh.size) {
      badge?.remove();
      picker?.close();
      return;
    }
    if (!badge) {
      badge = btn("", () => {
        picker = el("dialog", {class:"grade-picker studio", "aria-label":"新批作业"});
        const modal = picker;
        modal.addEventListener("close", () => {
          modal.remove();
          if (picker === modal) picker = null;
        });
        root.append(modal);
        renderNew();
        modal.showModal();
      }, {class:"new-grades", "aria-live":"polite"});
      root.append(badge);
    }
    badge.textContent = "新批 " + fresh.size + " 份 · 选卷";
    if (!picker) return;
    const top = picker.scrollTop;
    picker.replaceChildren(
      el("header", {}, [el("h2", {text:"新批作业"}), btn("关闭", () => picker.close())]),
      ...[...fresh.values()].reverse().map(row => btn("", () => {
        picker.close();
        void review(row);
      }, {class:"grade-choice"}))
    );
    [...fresh.values()].reverse().forEach((row,i) => {
      picker.children[i+1].append(
        el("span", {}, [el("b", {text:row.student+" · "+row.name}),
          el("small", {text:dateTag(row.date)+" 布置"+(row.gradedAt ? " · "+row.gradedAt.slice(5,16)+" 批改" : "")})]),
        el("strong", {text:row.score+" / "+row.total}));
    });
    picker.scrollTop = top;
  }
  function noteGrades(previous, next) {
    if (!previous?.homeworks || !next?.homeworks) return;
    const old = new Map(previous.homeworks.map(r=>[gradeKey(r),r]));
    const live = new Set();
    for (const row of next.homeworks) {
      if (!row.graded || !scored(row) || !row.homeworkUid || row.isOfflinePrivate) continue;
      const key = gradeKey(row);
      live.add(key);
      const before = old.get(key);
      if (!before?.graded || row.score !== before.score || row.total !== before.total ||
          (before.gradedAt && row.gradedAt > before.gradedAt) || fresh.has(key)) fresh.set(key,row);
    }
    for (const key of fresh.keys()) if (!live.has(key)) fresh.delete(key);
    renderNew();
  }
  function viewed(row) {
    const key = gradeKey(row);
    if (fresh.has(key) && gradeStamp([fresh.get(key)]) === gradeStamp([row])) {
      fresh.delete(key);
      renderNew();
    }
  }
  function observe(modal, group, isClass, apply) {
    const first = group[0];
    if (first.mockUid || first.isOfflinePrivate) return;
    liveReview = { modal, uid:first.homeworkUid, student:isClass ? null : first.studentUid,
      stamp:gradeStamp(group), apply };
  }

  async function syncReview(dataset) {
    const view = liveReview;
    if (!view || dialog !== view.modal || !dialog.open || !dataset) return;
    const rows = dataset.homeworks.filter(r => r.homeworkUid === view.uid &&
      (!view.student || r.studentUid === view.student) && !r.isOfflinePrivate);
    if (!rows.length || gradeStamp(rows) === view.stamp) return;
    const fresh = view.student
      ? await request("paper", {kind:"homework", student:view.student, paper:view.uid})
      : await request("class-paper", {kind:"homework", paper:view.uid});
    if (view !== liveReview || !dialog?.open) return;
    if (!Array.isArray(fresh?.questions) || (view.student && rows[0].graded &&
        (!fresh.graded || fresh.score !== rows[0].score || fresh.total !== rows[0].total))) {
      throw new Error("stale_paper");
    }
    const dialogTop = dialog.scrollTop;
    const scrollAreas = ".v-canvas,.question-strip,.page-window,.paper-sheet,.lecture-bodies,.review-work";
    const scroll = [...dialog.querySelectorAll(scrollAreas)]
      .map(e => [e.scrollLeft,e.scrollTop]);
    const restore = view.apply(fresh, rows);
    view.stamp = gradeStamp(rows);
    if (restore === false) return;
    dialog.scrollTop = dialogTop;
    dialog.querySelectorAll(scrollAreas)
      .forEach((e,i) => { if (scroll[i]) e.scrollTo(...scroll[i]); });
  }

  function settings(root) {
    const current = normalizeTheme(document.documentElement.dataset.theme);
    const choices = THEMES.map(theme => {
      const sample = el("span", { class: "sy-swatch", "aria-hidden": "true" });
      sample.style.backgroundColor = theme.themeColor;
      sample.style.backgroundImage = `url("${new URL(`../kit/art/${theme.id}/header.webp`, import.meta.url)}")`;
      return el("button", {
        type: "button",
        "data-choice": theme.id,
        "aria-pressed": String(current === theme.id),
        onClick: () => setTheme(theme.id),
      }, [
        sample,
        el("strong", {}, [theme.label, vector("tick", "m4 13 5 5L20 6")]),
        el("span", { class: "theme-sub", text: theme.sub }),
      ]);
    });
    const directInfo = directGateway?.isActive() ? directGateway.getInfo() : null;
    const privateUrl = getPrivateSiteUrl?.() || "";
    const connLabel = directInfo
      ? (directInfo.online ? `已连接本机工作台 · ${directInfo.label}` : `离线只读 · ${directInfo.label}`)
      : mode === "workspace" ? "当前教师 · 本地沙盒" : mode === "private"
        ? "个人私网直连"
        : mode === "local"
          ? "本机只读 · Run 沙盒"
          : mode === "sample"
            ? "样例 · Run 沙盒"
            : "公网只读壳 · 尚未认领设备";
    const actionRows = [
      el("div", { class: "settings-line" }, [
        label("settings-line-label", connLabel),
        directInfo
          ? btn("解除本机绑定", () => revokeDevice?.())
          : mode === "private" || mode === "workspace"
            ? btn("设备授权", setup)
            : label("settings-line-note", "请用 Mac 认领链接打开本页"),
      ]),
      !directInfo && mode === "workspace" ? el("div", { class: "settings-line" }, [
        label("settings-line-label", "本地数据"),
        btn("导入文件", localFiles),
      ]) : null,
      !directInfo ? el("div", { class: "settings-line" }, [
        label("settings-line-label", "会话安全"),
        btn("锁定", lock),
      ]) : null,
    ].filter(Boolean);
    const footerNotes = [
      label("settings-version", "苏悦 12F · v5.4.3"),
      directInfo ? label("settings-mode-tag", "免口令直连") : null,
    ].filter(Boolean);
    const panel = el("section", { class: "studio settings" }, [
      header("设置"),
      el("h2", { text: "外观" }),
      el("div", { class: "themegrid", role: "group", "aria-label": "外观主题" }, choices),
      el("h2", { class: "settings-subhead", text: "连接与设备" }),
      el("section", { class: "settings-actions" }, actionRows),
      el("footer", { class: "settings-footer" }, footerNotes),
    ]);
    root.replaceChildren(landscape(), panel);
  }

  function library(root, dataset, schedule, today, tabs) {
    if (liveLibrary?.root === root && liveLibrary.list.isConnected) {
      liveLibrary.refresh(dataset, schedule, today);
      return;
    }
    const seg = el("div", { class: "seg" });
    const list = el("div", { class: "people" });
    const { input, wrap, syncClear } = inputSearch("搜索学生、试卷、日期或已批状态");
    input.placeholder = "学生、试卷、日期或已批";
    input.value = memory.query;
    syncClear();
    let roster, rows;
    const times = new Map();
    function refresh(data, schedule, today) {
      roster = [...(data?.roster || [])];
      times.clear();
      for (const lesson of schedule.lessons) {
        if (lesson.date !== today) continue;
        for (const id of lesson.studentIds) {
          const name = schedule.students.find(s => s.id === id)?.name;
          if (!times.has(id) || times.get(id) > lesson.startTime) times.set(id, lesson.startTime);
          if (name && (!times.has(name) || times.get(name) > lesson.startTime)) times.set(name, lesson.startTime);
          if (name && !roster.some(s => s.studentUid === id || s.name === name)) roster.push({ studentUid: id, name });
        }
      }
      rows = [...(data?.homeworks || []), ...(data?.mocks || [])]
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      render();
    }

    function render() {
      const paper = memory.byPaper;
      const query = memory.query.toLowerCase().trim();
      const groups = new Map();
      for (const row of rows) {
        if (query && !matchesPaper(row, query)) continue;
        const uid = row.mockUid || row.homeworkUid;
        const key = paper
          ? (row.mockUid ? "m:" : "h:") + (uid || row.name)
          : "s:" + (row.studentUid || row.student);
        if (!groups.has(key)) groups.set(key, { key, rows: [] });
        groups.get(key).rows.push(row);
      }
      if (!paper) {
        for (const s of roster) {
          if (query && !s.name.toLowerCase().includes(query)) continue;
          if (!rows.some(r => r.student === s.name)) {
            const key = "s:" + (s.studentUid || s.name);
            groups.set(key, { key, rows: [], student: s });
          }
        }
      }
      const ordered = [...groups.values()].map(g => {
        const groupRows = paper ? g.rows : sortStudentRows(g.rows);
        const row = groupRows[0] || {};
        const student = g.student || roster.find(s => s.studentUid && s.studentUid === row.studentUid) || roster.find(s => s.name === row.student);
        const time = !paper && (times.get(row.studentUid || student?.studentUid) || times.get(row.student || student?.name));
        const isCohort = paper && groupRows.length >= 2 && Boolean(row.mockUid || row.homeworkUid);
        return { ...g, rows: groupRows, row, student, time, isCohort };
      });
      const activityKey = x => (paper
        ? String(x.row.date || x.student?.lastLesson || "")
        : (rowActivity(x.row) || String(x.student?.lastLesson || "")));
      ordered.sort((a, b) => (a.time || "99").localeCompare(b.time || "99") ||
        activityKey(b).localeCompare(activityKey(a)));
      list.className = paper ? "exams" : "people";
      list.replaceChildren();

      for (const [i, g] of ordered.entries()) {
        const { row: r, student: s, time, key, isCohort } = g;
        if (isCohort) {
          const stats = cohortStats(g.rows);
          const cname = cohortClassName(g.rows);
          const avgNode = stats.avgScore != null
            ? el("span", { class: "class-cohort-avg" }, [
              `${fmtNum(stats.avgScore)} / ${fmtNum(stats.total)}`,
              stats.avgRate != null ? el("small", { text: `${stats.avgRate}%` }) : null,
            ])
            : el("span", { class: "class-cohort-avg", text: "待批改" });
          const summary = el("summary", {}, [
            el("time", { text: dateTag(r.date) }),
            el("span", { class: "name" }, [
              el("span", { class: "class-cohort-head" }, [
                el("span", { class: "class-badge", text: cname }),
                el("b", { text: r.name || "未命名" }),
              ]),
              el("small", { text: [r.mockUid ? "班课模考" : "班课作业", `${stats.submitted}/${stats.assigned} 人已交`].join(" · ") }),
            ]),
            el("span", { class: "class-cohort-meta" }, [
              avgNode,
              el("span", { class: "class-cohort-sub", text: "全班均分" }),
            ]),
            arrow(),
          ]);
          const details = el("details", { open: memory.expanded.has(key) }, [summary]);
          function addCohortRows() {
            if (details.children.length > 1) return;
            for (const item of g.rows) {
              details.append(el("button", { class: "record", type: "button", onClick: () => review(item) }, [
                el("time", { text: dateTag(item.date) }),
                label("", item.student),
                label("", scored(item) ? `${item.score} / ${item.total ?? "—"}` : status(item)),
              ]));
            }
          }
          if (details.open) addCohortRows();
          details.addEventListener("toggle", () => {
            if (!details.isConnected) return;
            if (details.open) { memory.expanded.add(key); addCohortRows(); } else memory.expanded.delete(key);
          });
          const card = el("div", { class: "class-cohort-card", "data-class-paper": r.mockUid || r.homeworkUid }, [
            details,
            el("div", { class: "class-cohort-bar" }, [
              el("span", { class: "class-cohort-bar-hint", text: g.rows.map(x => x.student).join(" · ") }),
              btn("班课讲评", () => reviewClass(g), { class: "class-open-btn" }),
            ]),
          ]);
          list.append(card);
          continue;
        }

        const newerUnsub = !paper && scored(r)
          ? g.rows.find(item => item !== r && item.formal !== false && item.submitted === false
              && String(item.date || "") > String(r.date || ""))
          : null;
        const sub = paper
          ? [s?.system, r.mockUid ? "模考" : "作业"]
          : [s?.system, r.name, newerUnsub ? `${dateTag(newerUnsub.date)} 未交` : ""];
        const score = paper
          ? el("span", { class: "score" }, [
            String(g.rows.filter(t => t.submitted ?? scored(t)).length), el("small", { text: " / " + g.rows.length + " 已交" }),
          ])
          : scored(r)
            ? el("span", { class: "score" }, [String(r.score), el("small", { text: " / " + (r.total ?? "—") })])
            : label("score warm", status(g.rows[0]));
        const summary = el("summary", {}, [
          el("time", { class: time ? "today" : "", text: time || dateTag(r.date || s?.lastLesson) }),
          el("span", { class: "name" }, [
            el("b", { text: paper ? r.name || "未命名" : r.student || s?.name }),
            el("small", { text: sub.filter(Boolean).join(" · ") }),
          ]),
          paper ? null : trend(g.rows),
          score,
          arrow(),
        ]);
        const details = el("details", {
          class: !time && ordered[i - 1]?.time ? "split" : "",
          open: memory.expanded.has(key),
        }, [summary]);
        function addRows() {
          if (details.children.length > 1) return;
          for (const item of g.rows) {
            details.append(el("button", { class: "record", type: "button", onClick: () => review(item) }, [
              el("time", { text: dateTag(item.date) }),
              label("", paper ? item.student : (item.mockUid ? "模考" : "作业") + " · " + (item.name || "未命名")),
              label("", scored(item) ? "已批 " + item.score + " / " + (item.total ?? "—") : status(item)),
            ]));
          }
          if (!g.rows.length) details.append(label("no-record", "暂无记录"));
        }
        if (details.open) addRows();
        details.addEventListener("toggle", () => {
          if (!details.isConnected) return;
          if (details.open) { memory.expanded.add(key); addRows(); } else memory.expanded.delete(key);
        });
        list.append(details);
      }
      if (!ordered.length) list.append(el("div", { class: "empty", text: query ? "没有匹配的记录" : "暂无作业" }));
      if (!seg.childElementCount) seg.append(...["学生", "试卷"].map((title, i) => btn(title, () => {
        memory.byPaper = Boolean(i); render();
      })));
      Array.from(seg.children).forEach((node, i) => node.setAttribute("aria-pressed", String(paper === Boolean(i))));
      seg.style.setProperty("--index", Number(paper));
    }
    input.addEventListener("input", () => { memory.query = input.value; render(); });
    root.replaceChildren(landscape("alt"), tabs, el("section", { class: "studio library" }, [
      el("div", { class: "tools" }, [seg, wrap]), list,
    ]));
    liveLibrary = {root, list, refresh};
    refresh(dataset, schedule, today);
    root.scrollTop = memory.top;
    root.onscroll = () => { if (!root.hidden) memory.top = root.scrollTop; };
  }

  function close() {
    liveReview = null;
    if (dialog) { dialog.close(); dialog.remove(); dialog = null; }
  }

  function renderFallbackCard(canvas, { message, remark, needsPrivateSite, onRetry, onDownload }) {
    const actions = [];
    if (needsPrivateSite && !directGateway?.isActive() && (openPrivateSite || setup)) {
      const hasUrl = Boolean(getPrivateSiteUrl?.());
      actions.push(btn(hasUrl ? "打开个人私网" : "配置个人私网", () => {
        if (hasUrl && openPrivateSite) openPrivateSite("#homework");
        else if (setup) { close(); setup(); }
      }, { class: "private-cta-btn" }));
    }
    if (onRetry) actions.push(btn("重试", onRetry));
    if (onDownload) actions.push(btn("下载原卷", onDownload));
    canvas.append(el("div", { class: "no-questions" }, [
      label("", message),
      remark ? el("p", { text: remark }) : null,
      actions.length ? el("div", { class: "no-questions-actions" }, actions) : null,
    ]));
  }

  function resolveQuestionPage(item, pages) {
    const count = Array.isArray(pages) ? pages.length : 0;
    if (!item || !count) return null;
    const validZero = v => Number.isInteger(v) && v >= 0 && v < count ? v : null;
    const validOne = v => Number.isInteger(v) && v >= 1 && v <= count ? v - 1 : null;
    for (const k of ["page", "pageIndex", "answerCardIndex"]) {
      const idx = validZero(item[k]);
      if (idx !== null) return idx;
    }
    for (const k of ["answerPage", "pageNo", "pageNum"]) {
      const idx = validOne(item[k]);
      if (idx !== null) return idx;
    }
    if (Array.isArray(item.pages) && item.pages.length) {
      for (const entry of item.pages) {
        const idx = validZero(entry);
        if (idx !== null) return idx;
        if (typeof entry === "string") {
          const found = pages.indexOf(entry);
          if (found >= 0) return found;
        }
      }
    }
    const regionSources = [
      ...(Array.isArray(item.regions) ? item.regions : []),
      ...(Array.isArray(item.boxes) ? item.boxes : []),
      ...(Array.isArray(item.answerRegions) ? item.answerRegions : []),
      ...(item.box && typeof item.box === "object" ? [item.box] : []),
    ];
    for (const reg of regionSources) {
      const idx = resolveQuestionPage(reg, pages);
      if (idx !== null) return idx;
    }
    return null;
  }

  function applyResolvedSrc(img, src) {
    if (!src) return;
    img.dataset.loading = "true";
    const clearLoading = () => {
      delete img.dataset.loading;
      img.dispatchEvent(new Event("assetready"));
    };
    img.onload = clearLoading;
    const failed = () => {
      clearLoading();
      img.alt = "图片加载失败";
      img.closest(".response")?.classList.add("image-failed");
      const box = img.parentElement?.querySelector(".answer-box");
      if (box) box.hidden = true;
    };
    img.onerror = failed;
    if (resolveImage && !src.startsWith("data:") && !src.startsWith("blob:")) {
      const changed = img.dataset.rawSrc !== src;
      img.dataset.rawSrc = src;
      if (changed) img.removeAttribute("src");
      Promise.resolve(resolveImage(src)).then(resolved => {
        if (img.dataset.rawSrc !== src) return;
        if (resolved) img.src = resolved;
        else failed();
      }).catch(() => {
        if (img.dataset.rawSrc === src) failed();
      });
    } else {
      img.dataset.rawSrc = src;
      img.src = src;
    }
  }

  function renderContentBlocks(list, empty = "") {
    if (!list || !list.length) return empty ? [label("no-record", empty)] : [];
    return list.map(block => {
      if (!block.image) return el("p", { text: block.text });
      const img = el("img", { referrerpolicy: "no-referrer", alt: "试题图片" });
      applyResolvedSrc(img, block.image);
      return img;
    });
  }

  function copyPreview(stem, blob) {
    const host = stem.closest("dialog");
    const url = blob && URL.createObjectURL(blob);
    const preview = el("dialog", { class: "copy-preview", "aria-label": "原题图片" });
    const back = () => preview.close();
    const header = el("div", { class: "lecture-top" }, [
      btn("‹ 返回", back),
      label("", url ? "可长按或右键复制图片" : "无法合成，请逐图复制"),
      url ? el("a", { href: url, download: "原题.png", text: "保存图片" }) : null,
    ]);
    // Native copy/save remains available if clipboard access or canvas export is denied.
    const sheet = el("div", { class: "paper-sheet" },
      url ? [el("img", { src: url, alt: "原题" })] : [...stem.children].map(b => b.cloneNode(true)));
    preview.append(header, sheet);
    preview.addEventListener("close", () => {
      host.removeEventListener("close", back);
      if (url) URL.revokeObjectURL(url);
      preview.remove();
    }, { once: true });
    host.addEventListener("close", back, { once: true });
    host.append(preview);
    preview.showModal();
  }

  function copyControl(stem, target) {
    const button = btn("复制原题", copy, { class: "copy-stem", "aria-live": "polite" });
    let timer, touch, held = false;
    async function copy() {
      if (!stem.isConnected || button.disabled) return;
      clearTimeout(timer);
      button.disabled = true;
      const png = questionPng(stem);
      try {
        // WebKit needs write() in the gesture, before image decoding completes.
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": png })]);
        button.textContent = "已复制";
      } catch {
        const blob = await png.catch(() => null);
        if (!stem.isConnected) return;
        const pending = [...stem.querySelectorAll("img")].some(img => !img.naturalWidth);
        if (!blob && pending) button.textContent = "题图未就绪";
        else copyPreview(stem, blob);
      } finally {
        button.disabled = false;
        timer = setTimeout(() => { button.textContent = "复制原题"; }, 1800);
      }
    }
    target.addEventListener("contextmenu", e => {
      e.preventDefault();
      if (held) return;
      held = Boolean(touch);
      copy();
    });
    target.addEventListener("pointerdown", e => {
      held = false;
      touch = e.isPrimary && e.pointerType === "touch" ? e : null;
    });
    target.addEventListener("pointermove", e => {
      if (touch && Math.hypot(touch.clientX - e.clientX, touch.clientY - e.clientY) > 10) touch = null;
    });
    target.addEventListener("pointercancel", () => { touch = null; });
    target.addEventListener("pointerup", e => {
      // Release supplies touch activation even when iOS omits contextmenu.
      if (!held && touch && e.timeStamp - touch.timeStamp >= 480) { held = true; copy(); }
      touch = null;
    });
    target.addEventListener("click", e => {
      if (held && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    return button;
  }

  // Keep annotation coordinates in the source image's coordinate system.
  // The outer frame reserves the rotated footprint, including at non-unit zoom.
  function scanView(image, rotations, getKey, { overlay, onLayout, onZoom } = {}) {
    const layer = el("div", { class: "scan-layer" }, [image, overlay]);
    const frame = el("div", { class: "answer-frame" }, [layer]);
    const scale = label("page-scale", "");
    const rotate = btn("↻ 90°", () => turn(90), { class: "rotate-page", "aria-label": "顺时针旋转90度" });
    const reset = btn("复位", () => turn(0), { class: "reset-page", "aria-label": "旋转复位" });
    let zoom = 1;
    function layout() {
      const angle = rotations.get(getKey()) || 0;
      const ready = image.naturalWidth > 0 && !image.dataset.loading;
      rotate.disabled = !ready;
      reset.disabled = !angle || !ready;
      frame.dataset.rotation = String(angle);
      layer.classList.toggle("is-ready", ready);
      const ratio = image.naturalWidth / image.naturalHeight;
      const sideways = angle % 180 !== 0;
      const aspect = sideways ? 1 / ratio : ratio;
      frame.style.aspectRatio = ready ? String(aspect) : "";
      layer.style.width = ready && sideways ? ratio * 100 + "%" : "";
      layer.style.transform = ready ? "translate(-50%, -50%) rotate(" + angle + "deg)" : "";
      if (!ready) return;
      // Keep the start of an unmarked scan in view when its origin moves.
      if (!overlay || overlay.hidden) {
        const viewport = frame.closest(".crop-window,.review-work") || frame.closest(".page-window");
        if (viewport) {
          viewport.scrollLeft = angle === 90 || angle === 180 ? viewport.scrollWidth : 0;
          viewport.scrollTop = angle >= 180 ? viewport.scrollHeight : 0;
        }
      }
      onLayout?.(aspect);
    }
    function turn(delta) {
      const key = getKey();
      rotations.set(key, delta ? ((rotations.get(key) || 0) + delta) % 360 : 0);
      layout();
    }
    function resize(n) {
      zoom = Math.min(3, Math.max(0.5, n));
      frame.style.width = zoom * 100 + "%";
      const viewer = frame.closest(".page-window");
      if (viewer) viewer.dataset.zoomed = String(zoom > 1.01);
      scale.textContent = Math.round(zoom * 100) + "%";
      onZoom?.(zoom);
      layout();
    }
    image.addEventListener("assetready", layout);
    const turns = el("div", { class: "page-turns" }, [rotate, reset]);
    const controls = [btn("−", () => resize(zoom - 0.25), { "aria-label": "缩小" }),
      scale, btn("+", () => resize(zoom + 0.25), { "aria-label": "放大" }), turns];
    return { frame, controls, turns, resize, layout };
  }

  function cropViews(sheet, tools, rotations, prefix) {
    const images = sheet.querySelectorAll("img");
    const views = Array.from(images, (img, i) => {
      img.alt = "学生作答图";
      const slot = el("div", { class: "crop-window" });
      img.replaceWith(slot);
      const view = scanView(img, rotations, () => JSON.stringify([...prefix, i]));
      slot.append(view.frame);
      tools.append(el("div", { class: "page-tools" }, [
        images.length > 1 ? label("page-index", "图 " + (i + 1)) : null, ...view.controls,
      ]));
      view.resize(1);
      return view;
    });
    return () => views.forEach(v => v.resize(1));
  }

  async function review(row) {
    close();
    const kind = row.mockUid ? "mock" : "homework";
    const modal = el("dialog", { class: "lecture studio", "aria-label": "讲评" });
    dialog = modal;
    const canvas = el("div", { class: "v-canvas" });
    const heading = el("div", { class: "lecture-top" }, [
      btn("‹  返回", close, { class: "back" }),
      el("div", { class: "name" }, [el("b", { text: row.name || "讲评" }), el("small", { text: [row.student, row.date].filter(Boolean).join(" · ") })]),
      btn("投屏", e => {
        const active = modal.classList.toggle("projecting");
        e.currentTarget.textContent = active ? "退出投屏" : "投屏";
        e.currentTarget.setAttribute("aria-pressed", String(active));
      }, { class: "project", "aria-pressed": "false" }),
    ]);
    const score = label("result", scored(row) ? row.score + " / " + (row.total ?? "—") : status(row));
    const num = label("quantity", "读取中…");
    const intro = el("div", { class: "distribution" }, [score, num]);
    canvas.append(heading, intro);
    modal.append(landscape("alt"), canvas);
    document.getElementById("app").append(modal);
    modal.addEventListener("cancel", e => {
      e.preventDefault();
      if (modal.classList.contains("split-review")) cancelReview();
      else close();
    });
    modal.showModal();

    const fallback = (message, needsPrivateSite = false) => {
      num.textContent = "";
      renderFallbackCard(canvas, {
        message,
        remark: row.remark,
        needsPrivateSite,
        onRetry: row.isOfflinePrivate ? null : () => review(row),
        onDownload: row.isOfflinePrivate || !download ? null : () => download({ source: kind, kind: "qp", item: row }).catch(() => {}),
      });
    };
    if (row.isOfflinePrivate || String(row.mockUid || row.homeworkUid).startsWith("offline_")) {
      fallback("本地记录"); return;
    }
    let data;
    try {
      data = await request("paper", { kind, student: row.studentUid, paper: row.mockUid || row.homeworkUid });
    } catch (error) {
      if (dialog === modal) fallback(error.message, Boolean(error.needsPrivateSite));
      return;
    }
    if (dialog !== modal) return;
    if (!Array.isArray(data.questions) || !data.questions.length && !data.submitted) {
      fallback("暂无逐题数据"); return;
    }
    if (data.graded && row.graded && (data.score !== row.score || data.total !== row.total)) {
      fallback("成绩已变化，正在同步最新答卷"); return;
    }
    viewed(row);
    let whole, questions, pages, visible, current, page = null, zoom = 1;
    let lost = data.questions.some(isLostQuestion);
    const rotations = new Map();
    let solo = false, showKey = false, syncNotice = "", resetZoom;
    const strip = el("nav", { class: "question-strip", "aria-label": "题号" });
    const bodies = el("div", { class: "lecture-bodies" });
    const divider = el("div", {
      class: "review-divider", role: "separator", tabindex: "0", "aria-label": "分栏比例",
      "aria-orientation": "vertical", "aria-valuemin": 38, "aria-valuemax": 62, "aria-valuenow": 50,
    });
    const alignStrip = bindSplitReview(modal, strip, bodies, divider,
      delta => choose(visible[visible.indexOf(current) + delta]));
    const totalBtn = btn("全卷", () => filter(false), { class: "all" });
    const lostBtn = btn("失分", () => filter(true), { class: "lost" });
    const filters = el("div", { class: "review-filters", role: "group", "aria-label": "筛选题目" }, [totalBtn, lostBtn]);
    const back = btn("", () => solo ? toggleSolo() : close(), { class: "review-back back" });
    back.append(label("review-return", "‹ 返回"));
    const { input, wrap } = inputSearch("题号、来源卷、知识点");
    const controls = el("div", { class: "question-tools", hidden: true }, [wrap]);
    canvas.append(controls, strip, bodies);
    input.addEventListener("input", () => drawStrip());
    modal.addEventListener("keydown", e => {
      if (whole || e.target === input || e.target.closest("dialog") !== modal || e.key !== "/" || e.metaKey || e.altKey || e.ctrlKey) return;
      e.preventDefault();
      controls.hidden = false;
      input.focus();
    });
    function cancelReview() {
      if (solo) toggleSolo();
      else if (showKey) toggleKey();
      else if (!controls.hidden) {
        controls.hidden = true;
        input.value = "";
        input.dispatchEvent(new Event("input"));
      } else close();
    }

    function describe() {
      whole = !data.questions.length;
      pages = data.pages || [];
      questions = whole ? [{label:"整卷", student:[], tags:[], stem:[], solution:[]}] : data.questions;
      modal.classList.toggle("split-review", !whole);
      strip.hidden = whole;
      const value = !data.submitted ? "未交" : !data.graded ? "待批改" : "";
      const earned = fmtNum(data.score ?? row.score), maximum = fmtNum(data.total ?? row.total);
      score.textContent = value || earned + " / " + maximum;
      if (whole) {
        controls.hidden = true;
        num.textContent = "无分题记录 · 不能按总分判断失分题";
        canvas.prepend(heading);
        intro.replaceChildren(score, num);
      } else {
        heading.remove();
        back.append(score);
        if (!value) score.replaceChildren(earned, el("em", {text: " / "}), label("", maximum));
        totalBtn.replaceChildren("全卷", label("", questions.length));
        lostBtn.replaceChildren("失分", label("", questions.filter(isLostQuestion).length));
        intro.replaceChildren(back, filters);
      }
    }

    function updateBack() {
      back.title = solo ? "返回讲评" : "返回列表";
      back.setAttribute("aria-label", back.title + "，" + score.textContent);
      back.classList.toggle("is-zoomed", solo);
    }

    function toggleSolo() {
      solo = !solo;
      updateBack();
      bodies.classList.toggle("solo", solo);
      const work = bodies.querySelector(".review-work");
      work.setAttribute("aria-pressed", String(solo));
      work.setAttribute("aria-label", solo ? "恢复双栏" : "放大作答");
      if (!solo) resetZoom?.();
      centerBox();
    }

    function centerBox() {
      const box = bodies.querySelector(".answer-box:not([hidden])");
      const work = bodies.querySelector(".review-work");
      if (!box || !work) return;
      const rect = box.getBoundingClientRect(), frame = work.getBoundingClientRect();
      work.scrollBy(rect.left + rect.width / 2 - frame.left - frame.width / 2,
        rect.top + rect.height / 2 - frame.top - frame.height / 2);
    }

    function toggleKey() {
      showKey = !showKey;
      const left = bodies.querySelector(".original");
      const answer = left.querySelector(".answer-key");
      if (showKey && !answer.childElementCount) {
        answer.append(...renderContentBlocks(current.solution, "暂无标答"));
      }
      answer.hidden = !showKey;
      left.setAttribute("aria-pressed", String(showKey));
      left.setAttribute("aria-label", showKey ? "隐藏标答" : "显示标答");
      if (showKey) answer.scrollIntoView({block: "nearest"});
      else answer.parentElement.scrollTop = 0;
    }

    function drawBodies() {
      const q = current;
      resetZoom = null;
      const mappedPage = resolveQuestionPage(q, pages);
      const links = Array.isArray(q.locations) ? q.locations.filter(l => pages[l.page]) :
        (mappedPage != null ? [{page:mappedPage,proof:"sample"}] : []);
      const hasImage = q.student.some(b => b.image);
      const response = el("section", { class: "pane response" });
      const note = label("page-note", "");
      const locator = el("div", { class: "review-locator" }, [note]);
      let touchWork = false;
      const work = whole ? response : el("div", {
        class: "review-work", role: "button", tabindex: 0, "aria-pressed": String(solo),
        "aria-label": solo ? "恢复双栏" : "放大作答",
        onPointerDown: e => { touchWork = e.pointerType === "touch"; },
        onClick: e => {
          // On a phone even a white margin can be part of the scanned image.
          // Keep the enlarged view open until the explicit back action.
          if (solo && e.detail && (touchWork || e.target === work)) return;
          toggleSolo();
        },
        onKeyDown: e => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSolo(); }
        },
      });
      response.append(locator);
      if (!whole) response.append(work);
      if (syncNotice) {
        response.prepend(el("p", { class: "locator-help locator-notice", role: "status", text: syncNotice }));
      }
      const sheet = el("div", { class:"paper-sheet" }, renderContentBlocks(q.student));
      if (q.student.length) work.append(sheet);
      const cropTools = el("div", { class: "crop-tools" });
      if (hasImage) {
        locator.append(cropTools);
        resetZoom = cropViews(sheet, cropTools, rotations, [questions.indexOf(q), q.label]);
      }
      note.textContent = !data.submitted ? "未交" : hasImage ? "本问作答图" :
        !pages.length ? (q.student.length ? "文本作答" : "无原卷图") : whole ? "学生原卷" : "无明确关联";
      if (!links.length && !q.student.length && (!whole || !pages.length)) {
        response.classList.add("no-answer");
        work.append(el("p", {class:"locator-help", text: !data.submitted ? "未交" : pages.length
          ? "未找到这道小问的作答图或批注，可手选原卷页核对。" : "没有可查看的学生原卷图。"}));
      }
      if (pages.length) {
        const tools = el("div",{class:"page-tools"});
        const viewer = el("div", { class: "page-window" });
        const image = el("img", { alt: "手写答卷", referrerpolicy: "no-referrer" });
        const overlay = el("div",{class:"answer-box",hidden:true});
        const index = label("page-index", "");
        const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
        const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
        const select = el("select", {class:"answer-select", "aria-label":"手选原卷页",
          onChange:e => { if (e.target.value !== "") flip(Number(e.target.value)); }},
          [el("option", {value:"",text:"手选页"}), ...pages.map((_,i)=>el("option",{value:String(i),text:"第 "+(i+1)+" 页"}))]);
        const fit = btn("整页", () => { resize(1); overlay.hidden = true; }, {class:"fit-page"});
        const view = scanView(image, rotations, () => page, {overlay, onZoom: n => { zoom = n; }, onLayout(aspect) {
          if (!image.isConnected || whole) return;
          if (!overlay.hidden) { centerBox(); return; }
          // Fit unboxed pages in the split view. Zoom still uses the full width.
          viewer.style.setProperty("--scan-aspect", aspect);
          const stem = bodies.querySelector(".review-stem");
          if (stem && q.stem.length > 1 && q.stem.every(b => b.image) && image.naturalWidth >= image.naturalHeight &&
              links.some(l => l.page === page)) {
            stem.style.setProperty("--scan-aspect", image.naturalWidth / image.naturalHeight);
            stem.style.aspectRatio = "var(--scan-aspect)";
          }
        }});
        const { frame, resize } = view;
        const resetCrops = resetZoom;
        resetZoom = () => { resize(1); resetCrops?.(); };
        const toCrop = btn("返回小问图", () => {
          page = null;
          zoom = 1;
          drawBodies();
        }, { class: "to-crop", hidden: true });
        function flip(n, hit = null) {
          page = Math.max(0, Math.min(n, pages.length - 1));
          select.value = String(page);
          viewer.hidden = false;
          if (hasImage) {
            sheet.hidden = cropTools.hidden = true;
            toCrop.hidden = false;
          }
          work.querySelector(".locator-help:not(.locator-notice)")?.remove();
          if (!whole) {
            work.scrollTo(0, 0);
            viewer.style.removeProperty("--scan-aspect");
            const stem = bodies.querySelector(".review-stem");
            stem?.style.removeProperty("--scan-aspect");
            stem?.style.removeProperty("aspect-ratio");
          }
          tools.hidden = false;
          image.dataset.page = String(page);
          viewer.dataset.page = String(page + 1);
          applyResolvedSrc(image, pages[page]);
          view.layout();
          prev.disabled = page === 0; next.disabled = page === pages.length - 1;
          index.textContent = "第 " + (page+1) + " / " + pages.length + " 页";
          const link = links.find(l=>l.page===page);
          // Keep manual/candidate status visible even after zooming back out.
          response.classList.toggle("manual-page", !link || Boolean(hit));
          const box = hit?.box || link?.box;
          const valid = Array.isArray(box) && box.length===4 && box.every(x=>Number.isFinite(x) && x>=0 && x<=1)
            && box[0]+box[2]<=1 && box[1]+box[3]<=1 && box[2]>0 && box[3]>0;
          overlay.hidden = !valid;
          if (valid) {
            ["left","top","width","height"].forEach((k,i)=>overlay.style[k]=100*box[i]+"%");
          }
          const spanSuffix = links.length > 1 ? " · 共 " + links.length + " 页" : "";
          note.textContent = hit ? (valid ? "题号 "+hit.label+" · 仅定位题号" : "候选页 · 请核对") :
            link?.proof==="sample" ? "已定位" : link ? ((valid ? "作答区域" : "关联原页") + spanSuffix) :
              hasImage ? "本问作答图 · 原卷整页" : "手选原页";
          note.classList.toggle("is-located", Boolean(link || valid));
          for (const b of shortcuts.querySelectorAll("[data-page]")) b.setAttribute("aria-pressed", String(Number(b.dataset.page)===page));
        }
        const shortcuts = el("div",{class:"page-links"},[
          ...links.map(link => btn("关联第 "+(link.page+1)+" 页",()=>flip(link.page),{"data-page":link.page})),
          ...(q.candidates || []).map(i=>btn("候选第 "+(i+1)+" 页",()=>flip(i,{box:null}),{"data-page":i})),
          hasImage && !links.length ? btn("查看原卷整页", () => flip(0), { class: "open-full-page" }) : null,
          select, hasImage ? toCrop : null,
        ]);
        viewer.append(frame);
        view.turns.append(fit);
        tools.append(prev, index, next, ...view.controls);
        locator.append(shortcuts, tools);
        work.append(viewer);
        if (!links.length && data.submission && kind==="homework") {
          const ocr = el("div",{class:"page-links ocr-results", role:"status"});
          locator.insertBefore(ocr, tools);
          const find = btn("本机识别题号", async () => {
            const version = data.submission;
            find.disabled=true;
            find.textContent="本机识别中…";
            try {
              const result = await request("answer-map",{kind,student:row.studentUid,paper:row.homeworkUid,submission:version});
              if (modal!==dialog || !ocr.isConnected || version!==data.submission || result.submission!==version) return;
              const hits = result.hits.filter(h => pages[h.page] && (whole || h.label===q.label ||
                h.label===String(q.group)));
              ocr.replaceChildren(label("",hits.length ? "题号候选 · 不代表失分" : "未识别到可靠题号，请手选页"),
                ...hits.map(h=>btn(h.label+" · 第 "+(h.page+1)+" 页",()=>flip(h.page,h))));
            } catch (err) {
              if (modal!==dialog || !ocr.isConnected || version!==data.submission) return;
              if (err?.code === "stale_submission") {
                ocr.replaceChildren(label("", "答卷已重传，旧定位已失效，请重新打开查看最新原卷"));
              } else {
                find.disabled=false;
                find.textContent="识别未完成 · 重试";
              }
            }
          });
          ocr.append(find);
        }
        if (page != null || (links.length && !hasImage) || whole) flip(page ?? links[0]?.page ?? 0);
        else { viewer.hidden = true; tools.hidden = true; }
        resize(zoom);
      }
      if (q.remark) work.append(el("p", { class: "remark", text: q.remark }));
      bodies.classList.toggle("whole", whole);
      bodies.classList.toggle("solo", solo);
      if (whole) {
        bodies.replaceChildren(response);
        return;
      }
      const stem = el("div", { class: "review-stem" }, renderContentBlocks(q.stem, "暂无题干"));
      if (q.stem.length && q.stem.every(b => b.image)) {
        // A multipart stem is one stack. Scale the strips together, including their gaps.
        const images = [...stem.querySelectorAll("img")];
        stem.addEventListener("load", () => {
          if (!images.every(img => img.naturalWidth)) return;
          const height = images.reduce((sum, img) => sum + img.naturalHeight / img.naturalWidth, 0);
          stem.style.setProperty("--stem-aspect", 1 / (height + .05 * (images.length - 1)));
        }, true);
      }
      const answer = el("div", { class: "answer-key", hidden: !showKey });
      answer.addEventListener("load", () => {
        if (!answer.hidden && answer.isConnected && !solo) answer.scrollIntoView({block:"nearest"});
      }, true);
      if (showKey) answer.append(...renderContentBlocks(q.solution, "暂无标答"));
      const original = el("button", {
        type: "button", class: "pane original", onClick: toggleKey, "aria-pressed": String(showKey),
        "aria-label": showKey ? "隐藏标答" : "显示标答",
      }, [el("div", { class: "paper-sheet" }, [stem, answer])]);
      intro.querySelector(".copy-stem")?.remove();
      if (q.stem.length) filters.before(copyControl(stem, original));
      bodies.replaceChildren(original, divider, response);
    }

    function filter(onlyLost) {
      if (lost === onlyLost) return;
      lost = onlyLost;
      drawStrip();
    }

    function resetQuestion() {
      showKey = false;
      page = null;
      zoom = 1;
    }

    function choose(q) {
      if (!q || current === q) return;
      syncNotice = "";
      current = q;
      resetQuestion();
      drawStrip();
    }

    function drawStrip() {
      updateBack();
      if (whole) {
        current = questions[0];
        strip.replaceChildren();
        bodies.hidden = false;
        drawBodies();
        return;
      }
      const term = input.value.trim().toLowerCase();
      visible = questions.filter(q => (!lost || isLostQuestion(q)) && (!term ||
        [q.label, q.label.replace(/[()]/g, ""), q.source, ...q.tags].some(v => String(v).toLowerCase().includes(term))));
      totalBtn.setAttribute("aria-pressed", String(!lost));
      lostBtn.setAttribute("aria-pressed", String(lost));
      const focused = document.activeElement;
      const focusTile = strip.contains(focused);
      strip.replaceChildren();
      bodies.hidden = !visible.length;
      if (!visible.length) {
        intro.querySelector(".copy-stem")?.remove();
        strip.append(label("no-record", term ? "没有匹配的小问" :
          data.graded && questions.every(q=>q.earned!=null && q.max!=null) ? "全卷无失分" : "暂无可核实的失分记录"));
        return;
      }
      if (!visible.includes(current)) {
        const from = questions.indexOf(current);
        current = questions.slice(from + 1).find(q => visible.includes(q)) || visible[0];
        resetQuestion();
      }
      for (const q of visible) {
        strip.append(el("button", {
          class: isLostQuestion(q) ? "miss" : "", type: "button", "aria-pressed": String(q === current),
          "aria-current": String(q === current), title: [q.label, q.source, ...q.tags].filter(Boolean).join(" · "),
          onClick: () => choose(q),
        }, [
          el("b", { text: q.label }), el("small", { text: fmtNum(q.earned) + "/" + fmtNum(q.max) }),
        ]));
      }
      drawBodies();
      alignStrip();
      if (focusTile || !modal.contains(document.activeElement)) {
        const selector = focused.matches(".original") ? ".original" : focused.matches(".review-work") ? ".review-work" : '[aria-current="true"]';
        modal.querySelector(selector)?.focus({preventScroll:true});
      }
    }
    observe(modal, [row], false, (fresh, rows) => {
      const replaced = fresh.submission !== data.submission || whole !== !fresh.questions.length;
      if (replaced) rotations.clear();
      data = fresh;
      row = rows[0];
      describe();
      const previous = current?.label;
      current = questions.find(q => q.label === previous);
      if (replaced || !current) {
        solo = false;
        resetQuestion();
        syncNotice = replaced ? "答卷版本已更新，已重置原卷定位" : "";
      }
      if (lost && !questions.some(isLostQuestion)) lost = false;
      drawStrip();
      return !replaced && current?.label === previous;
    });
    describe();
    drawStrip();
  }

  async function reviewClass(group) {
    close();
    const firstRow = group.rows[0] || {};
    const kind = firstRow.mockUid ? "mock" : "homework";
    const paperId = firstRow.mockUid || firstRow.homeworkUid;
    const cname = cohortClassName(group.rows);
    const stats0 = cohortStats(group.rows);

    const modal = el("dialog", { class: "lecture studio is-class-lecture", "aria-label": "班课逐题讲评" });
    dialog = modal;
    const canvas = el("div", { class: "v-canvas" });
    const heading = el("div", { class: "lecture-top" }, [
      btn("‹  返回", close, { class: "back" }),
      el("div", { class: "name" }, [
        el("b", { text: firstRow.name || "班课讲评" }),
        el("small", { text: [cname, firstRow.date].filter(Boolean).join(" · ") }),
      ]),
      btn("投屏", e => {
        const active = modal.classList.toggle("projecting");
        e.currentTarget.textContent = active ? "退出投屏" : "投屏";
        e.currentTarget.setAttribute("aria-pressed", String(active));
      }, { class: "project", "aria-pressed": "false" }),
    ]);
    const score = label("result", stats0.avgScore != null ? `均分 ${fmtNum(stats0.avgScore)} / ${fmtNum(stats0.total)}` : "班课统计");
    const num = label("quantity", "聚合全班逐题正确率中…");
    const intro = el("div", { class: "distribution" }, [score, num]);
    canvas.append(heading, intro);
    modal.append(landscape("alt"), canvas);
    document.getElementById("app").append(modal);
    modal.addEventListener("cancel", e => { e.preventDefault(); close(); });
    modal.showModal();

    let data;
    try {
      data = await request("class-paper", { kind, paper: paperId });
    } catch (error) {
      if (dialog === modal) {
        num.textContent = "";
        renderFallbackCard(canvas, {
          message: error.message,
          needsPrivateSite: Boolean(error.needsPrivateSite),
          onRetry: () => reviewClass(group),
          onDownload: !download ? null : () => download({ source: kind, kind: "qp", item: firstRow }).catch(() => {}),
        });
      }
      return;
    }
    if (dialog !== modal) return;
    if (!data?.questions?.length) {
      num.textContent = "";
      renderFallbackCard(canvas, { message: "暂无逐题统计数据", onRetry: () => reviewClass(group) });
      return;
    }

    let studentsByUid, questions;
    function applyClass() {
      studentsByUid = new Map((data.students || []).map(s => [s.studentUid, s]));
      questions = data.questions;
      score.textContent = data.avgScore != null
        ? `均分 ${fmtNum(data.avgScore)} / ${fmtNum(data.totalScore)}${data.avgRate != null ? ` · ${Math.round(data.avgRate)}%` : ""}`
        : "待批改";
      num.textContent = `${data.className || cname} · 实交 ${data.submittedCount}/${data.assignedCount} 人 · ${data.count} 道大题 · ${questions.length} 个小问`;

    }
    applyClass();
    let current = questions[0];
    let sortByHard = false;
    let onlyHard = false;
    let selectedUid = data.students?.find(s => s.submitted)?.studentUid || data.students?.[0]?.studentUid || "";
    let lastStudentUid = selectedUid;
    const rotations = new Map();
    let page = 0;
    let zoom = 1;

    const sortSeg = el("div", { class: "seg sort-seg", role: "group", "aria-label": "题目排序" });
    const hardFilter = btn("易错题", () => { onlyHard = !onlyHard; drawStrip(); }, { "aria-pressed": "false", class: "lost" });
    const { input, wrap } = inputSearch("题号、来源卷、知识点");
    const controls = el("div", { class: "question-tools" }, [sortSeg, hardFilter, wrap]);
    const strip = el("div", { class: "question-strip is-class-strip" });
    const source = el("div", { class: "question-meta" });
    const switcher = el("div", { class: "student-switcher", role: "tablist", "aria-label": "切换学生作答" });
    const bodies = el("div", { class: "lecture-bodies" });
    const answer = el("details", { class: "answer-key" });
    canvas.append(controls, strip, source, switcher, bodies);
    input.addEventListener("input", drawStrip);

    function drawSortSeg() {
      sortSeg.replaceChildren(...[
        ["原题序", false],
        ["按最易错", true],
      ].map(([title, val]) => btn(title, () => {
        sortByHard = val;
        drawSortSeg();
        drawStrip();
      }, { "aria-pressed": String(sortByHard === val), "data-sort": val ? "hardest" : "order" })));
    }

    function drawBodies() {
      const q = current;
      const attempts = q.attempts || [];
      let attempt = attempts.find(a => a.studentUid === selectedUid) || attempts[0];
      if (attempt) selectedUid = attempt.studentUid;
      const stu = studentsByUid.get(selectedUid) || {};
      const pages = stu.pages || [];
      const mappedPage = resolveQuestionPage(attempt, pages);
      const links = Array.isArray(attempt?.locations) ? attempt.locations : (mappedPage != null ? [{page: mappedPage, proof: "sample"}] : []);
      const defaultPage = links[0]?.page ?? mappedPage;
      if (selectedUid !== lastStudentUid) {
        lastStudentUid = selectedUid;
        page = defaultPage ?? 0;
        zoom = 1;
      } else if (defaultPage != null) {
        page = defaultPage;
      } else if (page >= pages.length) {
        page = 0;
      }

      const rateText = q.avgRate != null ? `得分率 ${Math.round(q.avgRate)}%` : "待批改";
      const avgText = q.avgEarned != null ? `均分 ${fmtNum(q.avgEarned)}/${fmtNum(q.max)}` : "";
      const fullText = q.gradedCount ? `${q.fullScoreCount}/${q.gradedCount} 满分` : `实交 ${q.submittedCount}/${data.assignedCount}`;
      const pill = el("span", {
        class: `class-q-pill ${rateTier(q.avgRate)}`,
        text: [rateText, avgText, fullText].filter(Boolean).join(" · "),
      });
      source.replaceChildren(
        label("number", q.label),
        pill,
        label("", [q.source, ...q.tags].filter(Boolean).join(" · ")),
      );

      // Per-question student score & answer switcher strip
      switcher.replaceChildren(...attempts.map(a => {
        const cls = !a.submitted ? "is-unsub"
          : !a.graded || a.earned == null ? "is-unsub"
            : a.earned >= a.max ? "is-full"
              : a.earned === 0 ? "is-zero" : "is-partial";
        const scTxt = !a.submitted ? "未交"
          : !a.graded || a.earned == null ? "待批"
            : `${fmtNum(a.earned)}/${fmtNum(a.max)}`;
        return el("button", {
          type: "button",
          role: "tab",
          class: `student-chip ${cls}`,
          "data-student-uid": a.studentUid,
          "aria-pressed": String(a.studentUid === selectedUid),
          onClick: () => {
            selectedUid = a.studentUid;
            const nextStu = studentsByUid.get(selectedUid) || {};
            const nextLinks = Array.isArray(a.locations) ? a.locations : [];
            const nextPage = nextLinks[0]?.page ?? resolveQuestionPage(a, nextStu.pages || []);
            page = nextPage ?? 0;
            zoom = 1;
            drawBodies();
          },
        }, [
          el("strong", { text: a.student }),
          el("em", { text: scTxt }),
        ]);
      }));

      answer.open = false;
      answer.replaceChildren(el("summary", { text: "标答" }), el("div", { class: "paper-sheet" }, renderContentBlocks(q.solution, "暂无标答")));
      const stem = el("div", { class: "paper-sheet" }, renderContentBlocks(q.stem, "暂无题干"));
      const original = el("section", { class: "pane original" }, [
        el("div", { class: "pane-head" }, [el("h3", { text: "原题" }), q.stem.length ? copyControl(stem, stem) : null]),
        stem,
        answer,
      ]);

      const stuHeader = attempt
        ? `${attempt.student} 作答 · ${!attempt.submitted ? "未交" : attempt.earned != null ? `${fmtNum(attempt.earned)} / ${fmtNum(attempt.max)}` : "待批改"}`
        : "学生作答";
      const response = el("section", { class: "pane response" });
      const note = label("page-note", links.some(l => l.page === page) ? "已定位" : "手动翻页");
      const toolbarLeft = el("div", { class: "response-toolbar-left" }, [
        el("h3", { text: stuHeader }),
        attempt?.submitted && pages.length ? note : null,
      ]);
      const toolbar = el("div", { class: "response-toolbar" }, [toolbarLeft]);
      response.append(toolbar);

      if (!attempt?.submitted) {
        response.append(el("div", { class: "paper-sheet" }, [label("no-record", `${attempt?.student || "该生"} 未提交本次作答`)]));
      } else {
        if (attempt.studentBlocks?.length || !pages.length) {
          const sheet = el("div", { class: "paper-sheet" }, renderContentBlocks(attempt.studentBlocks, "暂无文字作答"));
          const cropTools = el("div", { class: "crop-tools" });
          cropViews(sheet, cropTools, rotations, [selectedUid, q.index, q.label]);
          response.append(cropTools, sheet);
        }
        if (pages.length) {
          const viewer = el("div", { class: "page-window" });
          const image = el("img", { alt: `${attempt.student} 手写答卷`, referrerpolicy: "no-referrer" });
          const overlay = el("div", { class: "answer-box", hidden: true });
          const view = scanView(image, rotations, () => JSON.stringify([selectedUid, page]), {
            overlay, onZoom: n => { zoom = n; },
          });
          const index = label("page-index", "");
          const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
          const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
          function flip(n) {
            page = Math.max(0, Math.min(n, pages.length - 1));
            image.dataset.page = String(page);
            applyResolvedSrc(image, pages[page]);
            view.layout();
            prev.disabled = page === 0;
            next.disabled = page === pages.length - 1;
            index.textContent = `第 ${page + 1} / ${pages.length} 页`;
            const link = links.find(l => l.page === page);
            const box = link?.box;
            const valid = Array.isArray(box) && box.length === 4 && box.every(x => Number.isFinite(x) && x >= 0 && x <= 1)
              && box[0] + box[2] <= 1 && box[1] + box[3] <= 1 && box[2] > 0 && box[3] > 0;
            overlay.hidden = !valid;
            if (valid) {
              ["left", "top", "width", "height"].forEach((k, i) => overlay.style[k] = 100 * box[i] + "%");
            }
            note.textContent = link ? (valid ? "作答区域" : "已定位") : "手动翻页";
            note.classList.toggle("is-located", Boolean(link || valid));
            viewer.dataset.page = String(page + 1);
          }
          viewer.append(view.frame);
          toolbar.append(el("div", { class: "page-tools" }, [
            prev, index, next,
            el("span", { class: "page-tools-sep", "aria-hidden": "true" }),
            ...view.controls,
          ]));
          if (links.length > 1) {
            response.append(el("div", { class: "page-links" },
              links.map(l => btn("关联第 " + (l.page + 1) + " 页", () => flip(l.page), { "data-page": l.page }))));
          }
          response.append(viewer);
          flip(page); view.resize(zoom);
        }
        if (attempt.remark) response.append(el("p", { class: "remark", text: attempt.remark }));
      }

      bodies.replaceChildren(original, response);
    }

    function drawStrip() {
      const term = input.value.trim().toLowerCase();
      const isHard = q => q.avgRate != null && q.avgRate < 70;
      let visible = questions.filter(q => (!onlyHard || isHard(q)) &&
        [q.label, q.label.replace(/[()]/g, ""), q.source, ...q.tags].some(v => String(v).toLowerCase().includes(term)));
      if (sortByHard) {
        visible = [...visible].sort((a, b) => (a.avgRate ?? 999) - (b.avgRate ?? 999) || (a.index - b.index));
      } else {
        visible = [...visible].sort((a, b) => a.index - b.index);
      }
      hardFilter.setAttribute("aria-pressed", String(onlyHard));
      strip.replaceChildren();
      for (const node of [source, switcher, bodies]) node.hidden = !visible.length;
      if (!visible.length) { strip.append(label("no-record", "没有匹配的小问")); return; }
      if (!visible.includes(current)) current = visible[0];
      for (const q of visible) {
        const tier = rateTier(q.avgRate);
        const pct = q.avgRate != null ? `${Math.round(q.avgRate)}%` : "—";
        const fullTxt = q.gradedCount ? `${q.fullScoreCount}/${q.gradedCount} 满分` : "待批";
        strip.append(el("button", {
          class: tier,
          type: "button",
          "data-rate": q.avgRate != null ? String(Math.round(q.avgRate)) : "",
          "aria-pressed": String(q === current),
          onClick: () => { current = q; drawStrip(); },
        }, [
          el("b", { text: q.label }),
          el("small", { text: pct }),
          el("span", { class: "full-tag", text: fullTxt }),
        ]));
      }
      drawBodies();
    }

    observe(modal, group.rows, true, fresh => {
      rotations.clear();
      data = fresh;
      applyClass();
      current = questions.find(q => q.label === current.label) || questions[0];
      const opened = answer.open;
      drawStrip();
      answer.open = opened;
    });
    drawSortSeg();
    drawStrip();
  }

  return {
    settings, library, review, reviewClass, syncReview, noteGrades,
    clear: () => {
      picker?.close(); fresh.clear(); document.querySelector(".new-grades")?.remove();
      close(); liveLibrary = null; memory.expanded.clear(); memory.query = ""; memory.top = 0; memory.byPaper = false;
    },
  };
}
