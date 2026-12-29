/* suyue-shell-v4.1.2 */
const SCENERY = '<div class="art" aria-hidden="true"><i class="tc"></i><i class="tl"></i><i class="tr"></i><i class="sl"></i><i class="sr"></i><i class="tu"></i><svg class="dust" viewBox="0 0 600 240" preserveAspectRatio="none"><g fill="#cdfae9"><circle cx="0" cy="0" r="0.0" opacity="0.13"/><circle cx="484.21" cy="124.213" r="1.2" opacity="0.32"/><circle cx="371.42" cy="38.426" r="1.0" opacity="0.51"/><circle cx="258.63" cy="162.639" r="0.8" opacity="0.27"/><circle cx="145.84" cy="76.852" r="0.6" opacity="0.46"/><circle cx="33.05" cy="201.065" r="0.4" opacity="0.22"/><circle cx="404.47" cy="29.491" r="1.3" opacity="0.17"/><circle cx="291.68" cy="153.704" r="1.1" opacity="0.36"/><circle cx="178.89" cy="67.917" r="0.9" opacity="0.55"/><circle cx="66.10" cy="192.13" r="0.7" opacity="0.31"/><circle cx="550.31" cy="106.343" r="0.5" opacity="0.50"/><circle cx="437.52" cy="20.556" r="0.3" opacity="0.26"/><circle cx="211.94" cy="58.982" r="1.3" opacity="0.21"/><circle cx="99.15" cy="183.195" r="1.1" opacity="0.40"/><circle cx="583.36" cy="97.408" r="0.8" opacity="0.16"/><circle cx="470.57" cy="11.621" r="0.6" opacity="0.35"/><circle cx="357.78" cy="135.834" r="0.4" opacity="0.54"/><circle cx="19.41" cy="88.473" r="1.2" opacity="0.25"/><circle cx="503.62" cy="2.686" r="1.0" opacity="0.44"/><circle cx="390.83" cy="126.899" r="0.8" opacity="0.20"/><circle cx="278.04" cy="41.112" r="0.6" opacity="0.39"/><circle cx="536.67" cy="203.751" r="1.3" opacity="0.53"/><circle cx="423.88" cy="117.964" r="1.1" opacity="0.29"/><circle cx="311.09" cy="32.177" r="0.9" opacity="0.48"/><circle cx="198.30" cy="156.39" r="0.7" opacity="0.24"/><circle cx="85.51" cy="70.603" r="0.5" opacity="0.43"/><circle cx="344.14" cy="23.242" r="1.3" opacity="0.14"/><circle cx="231.35" cy="147.455" r="1.1" opacity="0.33"/><circle cx="118.56" cy="61.668" r="0.8" opacity="0.52"/><circle cx="489.98" cy="100.094" r="0.4" opacity="0.47"/><circle cx="151.61" cy="52.733" r="1.2" opacity="0.18"/><circle cx="38.82" cy="176.946" r="1.0" opacity="0.37"/><circle cx="523.03" cy="91.159" r="0.8" opacity="0.13"/><circle cx="71.87" cy="168.011" r="1.3" opacity="0.46"/><circle cx="556.08" cy="82.224" r="1.1" opacity="0.22"/><circle cx="443.29" cy="206.437" r="0.9" opacity="0.41"/><circle cx="330.50" cy="120.65" r="0.7" opacity="0.17"/><circle cx="217.71" cy="34.863" r="0.5" opacity="0.36"/><circle cx="476.34" cy="197.502" r="1.3" opacity="0.50"/></g></svg></div><div class="subject-stage" aria-hidden="true"><i class="plate plate-l"></i><i class="plate plate-r"></i></div><div class="subject-footer" aria-hidden="true"></div>';

export const THEMES = [
  { id: "green", label: "绿矾", sub: "晶簇深炭", themeColor: "#081a17", dark: true },
  { id: "chem-light", label: "化学 · 明", sub: "滴定瓷白", themeColor: "#f3f7f8", dark: false },
  { id: "chem-dark", label: "化学 · 暗", sub: "暗室光谱", themeColor: "#0b0f16", dark: true },
  { id: "econ-light", label: "经济 · 明", sub: "典籍暖纸", themeColor: "#f6efe5", dark: false },
  { id: "econ-dark", label: "经济 · 暗", sub: "午夜金线", themeColor: "#0c111b", dark: true },
];

const THEME_MAP = new Map(THEMES.map(t => [t.id, t]));
const THEME_KEY = "suyue-theme-v4";

export function normalizeTheme(value) {
  if (value === "sea") return "chem-light";
  if (typeof value === "string" && THEME_MAP.has(value)) return value;
  return "green";
}

export function setTheme(value) {
  const choice = normalizeTheme(value);
  const meta = THEME_MAP.get(choice) || THEMES[0];
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = choice;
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
  const min = Math.min(...points), range = Math.max(15, Math.max(...points) - min);
  const y = p => 25 - (p - min) / range * 20;
  const path = points.map((p, i) => (i ? "L" : "M") + (3 + 83 * i / (points.length - 1)) + " " + y(p)).join(" ");
  const svg = vector("spark" + (rows[0]?.mockUid ? " gold" : ""), path, "0 0 91 30");
  const dot = document.createElementNS(svg.namespaceURI, "circle");
  for (const [k, v] of Object.entries({ cx: 86, cy: y(points.at(-1)), r: 2, fill: "currentColor" })) dot.setAttribute(k, v);
  svg.append(dot);
  return svg;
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

export function createStudio({ el, request, download, setup, openPrivateSite, getPrivateSiteUrl, lock, mode }) {
  const btn = (text, onClick, attrs = {}) => el("button", { type: "button", text, onClick, ...attrs });
  const label = (cls, text) => el("span", { class: cls, text });
  const header = title => el("header", { class: "v-heading" }, [
    el("small", { text: "苏悦 12F" }), el("h1", { class: "v-title", text: title }),
  ]);
  const inputSearch = placeholder => {
    const input = el("input", { type: "search", placeholder, "aria-label": placeholder, autocomplete: "off" });
    const wrap = el("label", { class: "search" }, [vector("mag", "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M16 16l5 5"), input]);
    return { input, wrap };
  };
  const memory = { byPaper: false, query: "", expanded: new Set(), top: 0 };
  let dialog = null;

  function settings(root) {
    const current = normalizeTheme(document.documentElement.dataset.theme);
    const choices = THEMES.map(theme => {
      const sample = el("span", { class: `sample swatch-${theme.id}` }, [
        theme.id === "green"
          ? null
          : el("span", { class: "swatch-plates", "aria-hidden": "true" }, [
            el("i", { class: "swatch-plate-l" }),
            el("i", { class: "swatch-plate-r" }),
          ]),
        el("span", { class: "sample-ui", "aria-hidden": "true" }, [
          el("span", { class: "sample-ui-bars" }, [el("i"), el("i")]),
          el("span", { class: "sample-ui-pill" }),
        ]),
      ]);
      if (theme.id === "green") sample.prepend(landscape().firstChild);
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
    const privateUrl = getPrivateSiteUrl?.() || "";
    const connLabel = mode === "private"
      ? "个人私网直连"
      : mode === "local"
        ? "本机只读 · Run 沙盒"
        : mode === "sample"
          ? "样例 · Run 沙盒"
          : privateUrl ? "公网壳 · 已配置私网" : "公网壳 · 私网与数据源";
    const panel = el("section", { class: "studio settings" }, [
      header("设置"),
      el("h2", { text: "外观" }),
      el("div", { class: "themegrid" }, choices),
      el("div", { class: "settings-line" }, [
        label("", connLabel),
        btn(mode === "private" ? "设备授权" : "私网与数据源", setup),
      ]),
      el("div", { class: "settings-line" }, [label("", "苏悦 12F · v4.1.2"), btn("锁定", lock)]),
    ]);
    root.replaceChildren(landscape(), panel);
  }

  function library(root, dataset, schedule, today, tabs) {
    const seg = el("div", { class: "seg" });
    const list = el("div", { class: "people" });
    const { input, wrap } = inputSearch("搜索学生或试卷");
    input.placeholder = "搜索";
    input.value = memory.query;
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
        if (query && ![row.student, row.name, row.className].some(x => String(x || "").toLowerCase().includes(query))) continue;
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
              label("", scored(item) ? item.score + " / " + (item.total ?? "—") : status(item)),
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
      seg.replaceChildren(...["学生", "试卷"].map((title, i) => btn(title, () => {
        memory.byPaper = Boolean(i); render();
      }, { "aria-pressed": String(paper === Boolean(i)) })));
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
    if (needsPrivateSite && (openPrivateSite || setup)) {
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

  function renderContentBlocks(list, empty = "") {
    if (!list || !list.length) return empty ? [label("no-record", empty)] : [];
    return list.map(block => block.image
      ? el("img", { src: block.image, referrerpolicy: "no-referrer", alt: "试题图片", onError: e => { e.target.alt = "图片加载失败"; } })
      : el("p", { text: block.text }));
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
    let current = questions[0], lost = false, page = current.page ?? 0, zoom = 1, side = 0;
    const strip = el("div", { class: "question-strip" });
    const bodies = el("div", { class: "lecture-bodies" });
    const chooser = el("div", { class: "seg mobile-sides" });
    const { input, wrap } = inputSearch("题号、来源卷、知识点");
    const filter = btn("失分题", () => { lost = !lost; drawStrip(); }, { "aria-pressed": "false", class: "lost" });
    const controls = el("div", { class: "question-tools" }, [filter, wrap]);
    const source = el("div", { class: "question-meta" });
    const answer = el("details", { class: "answer-key" });
    canvas.append(controls, strip, source, chooser, bodies, answer);
    input.addEventListener("input", drawStrip);

    function showSide(i) {
      side = i;
      bodies.dataset.side = String(i);
      chooser.replaceChildren(...["原题", "学生作答"].map((t, n) => btn(t, () => showSide(n), { "aria-pressed": String(i === n) })));
    }
    function drawBodies() {
      const q = current;
      source.replaceChildren(label("number", q.label), label("", [q.source, ...q.tags].filter(Boolean).join(" · ")));
      const original = el("section", { class: "pane original" }, [el("h3", { text: "原题" }),
        el("div", { class: "paper-sheet" }, renderContentBlocks(q.stem, "暂无题干"))]);
      const response = el("section", { class: "pane response" }, [el("h3", { text: "学生作答" })]);
      const note = label("page-note", q.page == null ? "手动翻页" : "已定位");
      if (q.student.length || !pages.length) {
        response.append(el("div", { class: "paper-sheet" }, renderContentBlocks(q.student, data.submitted ? "暂无作答内容" : "未交")));
      }
      if (pages.length) {
        const viewer = el("div", { class: "page-window" });
        const image = el("img", { alt: "手写答卷", referrerpolicy: "no-referrer" });
        const index = label("", ""), scale = label("", "");
        const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
        const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
        function resize(n) {
          zoom = Math.min(4, Math.max(0.5, n));
          image.style.width = zoom * 100 + "%"; scale.textContent = Math.round(zoom * 100) + "%";
        }
        function flip(n) {
          page = Math.max(0, Math.min(n, pages.length - 1));
          image.src = pages[page];
          viewer.scrollTo(0, 0);
          prev.disabled = page === 0; next.disabled = page === pages.length - 1;
          index.textContent = (page + 1) + " / " + pages.length;
          note.textContent = q.page === page ? "已定位" : "手动翻页";
        }
        viewer.append(image);
        response.append(el("div", { class: "page-tools" }, [note, prev, index, next,
          btn("−", () => resize(zoom - 0.25), { "aria-label": "缩小" }), scale,
          btn("+", () => resize(zoom + 0.25), { "aria-label": "放大" })]), viewer);
        flip(page); resize(zoom);
      }
      if (q.remark) response.append(el("p", { class: "remark", text: q.remark }));
      bodies.replaceChildren(original, response);
      answer.open = false;
      answer.replaceChildren(el("summary", { text: "标答" }), el("div", { class: "paper-sheet" }, renderContentBlocks(q.solution, "暂无标答")));
      showSide(side);
    }
    function drawStrip() {
      const term = input.value.trim().toLowerCase();
      const miss = q => q.earned != null && q.max != null && q.earned < q.max;
      const visible = questions.filter(q => (!lost || miss(q)) &&
        [q.label, q.label.replace(/[()]/g, ""), q.source, ...q.tags].some(v => String(v).toLowerCase().includes(term)));
      filter.setAttribute("aria-pressed", String(lost));
      strip.replaceChildren();
      for (const node of [source, chooser, bodies, answer]) node.hidden = !visible.length;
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
      if (current.page != null) page = current.page;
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
    let side = 0;

    const sortSeg = el("div", { class: "seg sort-seg", role: "group", "aria-label": "题目排序" });
    const hardFilter = btn("易错题", () => { onlyHard = !onlyHard; drawStrip(); }, { "aria-pressed": "false", class: "lost" });
    const { input, wrap } = inputSearch("题号、来源卷、知识点");
    const controls = el("div", { class: "question-tools" }, [sortSeg, hardFilter, wrap]);
    const strip = el("div", { class: "question-strip is-class-strip" });
    const source = el("div", { class: "question-meta" });
    const switcher = el("div", { class: "student-switcher", role: "tablist", "aria-label": "切换学生作答" });
    const chooser = el("div", { class: "seg mobile-sides" });
    const bodies = el("div", { class: "lecture-bodies" });
    const answer = el("details", { class: "answer-key" });
    canvas.append(controls, strip, source, switcher, chooser, bodies, answer);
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

    function showSide(i) {
      side = i;
      bodies.dataset.side = String(i);
      chooser.replaceChildren(...["原题", "学生作答"].map((t, n) => btn(t, () => showSide(n), { "aria-pressed": String(i === n) })));
    }

    function drawBodies() {
      const q = current;
      const attempts = q.attempts || [];
      let attempt = attempts.find(a => a.studentUid === selectedUid) || attempts[0];
      if (attempt) selectedUid = attempt.studentUid;
      const stu = studentsByUid.get(selectedUid) || {};
      const pages = stu.pages || [];
      if (attempt?.page != null) page = attempt.page;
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
            if (a.page != null) page = a.page;
            drawBodies();
          },
        }, [
          el("strong", { text: a.student }),
          el("em", { text: scTxt }),
        ]);
      }));

      const original = el("section", { class: "pane original" }, [
        el("h3", { text: "原题" }),
        el("div", { class: "paper-sheet" }, renderContentBlocks(q.stem, "暂无题干")),
      ]);

      const stuHeader = attempt
        ? `${attempt.student} 作答 · ${!attempt.submitted ? "未交" : attempt.earned != null ? `${fmtNum(attempt.earned)} / ${fmtNum(attempt.max)}` : "待批改"}`
        : "学生作答";
      const response = el("section", { class: "pane response" }, [el("h3", { text: stuHeader })]);
      const note = label("page-note", attempt?.page == null ? "手动翻页" : "已定位");

      if (!attempt?.submitted) {
        response.append(el("div", { class: "paper-sheet" }, [label("no-record", `${attempt?.student || "该生"} 未提交本次作答`)]));
      } else {
        if (attempt.studentBlocks?.length || !pages.length) {
          response.append(el("div", { class: "paper-sheet" }, renderContentBlocks(attempt.studentBlocks, "暂无文字作答")));
        }
        if (pages.length) {
          const viewer = el("div", { class: "page-window" });
          const image = el("img", { alt: `${attempt.student} 手写答卷`, referrerpolicy: "no-referrer" });
          const index = label("", ""), scale = label("", "");
          const prev = btn("‹", () => flip(page - 1), { "aria-label": "上一页" });
          const next = btn("›", () => flip(page + 1), { "aria-label": "下一页" });
          function resize(n) {
            zoom = Math.min(4, Math.max(0.5, n));
            image.style.width = zoom * 100 + "%";
            scale.textContent = Math.round(zoom * 100) + "%";
          }
          function flip(n) {
            page = Math.max(0, Math.min(n, pages.length - 1));
            image.src = pages[page];
            viewer.scrollTo(0, 0);
            prev.disabled = page === 0;
            next.disabled = page === pages.length - 1;
            index.textContent = (page + 1) + " / " + pages.length;
            note.textContent = attempt.page === page ? "已定位" : "手动翻页";
          }
          viewer.append(image);
          response.append(el("div", { class: "page-tools" }, [note, prev, index, next,
            btn("−", () => resize(zoom - 0.25), { "aria-label": "缩小" }), scale,
            btn("+", () => resize(zoom + 0.25), { "aria-label": "放大" })]), viewer);
          flip(page); resize(zoom);
        }
        if (attempt.remark) response.append(el("p", { class: "remark", text: attempt.remark }));
      }

      bodies.replaceChildren(original, response);
      answer.open = false;
      answer.replaceChildren(el("summary", { text: "标答" }), el("div", { class: "paper-sheet" }, renderContentBlocks(q.solution, "暂无标答")));
      showSide(side);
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
      for (const node of [source, switcher, chooser, bodies, answer]) node.hidden = !visible.length;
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
