/* suyue-shell-v5.2.4 */
import { sparkline, updateDial } from "../kit/dial.js?v=5.2.4";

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

export function createStudio({ el, request, download, setup, localFiles, openPrivateSite, getPrivateSiteUrl, lock, mode, resolveImage, directGateway, revokeDevice }) {
  const btn = (text, onClick, attrs = {}) => el("button", { type: "button", text, onClick, ...attrs });
  const label = (cls, text) => el("span", { class: cls, text });
  const header = title => el("header", { class: "v-heading" }, [
    el("small", { text: "苏悦 12F" }), el("h1", { class: "v-title", text: title }),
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
  let dialog = null;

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
      label("settings-version", "苏悦 12F · v5.2.4"),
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
    const seg = el("div", { class: "seg" });
    const list = el("div", { class: "people" });
    const { input, wrap, syncClear } = inputSearch("搜索学生、试卷、日期或已批状态");
    input.placeholder = "学生、试卷、日期或已批";
    input.value = memory.query;
    syncClear();
    const roster = [...(dataset?.roster || [])];
    const times = new Map();
    for (const lesson of schedule.lessons) {
      if (lesson.date !== today) continue;
      for (const id of lesson.studentIds) {
        const name = schedule.students.find(s => s.id === id)?.name;
        if (!times.has(id) || times.get(id) > lesson.startTime) times.set(id, lesson.startTime);
        if (name && (!times.has(name) || times.get(name) > lesson.startTime)) times.set(name, lesson.startTime);
        if (name && !roster.some(s => s.studentUid === id || s.name === name)) roster.push({ studentUid: id, name });
      }
    }
    const rows = [...(dataset?.homeworks || []), ...(dataset?.mocks || [])]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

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
        const row = g.rows[0] || {};
        const student = g.student || roster.find(s => s.studentUid && s.studentUid === row.studentUid) || roster.find(s => s.name === row.student);
        const time = !paper && (times.get(row.studentUid || student?.studentUid) || times.get(row.student || student?.name));
        const isCohort = paper && g.rows.length >= 2 && Boolean(row.mockUid || row.homeworkUid);
        return { ...g, row, student, time, isCohort };
      });
      ordered.sort((a, b) => (a.time || "99").localeCompare(b.time || "99") ||
        String(b.row.date || b.student?.lastLesson || "").localeCompare(a.row.date || a.student?.lastLesson || ""));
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

        const sub = paper ? [s?.system, r.mockUid ? "模考" : "作业"] : [s?.system, r.name];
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
    render();
    root.scrollTop = memory.top;
    root.onscroll = () => { if (!root.hidden) memory.top = root.scrollTop; };
  }

  function close() {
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
    const clearLoading = () => { delete img.dataset.loading; };
    img.onload = clearLoading;
    img.onerror = () => { clearLoading(); img.alt = "图片加载失败"; };
    if (resolveImage && !src.startsWith("data:") && !src.startsWith("blob:")) {
      const changed = img.dataset.rawSrc !== src;
      img.dataset.rawSrc = src;
      if (changed) img.removeAttribute("src");
      Promise.resolve(resolveImage(src)).then(resolved => {
        if (img.dataset.rawSrc === src && resolved) img.src = resolved;
      }).catch(() => {
        if (img.dataset.rawSrc === src) { clearLoading(); img.alt = "图片加载失败"; }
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
      const img = el("img", { referrerpolicy: "no-referrer", alt: "试题图片", onError: e => { e.target.alt = "图片加载失败"; } });
      applyResolvedSrc(img, block.image);
      return img;
    });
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
    modal.addEventListener("cancel", e => { e.preventDefault(); close(); });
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
    if (!data.questions.length) { fallback("暂无逐题数据"); return; }
    const { questions, pages } = data;
    score.textContent = !data.submitted ? "未交" : !data.graded ? "待批改" :
      (data.score ?? row.score ?? "—") + " / " + (data.total ?? row.total ?? "—");
    num.textContent = data.count + " 道大题 · " + questions.length + " 个小问";
    let current = questions[0], lost = false, page = resolveQuestionPage(current, pages) ?? 0, zoom = 1;
    const strip = el("div", { class: "question-strip" });
    const bodies = el("div", { class: "lecture-bodies" });
    const { input, wrap } = inputSearch("题号、来源卷、知识点");
    const filter = btn("失分题", () => { lost = !lost; drawStrip(); }, { "aria-pressed": "false", class: "lost" });
    const controls = el("div", { class: "question-tools" }, [filter, wrap]);
    const source = el("div", { class: "question-meta" });
    const answer = el("details", { class: "answer-key" });
    canvas.append(controls, strip, source, bodies);
    input.addEventListener("input", drawStrip);

    function drawBodies() {
      const q = current;
      const mappedPage = resolveQuestionPage(q, pages);
      if (mappedPage != null) page = mappedPage;
      else if (page >= pages.length) page = 0;

      const scoreTag = q.earned != null && q.max != null ? `${fmtNum(q.earned)} / ${fmtNum(q.max)}` : (q.max != null ? `满分 ${fmtNum(q.max)}` : "");
      source.replaceChildren(
        label("number", q.label),
        scoreTag ? el("span", { class: `class-q-pill ${q.earned != null && q.max > 0 ? rateTier(Math.round(q.earned * 100 / q.max)) : ""}`, text: scoreTag }) : null,
        label("", [q.source, ...q.tags].filter(Boolean).join(" · ")),
      );

      answer.open = false;
      answer.replaceChildren(el("summary", { text: "标答" }), el("div", { class: "paper-sheet" }, renderContentBlocks(q.solution, "暂无标答")));
      const original = el("section", { class: "pane original" }, [
        el("div", { class: "pane-head" }, [el("h3", { text: "原题" })]),
        el("div", { class: "paper-sheet" }, renderContentBlocks(q.stem, "暂无题干")),
        answer,
      ]);

      const response = el("section", { class: "pane response" });
      const titleLabel = el("h3", { text: scoreTag ? `学生作答 · ${scoreTag}` : "学生作答" });
      const note = label("page-note", mappedPage === page ? "已定位" : "手动翻页");
      const toolbarLeft = el("div", { class: "response-toolbar-left" }, [titleLabel, pages.length ? note : null]);
      const toolbar = el("div", { class: "response-toolbar" }, [toolbarLeft]);
      response.append(toolbar);

      if (q.student.length || !pages.length) {
        response.append(el("div", { class: "paper-sheet" }, renderContentBlocks(q.student, data.submitted ? "暂无作答内容" : "未交")));
      }
      if (pages.length) {
        const viewer = el("div", { class: "page-window" });
        const image = el("img", { alt: "手写答卷", referrerpolicy: "no-referrer" });
        const index = label("page-index", ""), scale = label("page-scale", "");
        const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
        const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
        function resize(n) {
          zoom = Math.min(3, Math.max(0.5, n));
          image.style.width = zoom * 100 + "%";
          viewer.dataset.zoomed = String(zoom > 1.01);
          scale.textContent = Math.round(zoom * 100) + "%";
        }
        function flip(n) {
          page = Math.max(0, Math.min(n, pages.length - 1));
          image.dataset.page = String(page);
          applyResolvedSrc(image, pages[page]);
          prev.disabled = page === 0; next.disabled = page === pages.length - 1;
          index.textContent = `第 ${page + 1} / ${pages.length} 页`;
          const located = mappedPage != null && mappedPage === page;
          note.textContent = located ? "已定位" : "手动翻页";
          note.classList.toggle("is-located", located);
          viewer.dataset.page = String(page + 1);
        }
        viewer.append(image);
        toolbar.append(el("div", { class: "page-tools" }, [
          prev, index, next,
          el("span", { class: "page-tools-sep", "aria-hidden": "true" }),
          btn("−", () => resize(zoom - 0.25), { "aria-label": "缩小" }), scale,
          btn("+", () => resize(zoom + 0.25), { "aria-label": "放大" }),
        ]));
        response.append(viewer);
        flip(page); resize(zoom);
      }
      if (q.remark) response.append(el("p", { class: "remark", text: q.remark }));
      bodies.replaceChildren(original, response);
    }
    function drawStrip() {
      const term = input.value.trim().toLowerCase();
      const miss = q => q.earned != null && q.max != null && q.earned < q.max;
      const visible = questions.filter(q => (!lost || miss(q)) &&
        [q.label, q.label.replace(/[()]/g, ""), q.source, ...q.tags].some(v => String(v).toLowerCase().includes(term)));
      filter.setAttribute("aria-pressed", String(lost));
      strip.replaceChildren();
      for (const node of [source, bodies]) node.hidden = !visible.length;
      if (!visible.length) { strip.append(label("no-record", "没有匹配的小问")); return; }
      if (!visible.includes(current)) current = visible[0];
      for (const q of visible) {
        strip.append(el("button", {
          class: miss(q) ? "miss" : "", type: "button", "aria-pressed": String(q === current),
          onClick: () => { current = q; drawStrip(); },
        }, [
          el("b", { text: q.label }), el("small", { text: (q.earned ?? "—") + "/" + (q.max ?? "—") }),
        ]));
      }
      const mapped = resolveQuestionPage(current, pages);
      if (mapped != null) page = mapped;
      drawBodies();
    }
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

    const studentsByUid = new Map((data.students || []).map(s => [s.studentUid, s]));
    const { questions } = data;
    score.textContent = data.avgScore != null
      ? `均分 ${fmtNum(data.avgScore)} / ${fmtNum(data.totalScore)}${data.avgRate != null ? ` · ${Math.round(data.avgRate)}%` : ""}`
      : "待批改";
    num.textContent = `${data.className || cname} · 实交 ${data.submittedCount}/${data.assignedCount} 人 · ${data.count} 道大题 · ${questions.length} 个小问`;

    let current = questions[0];
    let sortByHard = false;
    let onlyHard = false;
    let selectedUid = data.students?.find(s => s.submitted)?.studentUid || data.students?.[0]?.studentUid || "";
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
      const mappedPage = resolveQuestionPage(attempt, pages) ?? resolveQuestionPage(q, pages);
      if (mappedPage != null) page = mappedPage;
      else if (page >= pages.length) page = 0;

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
            const nextPage = resolveQuestionPage(a, nextStu.pages || []);
            if (nextPage != null) page = nextPage;
            drawBodies();
          },
        }, [
          el("strong", { text: a.student }),
          el("em", { text: scTxt }),
        ]);
      }));

      answer.open = false;
      answer.replaceChildren(el("summary", { text: "标答" }), el("div", { class: "paper-sheet" }, renderContentBlocks(q.solution, "暂无标答")));
      const original = el("section", { class: "pane original" }, [
        el("div", { class: "pane-head" }, [el("h3", { text: "原题" })]),
        el("div", { class: "paper-sheet" }, renderContentBlocks(q.stem, "暂无题干")),
        answer,
      ]);

      const stuHeader = attempt
        ? `${attempt.student} 作答 · ${!attempt.submitted ? "未交" : attempt.earned != null ? `${fmtNum(attempt.earned)} / ${fmtNum(attempt.max)}` : "待批改"}`
        : "学生作答";
      const response = el("section", { class: "pane response" });
      const note = label("page-note", mappedPage === page ? "已定位" : "手动翻页");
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
          response.append(el("div", { class: "paper-sheet" }, renderContentBlocks(attempt.studentBlocks, "暂无文字作答")));
        }
        if (pages.length) {
          const viewer = el("div", { class: "page-window" });
          const image = el("img", { alt: `${attempt.student} 手写答卷`, referrerpolicy: "no-referrer" });
          const index = label("page-index", ""), scale = label("page-scale", "");
          const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
          const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
          function resize(n) {
            zoom = Math.min(3, Math.max(0.5, n));
            image.style.width = zoom * 100 + "%";
            viewer.dataset.zoomed = String(zoom > 1.01);
            scale.textContent = Math.round(zoom * 100) + "%";
          }
          function flip(n) {
            page = Math.max(0, Math.min(n, pages.length - 1));
            image.dataset.page = String(page);
            applyResolvedSrc(image, pages[page]);
            prev.disabled = page === 0;
            next.disabled = page === pages.length - 1;
            index.textContent = `第 ${page + 1} / ${pages.length} 页`;
            const located = mappedPage != null && mappedPage === page;
            note.textContent = located ? "已定位" : "手动翻页";
            note.classList.toggle("is-located", located);
            viewer.dataset.page = String(page + 1);
          }
          viewer.append(image);
          toolbar.append(el("div", { class: "page-tools" }, [
            prev, index, next,
            el("span", { class: "page-tools-sep", "aria-hidden": "true" }),
            btn("−", () => resize(zoom - 0.25), { "aria-label": "缩小" }), scale,
            btn("+", () => resize(zoom + 0.25), { "aria-label": "放大" }),
          ]));
          response.append(viewer);
          flip(page); resize(zoom);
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

    drawSortSeg();
    drawStrip();
  }

  return {
    settings, library, review, reviewClass,
    clear: () => {
      close(); memory.expanded.clear(); memory.query = ""; memory.top = 0; memory.byPaper = false;
    },
  };
}
