/* suyue-shell-v5.6.2 */
// Workbench Tasks cockpit, Obsidian Pine Run capsule, pure-graphic row actions,
// Augustas-style editorial slide-over review drawers (Feedback & Mock Report),
// local 127.0.0.1 bridge client, and multi-teacher onboarding importer.

import {
  extractDashboardJsonFromHtml,
  normalizeAnalyticsDataset,
  createDemoAnalyticsDataset,
} from "./analytics.js?v=5.6.2";

export const DEFAULT_BRIDGE_PORT = 18765;
const TEACHER_BOT_KEY = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-teacher-bot-v1";
const SVG_NS = "http://www.w3.org/2000/svg";

/* ==========================================================================
 * Exact 11-Row VisionESchool Mock Exam Report Learning Situation Dictionary
 * (Verified live from /management/homework/v1/api/mockexam/getLearnSituationList)
 * ========================================================================== */
export const SIMULATION_DICT_ITEMS = [
  {
    group: "学科知识",
    project: "阶段目标完成度",
    options: [
      { uid: "1", level: "A", perform: "达到预期" },
      { uid: "2", level: "B", perform: "略有欠缺" },
      { uid: "11", level: "C", perform: "差距较大" },
    ],
  },
  {
    group: "学科知识",
    project: "课堂练习及课后作业正确率",
    options: [
      { uid: "4", level: "A", perform: "正确率很高，知识掌握很好" },
      { uid: "7", level: "B", perform: "正确率一般，偶尔有基本错误" },
      { uid: "8", level: "C", perform: "正确率偏低，较多知识点未掌握" },
    ],
  },
  {
    group: "学科知识",
    project: "其他相关学科表现",
    options: [
      { uid: "5", level: "A", perform: "表现良好，无学科瓶颈" },
      { uid: "6", level: "B", perform: "表现一般，略有影响" },
      { uid: "12", level: "C", perform: "表现不佳，需尽快补强" },
      { uid: "3", level: "N", perform: "不存在相关学科" },
    ],
  },
  {
    group: "学习能力",
    project: "知识点记忆背诵",
    options: [
      { uid: "9", level: "A", perform: "记忆背诵优秀，基础扎实" },
      { uid: "10", level: "B", perform: "略有遗漏，基础过关" },
      { uid: "13", level: "C", perform: "遗忘较多，基础不扎实" },
    ],
  },
  {
    group: "学习能力",
    project: "知识点应用",
    options: [
      { uid: "14", level: "A", perform: "理解深刻，可举一反三" },
      { uid: "15", level: "B", perform: "理解过关，可掌握基本应用" },
      { uid: "16", level: "C", perform: "理解不到位，尚未掌握原理" },
    ],
  },
  {
    group: "学习能力",
    project: "高阶知识点理解力",
    options: [
      { uid: "17", level: "A", perform: "思维敏捷，适合参与竞赛" },
      { uid: "18", level: "B", perform: "理解力中等，可吸收拓展内容" },
      { uid: "19", level: "C", perform: "掌握有难度，聚焦考纲重难点" },
    ],
  },
  {
    group: "学习能力",
    project: "细心耐心",
    options: [
      { uid: "20", level: "A", perform: "基本没有粗心问题" },
      { uid: "21", level: "B", perform: "偶尔犯粗心错误" },
      { uid: "22", level: "C", perform: "经常粗心，需沉心核查" },
    ],
  },
  {
    group: "学习意愿",
    project: "上课或课后提问",
    options: [
      { uid: "23", level: "A", perform: "经常提问，态度非常积极" },
      { uid: "24", level: "B", perform: "偶尔进行提问" },
      { uid: "25", level: "C", perform: "基本不进行提问" },
    ],
  },
  {
    group: "学习意愿",
    project: "作业模考完成度",
    options: [
      { uid: "26", level: "A", perform: "完成度很好，保质保量" },
      { uid: "27", level: "B", perform: "完成度中等，偶有迟交未交" },
      { uid: "28", level: "C", perform: "完成度较差，经常未交" },
    ],
  },
  {
    group: "学习意愿",
    project: "刷题计划执行度",
    options: [
      { uid: "29", level: "A", perform: "按计划进行，很自觉" },
      { uid: "30", level: "B", perform: "略有延迟，总体进度尚可" },
      { uid: "31", level: "C", perform: "进度落后，执行不到位" },
      { uid: "32", level: "N", perform: "目前无刷题计划" },
    ],
  },
  {
    group: "学习意愿",
    project: "非练习类任务完成度",
    options: [
      { uid: "33", level: "A", perform: "整理完成度高，有效助学" },
      { uid: "34", level: "B", perform: "略有延迟，总体尚可" },
      { uid: "35", level: "C", perform: "整理不到位，影响吸收" },
    ],
  },
];

export const SIMULATION_DICT_BY_UID = new Map();
SIMULATION_DICT_ITEMS.forEach((row, rowIdx) => {
  for (const opt of row.options) {
    SIMULATION_DICT_BY_UID.set(opt.uid, {
      rowIdx,
      group: row.group,
      project: row.project,
      level: opt.level,
      perform: opt.perform,
    });
  }
});

export function mapLearnSituationList(uidList) {
  const arr = Array.isArray(uidList) ? uidList : [];
  const matched = [];
  for (let i = 0; i < arr.length; i++) {
    const raw = arr[i];
    const uid = typeof raw === "object" && raw !== null ? String(raw.uid || raw.id || "") : String(raw || "").trim();
    const hit = SIMULATION_DICT_BY_UID.get(uid);
    if (hit) {
      matched.push(hit);
    } else if (typeof raw === "object" && raw?.project) {
      matched.push({
        rowIdx: i,
        group: raw.type || "学情评估",
        project: raw.project,
        level: raw.level || "B",
        perform: raw.perform || raw.label || "",
      });
    } else if (SIMULATION_DICT_ITEMS[i]) {
      matched.push({
        rowIdx: i,
        group: SIMULATION_DICT_ITEMS[i].group,
        project: SIMULATION_DICT_ITEMS[i].project,
        level: "N",
        perform: "未评定",
      });
    }
  }
  return matched.sort((a, b) => a.rowIdx - b.rowIdx);
}

/* ==========================================================================
 * Pure-Graphic 4-Icon Row Action Buttons (观默 36-cell geometric craft)
 * ZERO text and ZERO letters inside the buttons or SVGs!
 * ========================================================================== */

function svgEl(tag, attrs = {}, children = []) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) n.setAttribute(k, String(v));
  }
  for (const c of children) if (c) n.appendChild(c);
  return n;
}

export function createPureActionIconSvg(kind) {
  const common = {
    viewBox: "0 0 20 20",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  };
  if (kind === "feedback") {
    // Dual-layer rounded annotation card + 2 horizontal lines + tiny 4-point star top-right
    return svgEl("svg", common, [
      svgEl("path", { d: "M4 6.5a2 2 0 0 1 2-2h5.2" }),
      svgEl("rect", { x: "3.2", y: "6.2", width: "11.6", height: "9.8", rx: "2.2" }),
      svgEl("path", { d: "M6.2 10h5.6" }),
      svgEl("path", { d: "M6.2 12.8h3.6" }),
      svgEl("path", {
        d: "M15.8 2.6l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z",
        fill: "currentColor",
        stroke: "none",
      }),
    ]);
  }
  if (kind === "qp") {
    // Folded-corner exam sheet + 3 horizontal stem lines + bottom-right micro downward arrow
    return svgEl("svg", common, [
      svgEl("path", { d: "M11.6 2.8H5.4a1.6 1.6 0 0 0-1.6 1.6v11.2a1.6 1.6 0 0 0 1.6 1.6h4.2" }),
      svgEl("path", { d: "M11.6 2.8l3.6 3.6v3.6" }),
      svgEl("path", { d: "M11.6 2.8v3.6h3.6" }),
      svgEl("path", { d: "M6.5 9h5.2" }),
      svgEl("path", { d: "M6.5 11.7h4.2" }),
      svgEl("path", { d: "M6.5 14.3h2.8" }),
      svgEl("path", { d: "M14.5 11.4v5.2" }),
      svgEl("path", { d: "M12.5 14.8l2 2 2-2" }),
    ]);
  }
  if (kind === "ms") {
    // Exam sheet with prominent centered checkmark + bottom-right micro downward arrow
    return svgEl("svg", common, [
      svgEl("path", { d: "M11.6 2.8H5.4a1.6 1.6 0 0 0-1.6 1.6v11.2a1.6 1.6 0 0 0 1.6 1.6h4.2" }),
      svgEl("path", { d: "M11.6 2.8l3.6 3.6v3.6" }),
      svgEl("path", { d: "M11.6 2.8v3.6h3.6" }),
      svgEl("path", { d: "M6.4 11.1l2.1 2.1 3.7-4.1", "stroke-width": "1.75" }),
      svgEl("path", { d: "M14.5 11.4v5.2" }),
      svgEl("path", { d: "M12.5 14.8l2 2 2-2" }),
    ]);
  }
  if (kind === "report") {
    // Diagnostic card with 3 ascending stepped bar columns + top trend dot
    return svgEl("svg", common, [
      svgEl("rect", { x: "3", y: "3.2", width: "14", height: "13.6", rx: "2.4" }),
      svgEl("path", { d: "M6.8 13.8v-2.6", "stroke-width": "1.8" }),
      svgEl("path", { d: "M10 13.8V9.2", "stroke-width": "1.8" }),
      svgEl("path", { d: "M13.2 13.8V7.4", "stroke-width": "1.8" }),
      svgEl("circle", { cx: "13.2", cy: "5.4", r: "1.05", fill: "currentColor", stroke: "none" }),
    ]);
  }
  if (kind === "spinner") {
    return svgEl("svg", { ...common, class: "wb-act-spin" }, [
      svgEl("circle", { cx: "10", cy: "10", r: "6.2", stroke: "currentColor", "stroke-opacity": "0.22" }),
      svgEl("path", { d: "M10 3.8a6.2 6.2 0 0 1 6.2 6.2", stroke: "currentColor", "stroke-width": "1.7" }),
    ]);
  }
  if (kind === "done") {
    return svgEl("svg", common, [
      svgEl("path", { d: "M4.8 10.4l3.5 3.5 6.9-7.4", "stroke-width": "1.9" }),
    ]);
  }
  if (kind === "error") {
    return svgEl("svg", common, [
      svgEl("path", { d: "M6 6l8 8M14 6l-8 8", "stroke-width": "1.75" }),
    ]);
  }
  // Bespoke 18x18 faceted prism-halo emblem for Obsidian Pine Run capsule
  return svgEl("svg", {
    class: "wb-run-emblem",
    viewBox: "0 0 18 18",
    width: "18",
    height: "18",
    fill: "none",
    "aria-hidden": "true",
  }, [
    // Delicate outer mineral/champagne hairline halo ring
    svgEl("circle", {
      class: "wb-prism-ring",
      cx: "9",
      cy: "9",
      r: "7.5",
      stroke: "rgba(216, 243, 228, 0.42)",
      "stroke-width": "0.95",
    }),
    // Upper specular crown arc (shifts to champagne-gold orbital arc when working)
    svgEl("path", {
      class: "wb-prism-arc",
      d: "M 3.7 3.7 A 7.5 7.5 0 0 1 15.8 5.83",
      stroke: "rgba(247, 251, 248, 0.56)",
      "stroke-width": "1.05",
      "stroke-linecap": "round",
    }),
    // Upper bright ivory-champagne prism facet
    svgEl("path", {
      class: "wb-prism-top",
      d: "M 6.85 5.25 L 13.35 9 L 6.85 9 Z",
      fill: "#F7FBF8",
    }),
    // Lower soft malachite-jade prism facet
    svgEl("path", {
      class: "wb-prism-bottom",
      d: "M 6.85 9 L 13.35 9 L 6.85 12.75 Z",
      fill: "#A8DEC3",
    }),
    // Subtle inner bevel ridge glint
    svgEl("path", {
      d: "M 6.85 9 L 13.05 9",
      stroke: "rgba(255, 255, 255, 0.58)",
      "stroke-width": "0.45",
      "stroke-linecap": "round",
    }),
    // Micro 4-point star/spark glint on upper-right bezel shoulder
    svgEl("path", {
      class: "wb-prism-spark",
      d: "M 14.3 1.95 L 14.72 3.28 L 16.05 3.7 L 14.72 4.12 L 14.3 5.45 L 13.88 4.12 L 12.55 3.7 L 13.88 3.28 Z",
      fill: "#E8F8F0",
    }),
  ]);
}

const ACTION_META = {
  feedback: { label: "反馈查看", tip: "反馈查看", cls: "is-feedback" },
  qp: { label: "下载 QP 题卷", tip: "下载 QP 题卷", cls: "is-qp" },
  ms: { label: "下载 MS 答案", tip: "下载 MS 答案", cls: "is-ms" },
  report: { label: "查看模考报告", tip: "查看模考报告", cls: "is-report" },
};

export function createPureActionButton(el, {
  kind,
  disabled = false,
  mutedTip = "",
  active = false,
  onTrigger,
}) {
  const meta = ACTION_META[kind] || ACTION_META.feedback;
  const tip = mutedTip || meta.tip;
  const iconSlot = el("span", { class: "wb-act-glyph", "aria-hidden": "true" }, [
    createPureActionIconSvg(kind),
  ]);

  let busy = false;
  let resetTimer = null;

  const setVisualState = (state, overrideTip = "") => {
    btn.dataset.state = state;
    btn.setAttribute("aria-label", overrideTip || meta.label);
    if (overrideTip) btn.dataset.tip = overrideTip;
    else btn.dataset.tip = tip;
    if (state === "loading") iconSlot.replaceChildren(createPureActionIconSvg("spinner"));
    else if (state === "done") iconSlot.replaceChildren(createPureActionIconSvg("done"));
    else if (state === "error") iconSlot.replaceChildren(createPureActionIconSvg("error"));
    else iconSlot.replaceChildren(createPureActionIconSvg(kind));
  };

  const btn = el("button", {
    type: "button",
    class: `wb-act-btn ${meta.cls}${active ? " is-active" : ""}${mutedTip ? " is-muted-hint" : ""}`,
    disabled: Boolean(disabled),
    "aria-label": mutedTip || meta.label,
    "data-action-kind": kind,
    "data-state": "idle",
    "data-tip": tip,
    "data-instant": "true",
    onClick: async (ev) => {
      ev.stopPropagation();
      if (busy || disabled || !onTrigger) return;
      if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
      busy = true;
      if (kind === "qp" || kind === "ms") {
        setVisualState("loading", kind === "ms" ? "正在生成 MS…" : "正在生成 QP…");
      }
      try {
        const res = await onTrigger({ kind, button: btn });
        if (kind === "qp" || kind === "ms") {
          if (!res?.ok) {
            setVisualState("error", res?.message || "下载失败，点击重试");
            resetTimer = setTimeout(() => { setVisualState("idle"); busy = false; }, 1100);
            return;
          }
          setVisualState("done", kind === "ms" ? "已发起 MS 导出" : "已发起 QP 导出");
          resetTimer = setTimeout(() => { setVisualState("idle"); busy = false; }, 1200);
          return;
        }
        busy = false;
      } catch (err) {
        setVisualState("error", err?.message || "加载失败，点击重试");
        resetTimer = setTimeout(() => { setVisualState("idle"); busy = false; }, 1100);
      }
    },
  }, [iconSlot]);

  return btn;
}

/* ==========================================================================
 * Bridge Helpers
 * ========================================================================== */

export function defaultBridgeConfig({ teacherMode = false } = {}) {
  if (teacherMode) {
    let savedBot = "";
    try { savedBot = (localStorage.getItem(TEACHER_BOT_KEY) || "").trim(); } catch { /* ignore */ }
    return { port: DEFAULT_BRIDGE_PORT, token: "", botName: savedBot };
  }
  return { port: DEFAULT_BRIDGE_PORT, token: "", botName: "白费劲" };
}

export function saveTeacherBotName(botName) {
  try {
    localStorage.setItem(TEACHER_BOT_KEY, String(botName || "").trim());
  } catch { /* ignore */ }
}

export async function probeLocalBridge(port = DEFAULT_BRIDGE_PORT, token = "") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(`http://127.0.0.1:${port}/v1/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    if (!res.ok) return { reachable: false, status: res.status };
    const info = await res.json();
    return { reachable: true, ...info };
  } catch {
    return { reachable: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBridgeState(port = DEFAULT_BRIDGE_PORT, token = "", refresh = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), refresh ? 195000 : 24000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}/v1/${refresh ? "refresh" : "state"}`, {
      method: refresh ? "POST" : "GET",
      headers,
      body: refresh ? "{}" : undefined,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "unauthorized" };
    }
    if (!res.ok) {
      return { ok: false, error: `http_${res.status}` };
    }
    return await res.json();
  } catch {
    return { ok: false, error: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBridgeDetail({ port = DEFAULT_BRIDGE_PORT, token = "", path, body = {} }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 32000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !data.data) {
      throw new Error(data?.error || `http_${res.status}`);
    }
    return data.data;
  } finally {
    clearTimeout(timer);
  }
}

export async function triggerBridgeOrcaRun({ port = DEFAULT_BRIDGE_PORT, token = "", prompt, botName = "白费劲", preset = "daily_all" }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}/v1/orca/run`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt, botName, preset }),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `http_${res.status}`, message: data.message || "" };
    }
    return data;
  } catch {
    return { ok: false, error: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/* ==========================================================================
 * Workbench Data Normalization & Demo Fixtures
 * ========================================================================== */

function minusDaysYmd(ymd, days) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function homeworkHistory(published, results) {
  const papers = new Map(published.map(row => [row.homeworkUid, row]));
  const graded = new Map();
  for (const row of results) {
    if (!row.graded || !row.submitted || !row.studentUid || !row.homeworkUid || row.isOfflinePrivate) continue;
    const key = JSON.stringify([row.homeworkUid, row.studentUid]);
    graded.set(key, { ...papers.get(row.homeworkUid), ...row, result: row });
  }
  for (const row of graded.values()) papers.delete(row.homeworkUid);
  return [...graded.values(), ...papers.values()].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

export function scanProblem(code) {
  return ({
    not_logged_in: "请在 Mac 登录 VA 后重新扫描",
    browser_unavailable: "无法连接 Mac 上的 VA 浏览器",
    browser_timeout: "读取 VA 超时",
    incomplete_scan: "VA 数据不完整",
    teacher_mismatch: "VA 账号不匹配",
    offline: "无法连接 Mac",
    scanning: "正在扫描 VA",
  })[code] || "扫描未完成";
}

export function buildWorkbenchFromSources({ workbench, analytics, schedule, nowYmd, localFolderScan }) {
  if (workbench && typeof workbench === "object" && Array.isArray(workbench.studentMatrix)) {
    return workbench;
  }

  const pendingFeedbacks = [];
  const completedFeedbacks = [];
  const hwToAssign = [];
  const hwToGrade = [];
  const hwUnsubmitted = [];
  const hwPublished = [];
  const mockToAssign = [];
  const mockToGrade = [];
  const mockToReport = [];
  const mockPublished = [];
  const wbMap = localFolderScan?.whiteboardByStudent || {};

  const studentsById = new Map((schedule?.students || []).map(s => [s.id, s]));

  if (schedule?.lessons?.length) {
    for (const l of schedule.lessons) {
      if (l.date > nowYmd || (l.endMs && l.endMs > Date.now())) continue;
      const names = l.studentIds.map(id => studentsById.get(id)?.name).filter(Boolean).join("、") || l.displayName;
      const classType = l.isGroup ? "班课" : "1v1";
      const hasWb = l.studentIds.some(id => wbMap[studentsById.get(id)?.name]);
      if (l.signals?.pendingFeedback) {
        pendingFeedbacks.push({
          key: `fb:${l.lessonUid}`,
          lessonUid: l.lessonUid,
          date: l.date,
          time: `${l.startTime}–${l.endTime}`,
          student: names,
          classType,
          course: l.courseShort,
          hasWhiteboard: hasWb,
          status: "待提交",
        });
      }
      if (l.date === nowYmd && l.signals?.submitted === null && !l.signals?.pendingMark && !analytics?.homeworks?.some(h => h.date === l.date && names.split("、").includes(h.student))) {
        hwToAssign.push({
          key: `hwa:${l.lessonUid}`,
          lessonUid: l.lessonUid,
          date: l.date,
          time: `${l.startTime}–${l.endTime}`,
          student: names,
          classType,
          course: l.courseShort,
          hasWhiteboard: hasWb,
        });
      }
      if (l.signals?.pendingMark && !l.signals?.pendingMock) {
        hwToGrade.push({
          key: `hwg:${l.lessonUid}`,
          date: l.date,
          student: names,
          classType,
          name: `${l.date} ${l.courseShort} 课后作业`,
        });
      }
    }
  }

  if (analytics) {
    const seenFb = new Set(pendingFeedbacks.map(f => `${f.date}::${f.student}`));
    for (const f of analytics.feedbacks || []) {
      if (f.date <= nowYmd && f.status === "待提交" && !seenFb.has(`${f.date}::${f.student}`)) {
        seenFb.add(`${f.date}::${f.student}`);
        pendingFeedbacks.push({
          key: `afb:${f.feedbackId || f.date}:${f.student}`,
          feedbackId: f.feedbackId || "",
          date: f.date,
          time: "",
          student: f.student,
          classType: f.classType,
          classTypeCode: f.classTypeCode || (f.classType === "1v1" ? 1 : 4),
          course: f.course,
          hasWhiteboard: Boolean(wbMap[f.student]),
          status: "待提交",
        });
      } else if (f.status === "已提交") {
        completedFeedbacks.push({
          key: `afb-done:${f.feedbackId || f.date}:${f.student}`,
          feedbackId: f.feedbackId || "",
          date: f.date,
          time: "",
          student: f.student,
          classType: f.classType,
          classTypeCode: f.classTypeCode || (f.classType === "1v1" ? 1 : 4),
          course: f.course,
          hasWhiteboard: Boolean(wbMap[f.student]),
          status: "已提交",
        });
      }
    }

    const seenGrade = new Set(hwToGrade.map(h => `${h.date}::${h.student}`));
    const seenHwPub = new Set();
    for (const h of analytics.homeworks || []) {
      if (h.homeworkUid && !seenHwPub.has(h.homeworkUid)) {
        seenHwPub.add(h.homeworkUid);
        hwPublished.push({
          key: `hwp:${h.homeworkUid}`,
          homeworkUid: h.homeworkUid,
          date: h.date,
          student: h.student,
          classType: h.classType,
          name: h.name || "课后作业",
          volName: h.name || "课后作业",
          bizType: h.bizType || 1,
          totalScore: h.total ?? null,
          examPaperFile: h.examPaperFile || null,
          examPaperFileList: h.examPaperFileList || null,
          fileDTOS: h.fileDTOS || null,
        });
      }
      if (!h.formal) continue;
      if (h.submitted && !h.graded && !seenGrade.has(`${h.date}::${h.student}`)) {
        seenGrade.add(`${h.date}::${h.student}`);
        hwToGrade.push({
          key: `ahwg:${h.homeworkUid || h.date}:${h.student}:${h.name}`,
          homeworkUid: h.homeworkUid || "",
          bizType: h.bizType || 1,
          date: h.date,
          student: h.student,
          classType: h.classType,
          name: h.name || "正式小测",
        });
      } else if (!h.submitted && hwUnsubmitted.length < 24) {
        hwUnsubmitted.push({
          key: `ahwu:${h.homeworkUid || h.date}:${h.student}:${h.name}`,
          homeworkUid: h.homeworkUid || "",
          bizType: h.bizType || 1,
          date: h.date,
          student: h.student,
          classType: h.classType,
          name: h.name || "正式小测",
        });
      }
    }

    for (const w of analytics.waitAlerts || []) {
      mockToAssign.push({
        key: `mka:${w.student}:${w.due}`,
        student: w.student,
        due: w.due || "尽快布置",
        className: w.className || "阶段模考",
      });
    }

    for (const m of analytics.mocks || []) {
      const st = String(m.reportStatus || "");
      const submittedRep = st.includes("已提交") || st.includes("正常");
      mockPublished.push({
        key: `mkp:${m.mockUid || m.date}:${m.student}:${m.name}`,
        mockUid: m.mockUid || "",
        reportUid: submittedRep ? (m.reportUid || "") : "",
        studentUid: m.studentUid || "",
        date: m.date,
        student: m.student,
        name: m.name || "阶段模考",
        volName: m.name || "阶段模考",
        bizType: m.bizType || 1,
        totalScore: m.total ?? null,
        examHour: m.examHour || null,
        examPaperFile: m.examPaperFile || null,
        examPaperFileList: m.examPaperFileList || null,
        fileDTOS: m.fileDTOS || null,
        scoreText: m.score !== null && m.total ? `${m.score}/${m.total} (${m.acc}%)` : "",
        reportStatus: st,
      });
      if (st.includes("待批改")) {
        mockToGrade.push({
          key: `mkg:${m.mockUid || m.date}:${m.student}:${m.name}`,
          mockUid: m.mockUid || "",
          date: m.date,
          student: m.student,
          name: m.name || "阶段模考",
          examHour: m.examHour,
        });
      } else if (st.includes("待填写")) {
        mockToReport.push({
          key: `mkr:${m.mockUid || m.date}:${m.student}:${m.name}`,
          mockUid: m.mockUid || "",
          reportUid: m.reportUid || "",
          studentUid: m.studentUid || "",
          date: m.date,
          student: m.student,
          name: m.name || "阶段模考",
          scoreText: m.score !== null && m.total ? `${m.score}/${m.total} (${m.acc}%)` : "",
        });
      }
    }
  }

  const rosterBase = analytics?.roster?.length
    ? analytics.roster
    : (schedule?.students || []).map(s => ({
        name: s.name,
        classType: "1v1",
        system: "学科课程",
        lastLesson: "",
        subRate: null,
        avgAcc: null,
      }));

  const studentMatrix = rosterBase.map(r => {
    const nm = r.name;
    const pFb = pendingFeedbacks.filter(x => x.student.split("、").includes(nm)).length;
    const pHwa = hwToAssign.filter(x => x.student.split("、").includes(nm)).length;
    const pHwg = hwToGrade.filter(x => x.student.split("、").includes(nm)).length;
    const uHw = hwUnsubmitted.filter(x => x.student.split("、").includes(nm)).length;
    const pMk =
      mockToAssign.filter(x => x.student.split("、").includes(nm)).length +
      mockToGrade.filter(x => x.student.split("、").includes(nm)).length +
      mockToReport.filter(x => x.student.split("、").includes(nm)).length;
    return {
      name: nm,
      classType: r.classType || "1v1",
      system: r.system || "学科课程",
      lastLesson: r.lastLesson || "",
      subRate: r.subRate,
      recentAcc: r.lastAcc ?? r.avgAcc ?? null,
      pendingFb: pFb,
      pendingHwAssign: pHwa,
      pendingHwGrade: pHwg,
      unsubmittedHw: uHw,
      pendingMock: pMk,
      whiteboardReady: Boolean(wbMap[nm]),
      totalPending: pFb + pHwa + pHwg + pMk,
    };
  }).sort((a, b) => b.totalPending - a.totalPending || (b.lastLesson || "").localeCompare(a.lastLesson || "") || a.name.localeCompare(b.name));

  if (!studentMatrix.length && !pendingFeedbacks.length && !completedFeedbacks.length && !hwPublished.length && !mockPublished.length) {
    return null;
  }

  return {
    updatedAt: analytics?.updatedAt || (schedule?.generatedAt || "").slice(0, 16).replace("T", " "),
    sourceLabel: analytics?.sourceLabel || "同步快照",
    isDemo: Boolean(analytics?.isDemo),
    pendingFeedbacks,
    completedFeedbacks,
    recentFeedbacks: completedFeedbacks.slice(0, 12),
    homeworks: {
      toAssign: hwToAssign,
      toGrade: hwToGrade,
      unsubmitted: hwUnsubmitted,
      published: hwPublished,
    },
    mocks: {
      toAssign: mockToAssign,
      toGrade: mockToGrade,
      toReport: mockToReport,
      published: mockPublished,
    },
    studentMatrix,
  };
}

export function createDemoWorkbenchDataset(nowYmd = "2026-12-25") {
  const demoAnalytics = createDemoAnalyticsDataset();
  const d1 = minusDaysYmd(nowYmd, 1);
  const d2 = minusDaysYmd(nowYmd, 3);
  const d5 = minusDaysYmd(nowYmd, 5);
  const d7 = minusDaysYmd(nowYmd, 7);
  const d35 = minusDaysYmd(nowYmd, 35);
  return {
    updatedAt: `${nowYmd} 21:30`,
    sourceLabel: "匿名样例",
    isDemo: true,
    pendingFeedbacks: [
      { key: "fb:demo-1", date: nowYmd, time: "16:00–18:00", student: "样例学员乙", classType: "1v1", classTypeCode: 1, course: "Edexcel IAL 化学", hasWhiteboard: true, status: "待提交" },
    ],
    completedFeedbacks: [
      { key: "fb:demo-fb-1v1", feedbackId: "demo-fb-1v1", date: d1, time: "13:30–15:30", student: "样例学员甲", classType: "1v1", classTypeCode: 1, course: "CAIE AS 化学", status: "已提交" },
      { key: "fb:demo-fb-grp", feedbackId: "demo-fb-grp", date: d2, time: "18:30–20:30", student: "样例学员丙", classType: "小班(1v3)", classTypeCode: 4, course: "CAIE IGCSE 化学", status: "已提交" },
      { key: "fb:demo-fb-old", feedbackId: "demo-fb-1v1", date: d35, time: "10:00–12:00", student: "样例学员甲", classType: "1v1", classTypeCode: 1, course: "CAIE AS 化学", status: "已提交" },
    ],
    recentFeedbacks: [
      { key: "fb:demo-fb-1v1", feedbackId: "demo-fb-1v1", date: d1, time: "13:30–15:30", student: "样例学员甲", classType: "1v1", classTypeCode: 1, course: "CAIE AS 化学", status: "已提交" },
    ],
    homeworks: {
      toAssign: [
        { key: "hwa:demo-1", date: nowYmd, time: "16:00–18:00", student: "样例学员乙", classType: "1v1", course: "Edexcel IAL", hasWhiteboard: true },
      ],
      toGrade: [
        { key: "hwg:demo-hw-1", homeworkUid: "demo-hw-1", bizType: 1, totalScore: 30, date: nowYmd, student: "样例学员甲", classType: "1v1", name: "Ch15 卤代烃消去与取代辨析" },
      ],
      unsubmitted: [],
      published: [
        { key: "hwp:demo-hw-1", homeworkUid: "demo-hw-1", bizType: 1, totalScore: 30, quizCount: 4, date: d1, student: "样例学员甲", name: "Ch15 卤代烃机理专项小测", volName: "Ch15 卤代烃机理专项小测" },
        { key: "hwp:demo-hw-2", homeworkUid: "demo-hw-2", bizType: 1, totalScore: 40, quizCount: 6, date: d5, student: "样例学员乙", name: "U4 化学动力学与速率方程巩固", volName: "U4 化学动力学与速率方程巩固" },
        { key: "hwp:demo-hw-old", homeworkUid: "demo-hw-1", bizType: 1, totalScore: 30, quizCount: 4, date: d35, student: "样例学员丙", name: "IGCSE 酸碱滴定与摩尔计算", volName: "IGCSE 酸碱滴定与摩尔计算" },
      ],
    },
    mocks: {
      toAssign: [
        { key: "mka:demo-1", student: "样例学员乙", due: "2026-12-28 20:00", className: "IAL U4 阶段模考" },
      ],
      toGrade: [],
      toReport: [
        { key: "mkr:demo-mk-2", mockUid: "demo-mk-2", reportUid: "", studentUid: "S_DEMO_2", date: d7, student: "样例学员乙", name: "IAL U4 阶段模考", scoreText: "39/50 (78%)", examHour: 60 },
      ],
      published: [
        {
          key: "mkp:demo-mk-1",
          mockUid: "demo-mk-1",
          reportUid: "demo-rep-1",
          studentUid: "S_DEMO_1",
          date: d5,
          student: "样例学员甲",
          name: "CAIE AS Ch10–15 有机与反应机理阶段模考",
          volName: "CAIE AS Ch10–15 有机与反应机理阶段模考",
          bizType: 1,
          quizCount: 5,
          totalScore: 50,
          examHour: 75,
          scoreText: "44/50 (88%)",
          reportStatus: "已提交",
        },
        {
          key: "mkp:demo-mk-2",
          mockUid: "demo-mk-2",
          reportUid: "",
          studentUid: "S_DEMO_2",
          date: d7,
          student: "样例学员乙",
          name: "IAL U4 动力学与热力学阶段模考",
          volName: "IAL U4 动力学与热力学阶段模考",
          bizType: 1,
          quizCount: 4,
          totalScore: 50,
          examHour: 60,
          scoreText: "39/50 (78%)",
          reportStatus: "待填写",
        },
        {
          key: "mkp:demo-mk-old",
          mockUid: "demo-mk-1",
          reportUid: "demo-rep-1",
          studentUid: "S_DEMO_1",
          date: d35,
          student: "样例学员甲",
          name: "CAIE AS 期中综合阶段模考",
          volName: "CAIE AS 期中综合阶段模考",
          bizType: 1,
          quizCount: 5,
          totalScore: 50,
          examHour: 75,
          scoreText: "41/50 (82%)",
          reportStatus: "已提交",
        },
      ],
    },
    studentMatrix: demoAnalytics.roster.map((r, i) => ({
      name: r.name,
      classType: r.classType,
      system: r.system,
      lastLesson: r.lastLesson,
      subRate: r.subRate,
      recentAcc: r.lastAcc,
      pendingFb: i === 1 ? 1 : 0,
      pendingHwAssign: i === 1 ? 1 : 0,
      pendingHwGrade: i === 0 ? 1 : 0,
      unsubmittedHw: i === 2 ? 1 : 0,
      pendingMock: i === 1 ? 2 : 0,
      whiteboardReady: i <= 1,
      totalPending: i === 1 ? 4 : i === 0 ? 1 : 0,
    })),
  };
}

export function getDemoWorkbenchDetail(kind, id) {
  if (kind === "feedback" && id === "demo-fb-grp") {
    return {
      feedbackId: "demo-fb-grp",
      classType: 4,
      className: "CAIE IGCSE 化学小班(1v3)",
      studentName: "样例学员丙",
      courseName: "CAIE IGCSE 化学",
      startTime: "2026-12-22 18:30:00",
      endTime: "2026-12-22 20:30:00",
      courseStyle: "正常出席",
      testbookContenet: "<p>Ch7 酸碱滴定计算与摩尔浓度换算（含过量反应物判断）</p>",
      review: "<p>本节课重点梳理了滴定实验的操作规范与终点指示剂变色判断，并结合真题演练了 n = c × V 的单位换算（cm³ → dm³）。学员对基本摩尔比换算掌握较稳，但在稀释倍数与多步反滴定中容易遗漏系数比。</p>",
      otherQuestions: "<p>1、课堂表现：听讲专注，板演化学计量计算时步骤工整，能主动核对有效数字位数。</p><p>2、课后学习建议：完成本节 40 分巩固小测，做题前先在题干圈出体积单位与溶液稀释比例，避免漏除 1000。</p>",
      commentsLast: "<p>上次作业得分 37/50（74%），计算思路正确，两处失分集中在有效数字保留位数。</p>",
      assignment: "<p>《IGCSE 酸碱滴定与摩尔计算》共 6 题，总分 40 分。</p>",
      feedbackDict: [
        { id: 45, title: "摄像状态", selectIndex: ["线下课"] },
        { id: 46, title: "上次作业情况", selectIndex: ["已交作业"] },
      ],
    };
  }
  if (kind === "feedback") {
    return {
      feedbackId: id || "demo-fb-1v1",
      classType: 1,
      className: "样例学员甲-CAIE-AS-化学-1v1",
      studentName: "样例学员甲",
      courseName: "CAIE AS 化学",
      startTime: "2026-12-24 13:30:00",
      endTime: "2026-12-24 15:30:00",
      testbookContenet: "<p>Ch15 卤代烃（Halogenoalkanes）：SN1 / SN2 亲核取代机理与消去反应条件对比</p>",
      review: "<p>本节课系统对比了伯、仲、叔卤代烃在 NaOH(aq) 加热回流与 NaOH(ethanolic) 下的竞争路径，重点纠正了弯箭头起止位置（从孤对电子/共价键出发指向缺电子中心）以及偶极标注 δ+ / δ− 的书写细节。</p>",
      studyTips: "<p>本周重点背熟 AgNO₃(aq) + ethanol 鉴别 Cl⁻ / Br⁻ / I⁻ 的沉淀颜色与反应速率对比结论（C–I 键能最低反应最快），完成课后机理专项小测时务必画出完整过渡态与碳正离子中间体。</p>",
      homeworkAccuracy: "<p>上次作业得分 45/50（90.0%），选择全对，结构题仅一处漏写催化剂条件。</p>",
      commentsLast: "<p>亲核取代立体化学步骤清晰，反应条件书写完整度比上周有明显进步。</p>",
      assignment: "<p>《Ch15 卤代烃机理专项小测》共 4 题，满分 30 分。</p>",
      knowledgePoints: 5,
      feedbackDict: [
        { id: 22, title: "课堂表现", selectIndex: ["思维活跃", "笔记工整", "互动积极", "举一反三能力强"] },
        { id: 24, title: "存在问题", selectIndex: ["反应条件偶有漏写"] },
        { id: 40, title: "课堂参与度", selectIndex: ["5"] },
        { id: 41, title: "上课集中程度", selectIndex: ["5"] },
        { id: 42, title: "本节课内容掌握度", selectIndex: ["4"] },
      ],
    };
  }
  if (kind === "report") {
    return {
      uid: id || "demo-rep-1",
      mockUid: "demo-mk-1",
      studentUid: "S_DEMO_1",
      studentName: "样例学员甲",
      name: "CAIE AS Ch10–15 有机与反应机理阶段模考",
      score: "44.0/50.0",
      examHour: 75,
      quizCount: 24,
      templateType: 2,
      mockExamLevel: "A",
      goalMockExamLevel: "A*",
      scoreAlarm: 0,
      achievementValue: 1,
      achievement: "A*",
      recentlyAchievement: "A",
      reasonValue: null,
      remark: null,
      submitTime: "2026-12-20 19:20:00",
      correctTime: "2026-12-20 20:05:00",
      currentMockCreateDate: "2026-12-20",
      corrector: "化学教师",
      learnSituationOptionList: ["1", "4", "5", "9", "14", "18", "21", "23", "26", "29", "33"],
      courseContent: "<p>本阶段系统完成了 CAIE AS 化学 Ch10 周期律、Ch11–12 族元素性质、Ch13 有机导论与同分异构体、Ch14 烷烃与烯烃加成以及 Ch15 卤代烃亲核取代/消去机理的全部考纲内容，并穿插了 2021–2025 年 Paper 1 与 Paper 2 分类真题训练。</p>",
      performanceAndAnalysis: "<p>本次阶段模考总分 44/50（得分率 88%，等级 A）。Paper 1 选择题 19/20 发挥稳健，仅在手性碳计数题因漏看环状对称面丢 1 分；Paper 2 结构题 25/30，反应机理弯箭头与方程式配平准确率高，主要丢分集中在两处：一是自由基取代链终止步骤漏写一种组合；二是文字解释 C–I 键水解速率最快时仅写了原子半径大，未明确落脚到“C–I 键能最低、最易断裂”。</p>",
      arrangeAndSuggest: "<p>后续将进入 Ch16 醇类、Ch17 醛酮及 Ch18 羧酸与酯的有机合成路线整合阶段。建议每次课后用 10 分钟默画一张有机转化思维导图（重点标注试剂与条件），做结构题文字解释时严格按“结构特征 → 键能/作用力变化 → 宏观现象”三步作答，稳步冲击大考 A*。</p>",
    };
  }
  // Demo quiz list for QP & MS PDF preview/testing
  return {
    homeworkUid: id || "demo-hw-1",
    volName: "Ch15 卤代烃机理专项小测",
    homeworkQuizList: [
      {
        quizUid: "demo-q1",
        quizType: 1,
        score: 1,
        source: "9701_s23_qp_12 Q24",
        htmlContent: "<p>Which halogenoalkane undergoes hydrolysis most rapidly when warmed with aqueous silver nitrate in ethanol?</p>",
        options: [
          { option: "A", htmlContent: "<p>CH<sub>3</sub>CH<sub>2</sub>Cl</p>" },
          { option: "B", htmlContent: "<p>CH<sub>3</sub>CH<sub>2</sub>Br</p>" },
          { option: "C", htmlContent: "<p>CH<sub>3</sub>CH<sub>2</sub>I</p>" },
          { option: "D", htmlContent: "<p>(CH<sub>3</sub>)<sub>3</sub>CCl</p>" },
        ],
        answers: [{ content: "C", answerScore: 1 }],
        analysis: [{ htmlContent: "<p>The C–I bond has the lowest bond enthalpy among C–Cl, C–Br and C–I, so 1-iodoethane hydrolyses fastest and forms a yellow precipitate of AgI first.</p>" }],
      },
      {
        quizUid: "demo-q2",
        quizType: 1,
        score: 1,
        source: "9701_w22_qp_11 Q26",
        htmlContent: "<p>When 2-bromobutane is heated under reflux with ethanolic NaOH, how many structural and stereoisomeric alkenes can be formed in total?</p>",
        options: [
          { option: "A", htmlContent: "<p>1</p>" },
          { option: "B", htmlContent: "<p>2</p>" },
          { option: "C", htmlContent: "<p>3</p>" },
          { option: "D", htmlContent: "<p>4</p>" },
        ],
        answers: [{ content: "C", answerScore: 1 }],
        analysis: [{ htmlContent: "<p>Elimination yields but-1-ene plus cis-but-2-ene and trans-but-2-ene (3 isomeric alkenes in total).</p>" }],
      },
      {
        quizUid: "demo-q3",
        quizType: 3,
        score: 0,
        source: "9701_s24_qp_22 Q5",
        htmlContent: "<p>1-bromopropane, CH<sub>3</sub>CH<sub>2</sub>CH<sub>2</sub>Br, reacts with hot aqueous sodium hydroxide to form propan-1-ol.</p>",
        children: [
          {
            quizUid: "demo-q3a",
            quizType: 2,
            quizSeqNo: "a",
            score: 3,
            htmlContent: "<p>Complete the S<sub>N</sub>2 mechanism for this reaction. Include all relevant dipoles, lone pairs and curly arrows, and show the structure of the transition state.</p>",
            answers: [{ htmlContent: "<p>M1: Correct dipole on C<sup>δ+</sup>–Br<sup>δ−</sup> and curly arrow from lone pair on HO<sup>−</sup> to C<sup>δ+</sup>.<br>M2: Curly arrow from C–Br bond to Br.<br>M3: Pentacoordinate transition state [HO···C(H<sub>2</sub>)(C<sub>2</sub>H<sub>5</sub>)···Br]<sup>−</sup> with dashed partial bonds and overall negative charge.</p>", answerScore: 3 }],
            analysis: [{ htmlContent: "<p>Ensure the curly arrow starts cleanly at the oxygen lone pair (not the negative sign) and the transition state carries an overall 1− charge outside square brackets.</p>" }],
          },
          {
            quizUid: "demo-q3b",
            quizType: 2,
            quizSeqNo: "b",
            score: 2,
            htmlContent: "<p>State the reagents and conditions required to convert 1-bromopropane into propene, and write a balanced equation for this reaction.</p>",
            answers: [{ htmlContent: "<p>Reagents &amp; conditions: NaOH (or KOH) dissolved in ethanol, heat under reflux [1].<br>Equation: CH<sub>3</sub>CH<sub>2</sub>CH<sub>2</sub>Br + NaOH → CH<sub>3</sub>CH=CH<sub>2</sub> + NaBr + H<sub>2</sub>O [1].</p>", answerScore: 2 }],
            analysis: [],
          },
        ],
      },
    ],
  };
}

export function buildOrcaRunPrompt({ preset = "daily_all", wb, selectedKeys, teacherNote, nowYmd }) {
  const noteLine = teacherNote?.trim() ? `\n教师补充叮嘱：${teacherNote.trim()}` : "";
  if (preset === "grade_only") {
    const hwCount = wb?.homeworks?.toGrade?.length || 0;
    const mkCount = wb?.mocks?.toGrade?.length || 0;
    return `请执行今日教学工作台【待批改专项 run】（基准日期 ${nowYmd}）：先跑一次 recon 与 grade-fetch-batch，按工作台执行清单将待批作业（当前 ${hwCount} 份）与待批模考（当前 ${mkCount} 份）直派执行岗完成旋正核对、0-token 门禁、提交与服务端回读，最后汇总极简回执（勿顺手跑台账构建或开 swarm）。${noteLine}`;
  }
  if (preset === "post_class") {
    const fbCount = wb?.pendingFeedbacks?.length || 0;
    const hwaCount = wb?.homeworks?.toAssign?.length || 0;
    return `请执行今日教学工作台【课后作业与授课反馈 run】（基准日期 ${nowYmd}）：先跑一次 recon 扫描当日板书切片与本地 OCR，对已结束课次（待发作业 ${hwaCount} 节、待交反馈 ${fbCount} 节）按图/文分流完成板书对齐组卷、0-token 门禁与反馈串行提交回读，最后汇总极简回执。${noteLine}`;
  }
  if (preset === "selected" && selectedKeys?.size) {
    const items = [];
    for (const f of wb?.pendingFeedbacks || []) if (selectedKeys.has(f.key)) items.push(`授课反馈：${f.student} (${f.date} ${f.course})`);
    for (const h of wb?.homeworks?.toAssign || []) if (selectedKeys.has(h.key)) items.push(`布置课后作业：${h.student} (${h.date} ${h.course})`);
    for (const h of wb?.homeworks?.toGrade || []) if (selectedKeys.has(h.key)) items.push(`批改作业：${h.student}《${h.name}》`);
    for (const m of wb?.mocks?.toAssign || []) if (selectedKeys.has(m.key)) items.push(`待布置模考：${m.student}（${m.className}，截止 ${m.due}）`);
    for (const m of wb?.mocks?.toGrade || []) if (selectedKeys.has(m.key)) items.push(`批改模考：${m.student}《${m.name}》`);
    for (const m of wb?.mocks?.toReport || []) if (selectedKeys.has(m.key)) items.push(`填写模考报告：${m.student}《${m.name}》`);
    if (items.length) {
      return `请按教学工作台执行清单定向处理以下勾选任务（基准日期 ${nowYmd}）：\n- ${items.join("\n- ")}\n先做一次 recon 预检，按规范过门禁、串行提交并服务端回读，汇总极简回执。${noteLine}`;
    }
  }
  if (preset !== "daily_all") return "";
  return `请执行教学工作台【日常全量 run】（基准日期 ${nowYmd}）：按工作台执行清单先跑一次 recon 预检今日已上课次板书、待交反馈、待批作业/模考与待填模考报告；常规单按图/文分流直派执行岗完成组卷/批改/反馈/报告、0-token 门禁校验与同账号串行提交回读（遇需确认的空正确率或未定模考范围先停下询问；勿顺手跑台账构建或开 swarm），完成后给极简回执。${noteLine}`;
}

/* ==========================================================================
 * Editorial HTML Sanitizer & Slide-Over Review Drawer (Augustas craft)
 * ========================================================================== */

export function sanitizeEditorialHtml(rawHtml) {
  const input = String(rawHtml || "").trim();
  if (!input) return "";
  if (typeof DOMParser === "undefined") {
    return input.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "");
  }
  const ALLOWED_TAGS = new Set(["P", "BR", "STRONG", "B", "EM", "I", "U", "SUB", "SUP", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "IMG", "DIV", "SPAN", "BLOCKQUOTE"]);
  const doc = new DOMParser().parseFromString(`<div>${input}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  const cleanNode = (node) => {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue || "");
    if (node.nodeType !== 1) return null;
    const tag = node.tagName.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "IFRAME" || tag === "OBJECT") return null;
    const outTag = ALLOWED_TAGS.has(tag) ? tag.toLowerCase() : "span";
    const copy = document.createElement(outTag);
    if (outTag === "img") {
      let src = String(node.getAttribute("src") || "").trim();
      if (src.startsWith("//")) src = `https:${src}`;
      else if (/^http:\/\//i.test(src)) src = src.replace(/^http:\/\//i, "https://");
      if (/^https:\/\//i.test(src)) {
        copy.setAttribute("src", src);
        copy.setAttribute("loading", "lazy");
        copy.setAttribute("alt", node.getAttribute("alt") || "");
      } else {
        return null;
      }
      return copy;
    }
    for (const ch of node.childNodes) {
      const cleaned = cleanNode(ch);
      if (cleaned) copy.appendChild(cleaned);
    }
    if ((outTag === "p" || outTag === "div") && !copy.querySelector("img") && !copy.textContent.replace(/\u00a0/g, "").trim()) {
      return null;
    }
    return copy;
  };
  const frag = document.createElement("div");
  for (const ch of root.childNodes) {
    const cleaned = cleanNode(ch);
    if (cleaned) frag.appendChild(cleaned);
  }
  return frag.innerHTML.trim();
}

function renderRichSection(el, title, rawHtml, { quiet = false } = {}) {
  const safeHtml = sanitizeEditorialHtml(rawHtml);
  if (!safeHtml) return null;
  const body = el("div", { class: "rev-prose" });
  body.innerHTML = safeHtml;
  return el("section", { class: "rev-sec" + (quiet ? " is-quiet" : "") }, [
    el("h3", { class: "rev-sec-title", text: title }),
    body,
  ]);
}

function renderStarRow(el, label, scoreRaw) {
  const n = Math.max(0, Math.min(5, Math.round(Number(scoreRaw) || 0)));
  if (!n) return null;
  return el("div", { class: "rev-star-item" }, [
    el("span", { class: "rev-star-lbl", text: label }),
    el("span", { class: "rev-star-dots", "aria-label": `${label} ${n} 分（满分 5 分）` },
      Array.from({ length: 5 }, (_, idx) =>
        el("span", { class: "rev-dot" + (idx < n ? " is-on" : ""), "aria-hidden": "true" })
      )
    ),
    el("strong", { class: "rev-star-num tabular", text: `${n}/5` }),
  ]);
}

function renderFeedbackDrawerBody(el, detail, meta) {
  const d = detail || {};
  const is1v1 = Number(d.classType ?? meta?.classTypeCode ?? 1) === 1;
  const fdict = Array.isArray(d.feedbackDict) ? d.feedbackDict : [];
  const dictSel = (id) => {
    const row = fdict.find(x => x && Number(x.id) === id);
    return Array.isArray(row?.selectIndex)
      ? row.selectIndex.map(v => String(v == null ? "" : v).trim()).filter(Boolean)
      : [];
  };

  const parts = [];
  const dateLine = [
    String(d.startTime || meta?.date || "").slice(0, 16),
    d.endTime ? String(d.endTime).slice(11, 16) : "",
  ].filter(Boolean).join("–");

  parts.push(el("div", { class: "rev-hero" }, [
    el("div", { class: "rev-hero-top" }, [
      el("span", { class: "rev-kind-pill is-pine", text: is1v1 ? "1v1 授课反馈" : "班课授课反馈" }),
      el("span", { class: "ana-badge is-good", text: "已提交" }),
    ]),
    el("h2", { class: "rev-hero-title", text: `${d.studentName || meta?.student || "学员"} · ${d.courseName || meta?.course || "课程"}` }),
    el("p", { class: "rev-hero-sub tabular", text: [d.className, dateLine].filter(Boolean).join(" · ") }),
  ]));

  if (is1v1) {
    const s40 = dictSel(40)[0];
    const s41 = dictSel(41)[0];
    const s42 = dictSel(42)[0];
    const sKp = d.knowledgePoints;
    const starRows = [
      renderStarRow(el, "课堂参与度", s40),
      renderStarRow(el, "上课集中度", s41),
      renderStarRow(el, "本节掌握度", s42),
      renderStarRow(el, "历史掌握度", sKp),
    ].filter(Boolean);
    if (starRows.length) {
      parts.push(el("div", { class: "rev-stars-grid" }, starRows));
    }

    const goodTags = dictSel(22);
    const warnTags = dictSel(24);
    if (goodTags.length || warnTags.length) {
      const tagGroups = [];
      if (goodTags.length) {
        tagGroups.push(el("div", { class: "rev-tag-group" }, [
          el("span", { class: "rev-tag-lbl", text: "课堂表现" }),
          el("div", { class: "rev-tags" }, goodTags.map(t => el("span", { class: "rev-tag is-sage", text: t }))),
        ]));
      }
      if (warnTags.length) {
        tagGroups.push(el("div", { class: "rev-tag-group" }, [
          el("span", { class: "rev-tag-lbl", text: "关注事项" }),
          el("div", { class: "rev-tags" }, warnTags.map(t => el("span", { class: "rev-tag is-amber", text: t }))),
        ]));
      }
      parts.push(el("section", { class: "rev-sec" }, tagGroups));
    }

    parts.push(
      renderRichSection(el, "授课内容", d.testbookContenet),
      renderRichSection(el, "本次课程与难点分析", d.review),
      renderRichSection(el, "课后学习建议", d.studyTips),
    );
  } else {
    const pills = [
      d.courseStyle ? ["出席状态", d.courseStyle, "is-sage"] : null,
      dictSel(45).length ? ["摄像状态", dictSel(45).join(" / "), "is-slate"] : null,
      dictSel(46).length ? ["上次作业", dictSel(46).join(" / "), dictSel(46)[0]?.includes("未") ? "is-amber" : "is-sage"] : null,
    ].filter(Boolean);
    if (pills.length) {
      parts.push(el("div", { class: "rev-status-row" }, pills.map(([k, v, tone]) =>
        el("div", { class: "rev-status-item" }, [
          el("span", { class: "rev-status-k", text: k }),
          el("span", { class: `rev-tag ${tone}`, text: v }),
        ])
      )));
    }
    parts.push(
      renderRichSection(el, "授课内容", d.testbookContenet),
      renderRichSection(el, "本次课程与难点分析", d.review),
      renderRichSection(el, "课堂表现与课后建议", d.otherQuestions),
    );
  }

  const hwParts = [
    is1v1 ? renderRichSection(el, "上次作业正确率", d.homeworkAccuracy, { quiet: true }) : null,
    renderRichSection(el, "上次作业点评", d.commentsLast, { quiet: true }),
    renderRichSection(el, "本次作业", d.assignment, { quiet: true }),
  ].filter(Boolean);
  if (hwParts.length) {
    parts.push(el("div", { class: "rev-quiet-card" }, hwParts));
  }

  return parts.filter(Boolean);
}

function renderMockReportDrawerBody(el, detail, meta) {
  const d = detail || {};
  const parts = [];

  // Score calculation (trim redundant .0 decimals so hero KPI fits cleanly on one line)
  const trimDec = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
  let scoreStr = String(d.score || meta?.scoreText || "—");
  let pctText = "";
  const mScore = scoreStr.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (mScore) {
    const sc = Number(mScore[1]);
    const tot = Number(mScore[2]);
    scoreStr = `${trimDec(sc)}/${trimDec(tot)}`;
    if (tot > 0) pctText = `${Math.round((sc / tot) * 100)}%`;
  }

  const alarm = Number(d.scoreAlarm) === 1;
  const achMap = { 1: "A*", 2: "A", 3: "B", 4: "C及以下" };
  const reasonMap = { 1: "情感与心理", 2: "学习态度", 3: "学习能力" };
  const achLabel = d.achievement || achMap[Number(d.achievementValue)] || "";
  const reasonLabel = Number(d.achievementValue) === 4
    ? [d.reason || reasonMap[Number(d.reasonValue)], d.remark].filter(Boolean).join(" · ")
    : "";

  parts.push(el("div", { class: "rev-hero rev-hero-report" }, [
    el("div", { class: "rev-hero-top" }, [
      el("span", { class: "rev-kind-pill is-bronze", text: "阶段模考报告" }),
      el("span", { class: `ana-badge ${alarm ? "is-warn" : "is-good"}`, text: alarm ? "成绩预警" : "状态正常" }),
    ]),
    el("h2", { class: "rev-hero-title", text: d.name || meta?.name || "模考报告" }),
    el("p", {
      class: "rev-hero-sub tabular",
      text: [
        d.studentName || meta?.student,
        d.examHour ? `${d.examHour} 分钟` : "",
        String(d.currentMockCreateDate || d.submitTime || meta?.date || "").slice(0, 10),
      ].filter(Boolean).join(" · "),
    }),
    el("div", { class: "rev-report-metrics tabular" }, [
      el("div", { class: "rev-metric-box" }, [
        el("span", { class: "rev-metric-k", text: "模考得分" }),
        el("strong", { class: "rev-metric-v", text: pctText ? `${scoreStr} · ${pctText}` : scoreStr }),
      ]),
      (d.mockExamLevel || d.goalMockExamLevel) ? el("div", { class: "rev-metric-box" }, [
        el("span", { class: "rev-metric-k", text: "当前 → 目标" }),
        el("strong", { class: "rev-metric-v", text: `${d.mockExamLevel || "—"} → ${d.goalMockExamLevel || "—"}` }),
      ]) : null,
      achLabel ? el("div", { class: "rev-metric-box" }, [
        el("span", { class: "rev-metric-k", text: "预估大考" }),
        el("strong", { class: "rev-metric-v", text: achLabel }),
      ]) : null,
    ]),
    reasonLabel ? el("p", { class: "rev-alarm-note", text: `关注说明：${reasonLabel}` }) : null,
  ]));

  const tType = Number(d.templateType || 2);
  if (tType === 2 && Array.isArray(d.learnSituationOptionList) && d.learnSituationOptionList.length) {
    const items = mapLearnSituationList(d.learnSituationOptionList);
    const barPct = { A: 100, B: 66, C: 34, N: 18 };
    const barTone = { A: "is-a", B: "is-b", C: "is-c", N: "is-n" };
    parts.push(el("section", { class: "rev-sec" }, [
      el("h3", { class: "rev-sec-title", text: "学情多维评估" }),
      el("div", { class: "rev-dict-grid" }, items.map(it => {
        const lvl = it.level || "N";
        const pct = barPct[lvl] ?? 34;
        const tone = barTone[lvl] || "is-n";
        return el("div", { class: `rev-dict-cell ${tone}` }, [
          el("div", { class: "rev-dict-head" }, [
            el("span", { class: "rev-dict-name", text: it.project }),
            el("strong", { class: `rev-dict-lvl ${tone}`, text: lvl }),
          ]),
          el("div", { class: "rev-dict-bar" }, [
            el("span", { class: `rev-dict-fill ${tone}`, style: `width:${pct}%` }),
          ]),
          el("span", { class: "rev-dict-perf", text: it.perform }),
        ]);
      })),
    ]));
  } else if (tType === 1) {
    const v1Pills = [
      ["模考等级", d.mockExamLevel],
      ["数学基础", d.mathLevel],
      ["课堂参与", d.classParticipation],
      ["作业完成", d.homeworkCompletion],
      ["英语阅读", d.englishLevel],
      ["英文写作", d.writeLevel],
    ].filter(([, v]) => v);
    if (v1Pills.length) {
      parts.push(el("div", { class: "rev-status-row" }, v1Pills.map(([k, v]) =>
        el("div", { class: "rev-status-item" }, [
          el("span", { class: "rev-status-k", text: k }),
          el("span", { class: "rev-tag is-slate", text: v }),
        ])
      )));
    }
  }

  if (tType === 3 && Array.isArray(d.itemList) && d.itemList.length) {
    for (const item of d.itemList) {
      if (item?.name || item?.content) {
        parts.push(renderRichSection(el, item.name || "评估项", item.content));
      }
    }
  } else {
    parts.push(
      renderRichSection(el, "本阶段教学内容", d.courseContent || d.lessonFeedback),
      renderRichSection(el, "学生表现及模考情况分析", d.performanceAndAnalysis),
    );
    if (Number(d.arrangeAndSuggestType) === 2 && Array.isArray(d.planList) && d.planList.length) {
      const tbl = el("table", { class: "ana-table tabular" }, [
        el("thead", {}, [el("tr", {}, ["知识点", "重点内容", "课时", "备注"].map(h => el("th", { class: "is-left", text: h })))]),
        el("tbody", {}, d.planList.map(p => el("tr", {}, [
          el("td", { class: "is-left", text: p.knowledge || "—" }),
          el("td", { class: "is-left", text: p.keyKnowledge || "—" }),
          el("td", { text: String(p.knowledgeHour ?? "—") }),
          el("td", { class: "is-left ana-cell-muted", text: p.remark || "" }),
        ]))),
      ]);
      parts.push(el("section", { class: "rev-sec" }, [
        el("h3", { class: "rev-sec-title", text: "后续教学计划" }),
        el("div", { class: "ana-table-wrap" }, [tbl]),
      ]));
    } else {
      parts.push(renderRichSection(el, "后续教学计划与学习建议", d.arrangeAndSuggest));
    }
  }

  return parts.filter(Boolean);
}

let activeDrawerCleanup = null;
let drawerReqSeq = 0;

export function closeEditorialReviewDrawer(appRoot) {
  if (activeDrawerCleanup) {
    activeDrawerCleanup();
    activeDrawerCleanup = null;
  }
  const existing = appRoot?.querySelector?.(".rev-drawer-host");
  if (existing) existing.remove();
}

export function openEditorialReviewDrawer({
  appRoot,
  el,
  icon,
  kind,
  meta,
  loadDetail,
  siblings = [],
  onSelectSibling = null,
}) {
  if (!appRoot) return;
  const reqId = ++drawerReqSeq;
  let host = appRoot.querySelector(".rev-drawer-host");
  let drawer;
  let bodyEl;
  let titleEl;

  const currentIdx = () => siblings.findIndex(s => s && s.key === meta?.key);

  const handleClose = () => {
    if (!host) return;
    host.classList.remove("is-open");
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const finish = () => {
      if (activeDrawerCleanup) {
        activeDrawerCleanup();
        activeDrawerCleanup = null;
      }
      host?.remove();
    };
    if (reduced) finish();
    else setTimeout(finish, 240);
  };

  if (!host) {
    const backdrop = el("div", { class: "rev-drawer-backdrop", onClick: handleClose });
    titleEl = el("span", { class: "rev-drawer-head-lbl", text: kind === "report" ? "模考报告" : "授课反馈" });
    const closeBtn = el("button", {
      type: "button",
      class: "rev-drawer-close",
      "aria-label": "关闭抽屉",
      onClick: handleClose,
    }, [icon("close", 16)]);
    const grabber = el("div", { class: "rev-drawer-grabber", "aria-hidden": "true" }, [
      el("span", { class: "sheet-grabber-bar" }),
    ]);
    const head = el("header", { class: "rev-drawer-head" }, [titleEl, closeBtn]);
    bodyEl = el("div", { class: "rev-drawer-body" });
    drawer = el("aside", {
      class: "rev-drawer",
      role: "dialog",
      "aria-modal": "false",
      "aria-label": kind === "report" ? "模考报告查看" : "授课反馈查看",
    }, [grabber, head, bodyEl]);
    host = el("div", { class: "rev-drawer-host" }, [backdrop, drawer]);
    appRoot.appendChild(host);

    const onKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        handleClose();
      } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && siblings.length > 1 && onSelectSibling) {
        const idx = currentIdx();
        if (idx < 0) return;
        const nextIdx = ev.key === "ArrowDown" ? idx + 1 : idx - 1;
        if (nextIdx >= 0 && nextIdx < siblings.length) {
          ev.preventDefault();
          onSelectSibling(siblings[nextIdx]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    activeDrawerCleanup = () => window.removeEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => host.classList.add("is-open"));
  } else {
    drawer = host.querySelector(".rev-drawer");
    titleEl = host.querySelector(".rev-drawer-head-lbl");
    bodyEl = host.querySelector(".rev-drawer-body");
    if (titleEl) titleEl.textContent = kind === "report" ? "模考报告" : "授课反馈";
    if (drawer) drawer.setAttribute("aria-label", kind === "report" ? "模考报告查看" : "授课反馈查看");
    host.classList.add("is-open");
  }

  // Loading skeleton while fetching detail
  bodyEl.replaceChildren(
    el("div", { class: "rev-skeleton" }, [
      el("div", { class: "rev-sk-bar is-short" }),
      el("div", { class: "rev-sk-bar is-title" }),
      el("div", { class: "rev-sk-bar is-full" }),
      el("div", { class: "rev-sk-bar is-full" }),
      el("div", { class: "rev-sk-bar is-mid" }),
    ])
  );
  bodyEl.scrollTop = 0;

  Promise.resolve()
    .then(() => loadDetail())
    .then((detail) => {
      if (reqId !== drawerReqSeq) return;
      const nodes = kind === "report"
        ? renderMockReportDrawerBody(el, detail, meta)
        : renderFeedbackDrawerBody(el, detail, meta);
      bodyEl.replaceChildren(...nodes);
    })
    .catch((err) => {
      if (reqId !== drawerReqSeq) return;
      bodyEl.replaceChildren(
        el("div", { class: "rev-error-box" }, [
          el("p", { text: err?.message || "详情暂不可用，请确认已登录工作台或连接本机桥接。" }),
          el("button", {
            type: "button",
            class: "wb-ghost-btn",
            onClick: () => openEditorialReviewDrawer({ appRoot, el, icon, kind, meta, loadDetail, siblings, onSelectSibling }),
            text: "重试",
          }),
        ])
      );
    });
}

/* ==========================================================================
 * Directory / File Importers & Standalone Teacher Bridge Script Generator
 * ========================================================================== */

export async function scanLocalDirectoryFiles(fileListOrEntries, nowYmd) {
  const folderSet = new Set();
  const whiteboardByStudent = {};
  let parsedAnalytics = null;
  let parsedSchedule = null;

  const mmdd1 = `${Number(nowYmd.slice(5, 7))}.${Number(nowYmd.slice(8, 10))}`;
  const mmdd2 = `${nowYmd.slice(5, 7)}.${nowYmd.slice(8, 10)}`;

  for (const item of fileListOrEntries) {
    const rel = String(item.relativePath || item.webkitRelativePath || item.name || "");
    const parts = rel.split("/").filter(Boolean);
    const firstDir = item.fromPicker ? parts[0] : parts[1];
    if ((rel.endsWith("/") || parts.length > (item.fromPicker ? 1 : 2)) && firstDir && !firstDir.startsWith(".") && firstDir !== "Files" && firstDir !== "-") {
      folderSet.add(firstDir);
      const sub = (item.fromPicker ? parts[1] : parts[2]) || "";
      const fileName = parts.at(-1) || "";
      if ([mmdd1, mmdd2].some(md => sub.startsWith(md) && !/^[0-9]/.test(sub.slice(md.length))) && /\.(png|jpg|jpeg|webp|pdf)$/i.test(fileName)) {
        const head = firstDir.split("-")[0].trim();
        for (const stu of head.split("&")) {
          if (stu.trim()) whiteboardByStudent[stu.trim()] = true;
        }
      }
    }
    const base = (parts.at(-1) || "").toLowerCase();
    if (base === "full_student_data.json" && item.getFile) {
      try {
        const f = await item.getFile();
        parsedAnalytics = JSON.parse(await f.text());
      } catch { /* ignore */ }
    } else if (!parsedAnalytics && base.endsWith(".html") && base.includes("看板") && item.getFile) {
      try {
        const f = await item.getFile();
        parsedAnalytics = extractDashboardJsonFromHtml(await f.text());
      } catch { /* ignore */ }
    } else if (!parsedSchedule && base === "schedule.json" && item.getFile) {
      try {
        const f = await item.getFile();
        const raw = JSON.parse(await f.text());
        if (Array.isArray(raw?.lessons) && Array.isArray(raw?.windowDays)) parsedSchedule = raw;
      } catch { /* ignore */ }
    }
  }

  if (parsedAnalytics) {
    parsedAnalytics = normalizeAnalyticsDataset(parsedAnalytics, [...folderSet]);
  }

  return {
    folderNames: [...folderSet].sort(),
    whiteboardByStudent,
    analytics: parsedAnalytics,
    schedule: parsedSchedule,
  };
}

export async function pickLocalStudentDirectory(nowYmd) {
  if (typeof window.showDirectoryPicker === "function") {
    const dirHandle = await window.showDirectoryPicker({ mode: "read" });
    const entries = [];
    async function walk(handle, prefix, depth) {
      if (depth > 3) return;
      for await (const [name, child] of handle.entries()) {
        if (name.startsWith(".")) continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        if (child.kind === "file") {
          entries.push({ fromPicker: true, relativePath: rel, name, getFile: () => child.getFile() });
        } else if (child.kind === "directory") {
          entries.push({ fromPicker: true, relativePath: `${rel}/`, name });
          if (name !== "node_modules" && name !== "quiz_bank_cache") {
            await walk(child, rel, depth + 1);
          }
        }
      }
    }
    await walk(dirHandle, "", 0);
    return await scanLocalDirectoryFiles(entries, nowYmd);
  }
  return null;
}

export function generateStandaloneTeacherBridgePy(customBotName = "") {
  const currentOrigin = (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null")
    ? window.location.origin
    : "";
  const originList = currentOrigin ? JSON.stringify([currentOrigin]) : "[]";
  const defaultBot = String(customBotName || "").trim() || "教学助手";
  const botLiteral = JSON.stringify(defaultBot);
  return `#!/usr/bin/env python3
"""苏悦 12F 教师本机工作台桥接脚本 (127.0.0.1:18765)"""
from __future__ import annotations
import argparse, datetime as dt, http.server, json, os, secrets, shutil, subprocess, sys
from pathlib import Path

ALLOWED_ORIGINS = set(${originList}) | {"http://127.0.0.1:8000", "http://localhost:8000"}

def find_orca() -> str | None:
    app_bin = Path("/Applications/Orca.app/Contents/Resources/bin/orca")
    return str(app_bin) if app_bin.is_file() else shutil.which("orca")

def list_orca_agents(orca_bin: str | None) -> list[dict]:
    if not orca_bin: return []
    try:
        out = subprocess.check_output([orca_bin, "agent", "list", "--json"], text=True, timeout=6, stderr=subprocess.DEVNULL)
        return json.loads(out).get("result", {}).get("agents", [])
    except Exception:
        return []

def scan_student_root(root: Path, today_ymd: str) -> dict:
    folders, wb, analytics, schedule = [], {}, None, None
    mmdd_short = f"{int(today_ymd[5:7])}.{int(today_ymd[8:10])}"
    mmdd_pad = f"{today_ymd[5:7]}.{today_ymd[8:10]}"
    if root.is_dir():
        for child in sorted(root.iterdir()):
            if not child.is_dir() or child.name.startswith(".") or child.name in {"Files", "-"}: continue
            folders.append(child.name)
            head = child.name.split("-", 1)[0].strip()
            for sub in child.iterdir():
                if sub.is_dir() and (sub.name.startswith(mmdd_short) or sub.name.startswith(mmdd_pad)):
                    if any(p.suffix.lower() in {".png", ".jpg", ".jpeg", ".pdf"} for p in sub.iterdir() if p.is_file()):
                        for stu in head.split("&"):
                            if stu.strip(): wb[stu.strip()] = True
        ledger_json = root / "Files/AI工具与缓存/ledger_data/full_student_data.json"
        if ledger_json.is_file():
            try: analytics = json.loads(ledger_json.read_text(encoding="utf-8"))
            except Exception: pass
    if (root / "schedule.json").is_file():
        try:
            schedule = json.loads((root / "schedule.json").read_text(encoding="utf-8"))
            for private in ("localBridge", "preferenceSync"): schedule.pop(private, None)
        except Exception: schedule = None
    return {"folders": folders, "whiteboardByStudent": wb, "rawAnalytics": analytics, "schedule": schedule}

def main() -> int:
    ap = argparse.ArgumentParser(description="苏悦 12F 教师本机桥接服务")
    ap.add_argument("--port", type=int, default=18765)
    ap.add_argument("--student-root", type=Path, default=Path.home() / "Desktop" / "Student")
    ap.add_argument("--sync-dir", type=Path)
    ap.add_argument("--bot", default=${botLiteral})
    ap.add_argument("--token", default="")
    args = ap.parse_args()
    sync = None
    if args.sync_dir:
        if not (args.sync_dir / "sync_schedule.py").is_file(): ap.error("未找到 sync_schedule.py")
        sys.path.insert(0, str(args.sync_dir.resolve()))
        import sync_schedule as sync
    token = args.token.strip() or secrets.token_urlsafe(18)
    orca_bin = find_orca()
    print(f"苏悦 12F 本机桥接已启动 127.0.0.1:{args.port} | 令牌: {token}", flush=True)
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def _origin(self):
            orig = (self.headers.get("Origin") or "").rstrip("/")
            return orig if orig in ALLOWED_ORIGINS or orig.startswith(("http://127.0.0.1:", "http://localhost:")) else None
        def _send(self, code, obj):
            orig = self._origin()
            self.send_response(code)
            if orig:
                self.send_header("Access-Control-Allow-Origin", orig)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
                self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if code != 204: self.wfile.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
        def _authed(self): return self.headers.get("Authorization") == f"Bearer {token}"
        def do_OPTIONS(self): self._send(204, {})
        def do_GET(self):
            if not self._origin() or not self._authed(): return self._send(403, {"ok": False, "error": "unauthorized"})
            if self.path == "/v1/health":
                agents = list_orca_agents(orca_bin)
                target = next((a for a in agents if a.get("title") == args.bot or a.get("workspace") == args.bot), None)
                return self._send(200, {"ok": True, "mode": "teacher", "orcaInstalled": bool(orca_bin), "orcaBotReady": bool(target), "orcaState": target.get("state") if target else None, "studentRootExists": args.student_root.is_dir(), "requiresToken": True})
            if self.path == "/v1/state":
                today = dt.datetime.now().strftime("%Y-%m-%d")
                scan = scan_student_root(args.student_root, today)
                agents = list_orca_agents(orca_bin)
                return self._send(200, {"ok": True, "updatedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "folderNames": scan["folders"], "whiteboardByStudent": scan["whiteboardByStudent"], "analytics": scan["rawAnalytics"], "schedule": scan["schedule"], "orcaAgents": [{"title": a.get("title"), "workspace": a.get("workspace"), "state": a.get("state")} for a in agents if args.bot in (a.get("title"), a.get("workspace"))]})
            self._send(404, {"ok": False, "error": "not_found"})
        def do_POST(self):
            if not self._origin() or not self._authed(): return self._send(401, {"ok": False, "error": "unauthorized"})
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}") if length else {}
            if self.path == "/v1/refresh": self.path = "/v1/state"; return self.do_GET()
            if self.path == "/v1/orca/run":
                if not orca_bin: return self._send(503, {"ok": False, "error": "orca_missing", "message": "未检测到 Orca 客户端"})
                bot = args.bot
                prompt = str(body.get("prompt") or "").strip()
                if not prompt or prompt.startswith("-"): return self._send(400, {"ok": False, "error": "empty_prompt"})
                subprocess.run([orca_bin, "open", "--new-window", "--bot", bot], capture_output=True, timeout=10)
                agents = list_orca_agents(orca_bin)
                target = next((a for a in agents if a.get("kind") == "chat" and bot in (a.get("title"), a.get("workspace")) and a.get("orcaSessionId")), None)
                if not target: return self._send(404, {"ok": False, "error": "bot_not_found", "message": f"未找到 {bot} 会话"})
                sid = f"orca_session_id:{target['orcaSessionId']}"
                proc = subprocess.run([orca_bin, "agent", "send", sid, prompt, "--json"], text=True, capture_output=True, timeout=12)
                if proc.returncode != 0: return self._send(502, {"ok": False, "error": "send_failed"})
                return self._send(200, {"ok": True, "bot": bot, "sessionId": target["orcaSessionId"], "message": f"已投递至 {bot}"})
            self._send(404, {"ok": False, "error": "not_found"})
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    try: srv.serve_forever()
    except KeyboardInterrupt: return 0

if __name__ == "__main__":
    raise SystemExit(main())
`;
}

export function downloadTeacherBridgeScript(customBotName = "") {
  const blob = new Blob([generateStandaloneTeacherBridgePy(customBotName)], { type: "text/x-python;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "suyue_teacher_bridge.py";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ==========================================================================
 * Workbench View Renderer (Obsidian Pine Run Capsule + Pending/30d Stream)
 * ========================================================================== */

export function formatWorkbenchItemTitle(studentRaw, courseRaw) {
  const student = String(studentRaw || "").trim();
  const rawCourse = String(courseRaw || "").trim();
  const rawFull = [student, rawCourse].filter(Boolean).join(" · ");
  let course = rawCourse;
  if (student && course) {
    const esc = student.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    course = course.replace(new RegExp(`^${esc}(?:\\s*[-·—:：]+\\s*|\\s+)`), "").trim();
  }
  course = course
    .replace(/^英联邦学科[-·\s]*ALEVEL[-·\s]*/i, "A-Level ")
    .replace(/^英联邦学科[-·\s]*IGCSE[-·\s]*/i, "IGCSE ")
    .replace(/^英联邦学科[-·\s]*/i, "")
    .replace(/^ALEVEL[-·\s]+/i, "A-Level ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { student, course, rawFull };
}

export function formatTasksTabBadgeCount(pendingCount, scanIssue = null) {
  if (scanIssue) return "";
  if (pendingCount === null || pendingCount === undefined || pendingCount === "") return "";
  const n = typeof pendingCount === "number" ? pendingCount : Number(pendingCount);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.floor(n));
}

export function renderWorkbenchView(root, {
  el, icon, wb, bridgeInfo, viewState, nowYmd, topSlot = null,
  onUpdateState, onRunOrca, onNoteInput, onRefreshBridge, onOpenSetup, onLoadDemo,
  onOpenStudentAnalytics, onViewFeedback, onDownloadPaper, onViewMockReport, onReview, homeworkResults = [],
  scanIssue = null, snapshotAt = "", mobileRefresh = null,
}) {
  const ui = viewState;
  root.replaceChildren();

  const bridgeConnected = Boolean(bridgeInfo?.reachable && bridgeInfo?.authenticated);
  const orcaBotLabel = bridgeInfo?.botName || "白费劲";
  const orcaAgents = bridgeInfo?.orcaAgents || [];
  const mainBot = orcaAgents.find(a => a.title === orcaBotLabel || a.workspace === orcaBotLabel);
  const isWorking = Boolean(ui.running || mainBot?.state === "working");
  const hasNote = Boolean(ui.teacherNote && ui.teacherNote.trim());
  const noteOpen = Boolean(ui.noteOpen);

  const runTooltip = isWorking
    ? `${orcaBotLabel} 运行中`
    : bridgeConnected
      ? `在 Orca「${orcaBotLabel}」执行日常全量 Run`
      : `点击执行或复制完整 Run 指令`;

  const command = () => buildOrcaRunPrompt({
    preset:"daily_all", wb, selectedKeys:ui.selectedKeys, teacherNote:ui.teacherNote, nowYmd,
  });
  const preview = el("textarea", {class:"wb-command", readonly:true, rows:3, "aria-label":"完整 Run 指令"});
  preview.value = command();
  const pane = (child, open) => el("div", {class:"wb-disclosure", "data-open":String(Boolean(open)), inert:!open},
    [el("div", {class:"wb-clip"}, [child])]);
  const commandPane = pane(preview, ui.commandOpen);
  const toggle = (button, panel, key, input) => {
    const open = ui[key] = !ui[key];
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("is-active", open);
    panel.dataset.open = String(open);
    panel.inert = !open;
    if (open && input === noteInput) autoSizeNote();
    (open ? input : button).focus({preventScroll:true});
  };
  const cmdLabel = el("span", {class:"wb-cmd-lbl sr-only", text:"终端日志与指令", role:"status"});
  const cmdBtn = el("button", {
    type:"button", class:"wb-icon-btn wb-cmd-btn" + (ui.commandOpen ? " is-active" : "") + (isWorking ? " is-pulsing" : ""),
    "aria-expanded":String(Boolean(ui.commandOpen)),
    "aria-label":"终端日志与 Run 指令",
    title:"终端日志与 Run 指令",
    onClick:async () => {
      toggle(cmdBtn,commandPane,"commandOpen",preview);
      if (!ui.commandOpen) return;
      await copyCommand();
    }
  }, [icon("command", 16), cmdLabel]);
  let copyTimer, copyRevision = 0;
  async function copyCommand() {
    const revision = ++copyRevision;
    clearTimeout(copyTimer);
    const result = await onRunOrca({preset:"daily_all",teacherNote:ui.teacherNote || "",copyOnly:true});
    if (revision !== copyRevision) return;
    cmdLabel.textContent = result?.ok ? "已复制" : "失败";
    cmdBtn.dataset.copied = String(Boolean(result?.ok));
    if (!result?.ok && ui.commandOpen) preview.select();
    copyTimer = setTimeout(() => {
      cmdLabel.textContent = "终端日志与指令";
      cmdBtn.dataset.copied = "false";
    }, 1100);
  }
  const retry = el("button", {type:"button",class:"wb-tool-btn",text:"复制",onClick:copyCommand});
  commandPane.firstChild.append(retry);

  // In-place morphing Run primary button (idle ▶ 运行 -> working spinner -> done ✓ 1.8s -> idle; failed red dot retryable)
  let runResetTimer = null;
  let runBusyLocal = false;
  const runGlyphEl = el("span", { class: "wb-run-glyph", "aria-hidden": "true" }, [
    createPureActionIconSvg(isWorking ? "spinner" : "play"),
  ]);
  const runTextEl = el("span", { class: "wb-run-text", role: "status", text: isWorking ? "" : "运行" });
  const setRunPhase = (phase, label = "运行") => {
    runBtn.dataset.phase = phase;
    runBtn.classList.toggle("is-working", phase === "working");
    runBtn.classList.toggle("is-done", phase === "done");
    runBtn.classList.toggle("is-error", phase === "error");
    if (phase === "working") {
      runGlyphEl.replaceChildren(createPureActionIconSvg("spinner"));
      runTextEl.textContent = "";
    } else if (phase === "done") {
      runGlyphEl.replaceChildren(createPureActionIconSvg("done"));
      runTextEl.textContent = "";
    } else {
      runGlyphEl.replaceChildren(createPureActionIconSvg("play"));
      runTextEl.textContent = label;
    }
  };
  const runBtn = el("button", {
    type: "button",
    class: "wb-run-btn" + (isWorking ? " is-working" : "") + (bridgeConnected ? " is-live" : ""),
    disabled: Boolean(ui.running),
    "data-phase": isWorking ? "working" : "idle",
    "data-copied": "false",
    title: runTooltip,
    "aria-label": isWorking ? "运行中" : "运行工作台任务",
    onClick: async () => {
      if (runBusyLocal || runBtn.disabled) return;
      runBusyLocal = true;
      if (runResetTimer) { clearTimeout(runResetTimer); runResetTimer = null; }
      setRunPhase("working");
      try {
        const res = await onRunOrca({ preset: "daily_all", teacherNote: ui.teacherNote || "", copyOnly: false });
        if (["copied", "copy_failed"].includes(res?.mode)) {
          runBtn.dataset.copied = String(res.ok);
          setRunPhase(res.ok ? "done" : "error", res.ok ? "" : "重试");
          runResetTimer = setTimeout(() => {
            runBtn.dataset.copied = "false";
            setRunPhase("idle", "运行");
            runBusyLocal = false;
          }, 1800);
          return;
        }
        if (res?.ok === false) {
          setRunPhase("error", "重试");
        } else if (res?.mode !== "receipt") {
          setRunPhase("done");
          runResetTimer = setTimeout(() => {
            setRunPhase("idle", "运行");
          }, 1800);
        }
      } catch {
        setRunPhase("error", "重试");
      } finally {
        if (!runResetTimer) runBusyLocal = false;
      }
    },
  }, [
    runGlyphEl,
    runTextEl,
  ]);

  // Layer 1: Single-row 44px primary topbar — Left [待办 3 | 作业], Right [▶ 运行] [✎] [>_] [◷]
  const noteBtn = el("button", {
    type: "button",
    class: "wb-icon-btn wb-note-btn" + (noteOpen ? " is-active" : "") + (hasNote ? " has-dot" : ""),
    title: "补充备注",
    "aria-label": "补充备注",
    "aria-expanded": String(noteOpen),
    onClick: e => toggle(e.currentTarget,notePane,"noteOpen",noteInput),
  }, [icon("note", 16)]);

  const historyBtn = el("button", {
    type: "button",
    class: "wb-icon-btn wb-history-btn",
    title: "批次历史与查询",
    "aria-label": "批次历史与查询",
    "aria-expanded": "false",
    onClick: () => {
      const details = root.querySelector(".receipt-box");
      if (details) {
        details.open = !details.open;
        historyBtn.setAttribute("aria-expanded", String(details.open));
        historyBtn.classList.toggle("is-active", details.open);
        if (details.open) details.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else {
        const queryBtn = root.querySelector(".receipt-query-btn");
        queryBtn?.click();
      }
    },
  }, [icon("history", 16)]);

  const fbPendingPre = wb?.pendingFeedbacks?.length || 0;
  const hwPendingPre = (wb?.homeworks?.toAssign?.length || 0) + (wb?.homeworks?.toGrade?.length || 0);
  const mkPendingPre = (wb?.mocks?.toAssign?.length || 0) + (wb?.mocks?.toGrade?.length || 0) + (wb?.mocks?.toReport?.length || 0);
  const allPendingPre = fbPendingPre + hwPendingPre + mkPendingPre;

  // Inject single total pending count inside the "待办" tab in topSlot
  if (topSlot) {
    const tasksTabBtn = topSlot.querySelector('[data-mobile-wb-tab="tasks"]');
    if (tasksTabBtn) {
      const badgeText = formatTasksTabBadgeCount(wb ? allPendingPre : null, scanIssue);
      const tabChildren = [el("span", { class: "wb-seg-label", text: "待办" })];
      if (badgeText) {
        tabChildren.push(el("span", { class: "wb-seg-count tabular", text: badgeText }));
      }
      tasksTabBtn.replaceChildren(...tabChildren);
    }
  }

  const actionBar = el("header", { class: "wb-action-bar", "aria-label": "工作台操作栏" }, [
    el("div", { class: "wb-bar-left" }, [topSlot]),
    el("div", { class: "wb-bar-tools" }, [
      runBtn,
      el("div", {class:"wb-icon-group"}, [
        mobileRefresh ? el("button", {
          type:"button", class:"wb-icon-btn wb-refresh-btn",
          "aria-label":"刷新工作台", "aria-busy":String(ui.refreshing), title:"刷新工作台",
          disabled:ui.refreshing, onClick:mobileRefresh,
        }, [icon("refresh", 16)]) : null,
        noteBtn,
        cmdBtn,
        historyBtn,
      ]),
    ]),
  ]);

  let composing = false;
  let noteSubmitting = false;
  const autoSizeNote = () => {
    if (!noteInput?.style) return;
    noteInput.style.height = "auto";
    if (noteInput.scrollHeight > 0) {
      noteInput.style.height = `${Math.max(38, Math.min(noteInput.scrollHeight, 136))}px`;
    }
  };
  const submitNote = () => {
    if (composing || noteSubmitting || noteSubmit.disabled || !noteInput.value.trim()) return;
    noteSubmitting = true;
    noteSubmit.disabled = true;
    noteInput.blur();
    scroll.scrollTop = 0;
    Promise.resolve(onRunOrca({preset:"daily_all",teacherNote:noteInput.value,submitNote:true}))
      .finally(() => {
        noteSubmitting = false;
        onNoteInput?.();
      });
  };
  const noteSubmit = el("button", {
    type:"button", class:"wb-note-submit", text:"附备注执行", disabled:true,
    title:"提交备注并立即执行 Run", onClick:submitNote,
  });
  const noteInput = el("textarea", {
    class:"wb-note-input", maxlength:300, rows:1, autocomplete:"off",
    placeholder:"补充备注，Enter 执行 · Shift+Enter 换行", "aria-label":"补充备注",
    onCompositionStart:()=>{composing=true;},
    onCompositionEnd:()=>{composing=false;},
    onKeydown:event=>{
      if (event.key==="Escape" && ui.noteOpen) {
        event.preventDefault();
        toggle(noteBtn, notePane, "noteOpen", noteInput);
        return;
      }
      if (event.key!=="Enter" || event.shiftKey || composing || event.isComposing || event.keyCode===229) return;
      event.preventDefault();
      if (!event.repeat) submitNote();
    },
    onInput:() => {
      ui.teacherNote = noteInput.value;
      autoSizeNote();
      preview.value = command();
      noteBtn.classList.toggle("has-dot", Boolean(ui.teacherNote.trim()));
      onNoteInput?.();
    },
  });
  noteInput.value = ui.teacherNote || "";
  const noteCloseBtn = el("button", {
    type:"button",
    class:"wb-note-clear",
    "aria-label":"关闭备注",
    title:"关闭备注",
    onClick:() => {
      if (ui.noteOpen) toggle(noteBtn, notePane, "noteOpen", noteInput);
    },
  }, [icon("close",14)]);
  const noteActions = el("div", { class: "wb-note-actions" }, [noteCloseBtn, noteSubmit]);
  const noteBar = el("div", {class:"wb-note-bar"}, [
    noteInput,
    noteActions,
    el("span",{class:"wb-note-status",role:"status",text:""}),
  ]);
  const notePane = pane(noteBar, noteOpen);
  if (noteOpen) autoSizeNote();
  const scroll = el("div", { class: "wb-scroll" });
  root.append(...[actionBar, notePane, commandPane, scroll].filter(Boolean));

  // Optional demo tag or latest run receipt (peach agent strip removed; running state lives in Run capsule)
  if (wb?.isDemo || ui.lastRunReceipt) {
    scroll.append(el("div", { class: "wb-micro-meta" }, [
      wb?.isDemo ? el("span", { class: "wb-meta-tag", text: "样例" }) : null,
      wb?.isDemo ? el("button", { type: "button", class: "wb-inline-link", onClick: onOpenSetup, text: "接入真实数据" }) : null,
      ui.lastRunReceipt ? el("span", { class: "wb-receipt-text", text: ui.lastRunReceipt }) : null,
    ]));
  }

  if (!wb) {
    scroll.append(
      el("section", { class: "wb-guide-card" }, [
        el("h2", { text: "接入工作台数据源" }),
        el("div", { class: "wb-req-grid" }, [
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "本机桥接" }),
            el("span", { text: "127.0.0.1 实时扫描 + Orca 派单" }),
          ]),
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "本地目录" }),
            el("span", { text: "直读学生文件夹、板书与学情 JSON" }),
          ]),
        ]),
        el("div", { class: "wb-guide-actions" }, [
          el("button", { type: "button", class: "wb-primary-btn", onClick: onOpenSetup }, ["数据源接入"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: downloadTeacherBridgeScript }, ["下载桥接 (.py)"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: onLoadDemo }, ["载入样例数据"]),
        ]),
      ])
    );
    return;
  }

  const unknown = Boolean(scanIssue);
  const countText = n => unknown ? "—" : String(n);
  if (unknown) {
    const stamp = (snapshotAt || wb.updatedAt || "").slice(0, 16).replace("T", " ");
    scroll.append(el("div", { class: "wb-micro-meta", role: "status" }, [
      el("span", { text: scanProblem(scanIssue) + "，待办数量未知" }),
      el("span", { text: stamp ? "上次同步 " + stamp : "尚未同步" }),
      scanIssue !== "scanning" ? el("button", { type: "button", class: "wb-inline-link",
        text: "仅重试扫描", disabled: ui.refreshing, onClick: () => onRefreshBridge() }) : null,
    ]));
  }
  if (wb.historyIncomplete) scroll.append(el("p", { class: "wb-empty-line", role: "status",
    text: "成绩同步未完成 · 上次记录 " + (wb.ledgerAt || "") }));
  const fbPending = wb.pendingFeedbacks?.length || 0;
  const hwAssignCount = wb.homeworks?.toAssign?.length || 0;
  const hwGradeCount = wb.homeworks?.toGrade?.length || 0;
  const hwPending = hwAssignCount + hwGradeCount;
  const mkAssignCount = wb.mocks?.toAssign?.length || 0;
  const mkGradeCount = wb.mocks?.toGrade?.length || 0;
  const mkReportCount = wb.mocks?.toReport?.length || 0;
  const mkTotalPending = mkAssignCount + mkGradeCount + mkReportCount;
  const stuCount = wb.studentMatrix?.length || 0;
  const allPending = fbPending + hwPending + mkTotalPending;

  // Stage 2: Compact numeric filter bar (36px, no heavy white card wrapper; left filters, right 学生 24)
  const sectionTab = ui.sectionTab || "all";
  const filterTabs = [
    { id: "all", label: "全部", count: allPending, pending: allPending > 0 },
    { id: "feedback", label: "反馈", count: fbPending, pending: fbPending > 0 },
    { id: "homework", label: "作业", count: hwPending, pending: hwPending > 0 },
    { id: "mock", label: "模考", count: mkTotalPending, pending: mkTotalPending > 0 },
  ];
  const makeFilterBtn = (item) => el("button", {
    type: "button",
    role: "tab",
    class: "wb-metric-btn" + (sectionTab === item.id ? " is-active" : "") + (item.pending ? " has-pending" : ""),
    "aria-selected": String(sectionTab === item.id),
    "data-wb-filter": item.id,
    onClick: () => onUpdateState({ sectionTab: item.id }),
  }, [
    el("span", { class: "wb-metric-lbl", text: item.label }),
    el("strong", { class: "wb-metric-num tabular", text: item.id === "students" ? String(item.count) : countText(item.count) }),
  ]);

  scroll.append(
    el("div", { class: "wb-metric-strip is-flat-bar", role: "tablist", "aria-label": "任务筛选" }, [
      el("div", { class: "wb-filter-left" }, filterTabs.map(makeFilterBtn)),
      el("div", { class: "wb-filter-right" }, [
        makeFilterBtn({ id: "students", label: "学生", count: stuCount, pending: false }),
      ]),
    ])
  );

  // 30-day cutoff with per-tab "加载更早" expansion
  const cutoff30 = minusDaysYmd(nowYmd, 30);
  const expanded = ui.historyExpanded || (ui.historyExpanded = {});

  const sliceByWindow = (list, tabKey) => {
    const arr = Array.isArray(list) ? list : [];
    const showAll = Boolean(expanded[tabKey]);
    if (showAll || !cutoff30) {
      return { visible: arr, hasMore: false, hiddenCount: 0 };
    }
    const within = arr.filter(x => !x.date || x.date >= cutoff30 || x.gradedAt >= cutoff30 || x.submittedAt >= cutoff30);
    const hiddenCount = arr.length - within.length;
    return { visible: within, hasMore: hiddenCount > 0, hiddenCount };
  };

  // Layer 3 Row renderer: fixed 44px category tag (in unified view), cleaned student + course + time, monochrome 14px board icon, single low-sat status badge
  const renderTaskRow = ({
    category = "",
    badgeText,
    badgeTone,
    student = "",
    course = "",
    title = "",
    meta = "",
    hasWhiteboard = false,
    actions = [],
    onRowClick = null,
    active = false,
  }) => {
    const formatted = student
      ? formatWorkbenchItemTitle(student, course)
      : { student: title, course: "", rawFull: title };
    return el("div", {
      class: "wb-task-row" + (onRowClick ? " is-clickable" : "") + (active ? " is-reviewing" : ""),
      tabIndex: onRowClick ? 0 : null,
      role: onRowClick ? "button" : null,
      onClick: onRowClick ? (ev) => {
        if (ev.target.closest("button, a, input")) return;
        if (window.getSelection?.().toString()) return;
        onRowClick();
      } : null,
      onKeydown: onRowClick ? (ev) => {
        if (ev.target === ev.currentTarget && ["Enter", " "].includes(ev.key)) {
          ev.preventDefault();
          onRowClick();
        }
      } : null,
    }, [
      category ? el("span", { class: "wb-row-cat", text: category }) : null,
      el("div", { class: "wb-task-main", title: formatted.rawFull || undefined }, [
        el("strong", { class: "wb-row-student", text: formatted.student }),
        formatted.course ? el("span", { class: "wb-row-course", text: formatted.course }) : null,
        meta ? el("span", { class: "wb-task-meta tabular", text: meta }) : null,
      ]),
      el("div", { class: "wb-task-tags" }, [
        hasWhiteboard ? el("span", {
          class: "wb-board-ready",
          title: "已有板书",
          "aria-label": "已有板书",
        }, [icon("board", 14)]) : null,
        badgeText ? el("span", { class: `ana-badge wb-status-badge ${badgeTone}`, text: badgeText }) : null,
        actions.length ? el("div", { class: "wb-act-cluster" }, actions) : null,
      ]),
    ]);
  };

  const renderLoadMore = (tabKey, hiddenCount) => el("div", { class: "wb-load-more-row" }, [
    el("button", {
      type: "button",
      class: "wb-load-more-btn",
      onClick: () => {
        expanded[tabKey] = true;
        onUpdateState({ historyExpanded: { ...expanded } });
      },
      text: `加载更早（+${hiddenCount}）`,
    }),
  ]);

  const groups = [];
  const unifiedRows = [];

  // 1. FEEDBACKS
  if (sectionTab === "all" || sectionTab === "feedback") {
    const pendingRows = (wb.pendingFeedbacks || []).map(f => renderTaskRow({
      category: sectionTab === "all" ? "反馈" : "",
      badgeText: "待交",
      badgeTone: "is-warn",
      student: f.student,
      course: f.course || "课程",
      meta: [f.date?.slice(5), f.time].filter(Boolean).join(" "),
      hasWhiteboard: Boolean(f.hasWhiteboard),
    }));

    if (sectionTab === "all") {
      unifiedRows.push(...pendingRows);
    } else {
      const completedSrc = Array.isArray(wb.completedFeedbacks) && wb.completedFeedbacks.length
        ? wb.completedFeedbacks
        : (wb.recentFeedbacks || []);
      const { visible: visCompleted, hasMore, hiddenCount } = sliceByWindow(completedSrc, "feedback");

      const historyRows = visCompleted.map(f => {
        const canView = Boolean(f.feedbackId && onViewFeedback);
        const openFb = canView ? () => onViewFeedback(f, visCompleted) : null;
        return renderTaskRow({
          badgeText: "已交",
          badgeTone: "is-good",
          student: f.student,
          course: f.course || "课程",
          meta: [f.date?.slice(5), f.time, f.classType].filter(Boolean).join(" · "),
          onRowClick: openFb,
          actions: canView ? [
            createPureActionButton(el, { kind: "feedback", onTrigger: openFb }),
          ] : [],
        });
      });

      if (pendingRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "待办" }),
            el("small", { class: "tabular", text: countText(fbPending) }),
          ]),
          el("div", { class: "wb-task-list" }, pendingRows),
        ]));
      }
      if (historyRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "历史" }),
            el("small", { class: "tabular", text: String(historyRows.length) }),
          ]),
          el("div", { class: "wb-task-list" }, historyRows),
          hasMore ? renderLoadMore("feedback", hiddenCount) : null,
        ]));
      }
      if (!pendingRows.length && !historyRows.length) {
        groups.push(el("p", { class: "wb-empty-line", text: "暂无反馈记录" }));
      }
    }
  }

  // 2. HOMEWORKS
  if (sectionTab === "all" || sectionTab === "homework") {
    const hwActionBtns = (h) => {
      if (!h.homeworkUid || !onDownloadPaper) return [];
      const isBiz3 = Number(h.bizType) === 3;
      return [
        createPureActionButton(el, {
          kind: "qp",
          onTrigger: () => onDownloadPaper({ source: "homework", kind: "qp", item: h }),
        }),
        createPureActionButton(el, {
          kind: "ms",
          mutedTip: isBiz3 && !h.answerFile ? "" : "",
          onTrigger: () => onDownloadPaper({ source: "homework", kind: "ms", item: h }),
        }),
      ];
    };

    const pendingRows = [
      ...(wb.homeworks?.toGrade || []).map(h => renderTaskRow({
        category: sectionTab === "all" ? "作业" : "",
        badgeText: "待批",
        badgeTone: "is-warn",
        student: h.student,
        course: h.name,
        meta: h.date?.slice(5) || "",
        actions: hwActionBtns(h),
      })),
      ...(wb.homeworks?.toAssign || []).map(h => renderTaskRow({
        category: sectionTab === "all" ? "作业" : "",
        badgeText: "待发",
        badgeTone: "is-mid",
        student: h.student,
        course: h.course,
        meta: [h.date?.slice(5), h.time].filter(Boolean).join(" "),
        hasWhiteboard: Boolean(h.hasWhiteboard),
      })),
    ];

    if (sectionTab === "all") {
      unifiedRows.push(...pendingRows);
    } else {
      const pubSrc = Array.isArray(wb.homeworks?.published) ? wb.homeworks.published : [];
      const gradeUids = new Set((wb.homeworks?.toGrade || []).map(x => x.homeworkUid || x.paperId).filter(Boolean));
      const pubDeduped = homeworkHistory(pubSrc, homeworkResults).filter(h => h.result || !gradeUids.has(h.homeworkUid));
      const { visible: visPub, hasMore, hiddenCount } = sliceByWindow(pubDeduped, "homework");

      const historyRows = [
        ...visPub.map(h => renderTaskRow({
          badgeText: h.result ? `已批 ${h.score ?? "—"} / ${h.total ?? "—"}`
            : h.totalScore ? `${h.totalScore}分` : (Number(h.bizType) === 3 ? "资料" : "已发"),
          badgeTone: h.result ? "is-good" : "is-muted",
          student: h.student,
          course: h.name,
          meta: [h.assignedAt ? h.assignedAt.slice(5, 10) + " 布置" : h.date?.slice(5),
            h.submittedAt && h.submittedAt.slice(5, 10) + " 交", h.gradedAt && h.gradedAt.slice(5, 10) + " 批",
            !h.result && h.quizCount ? `${h.quizCount}题` : ""].filter(Boolean).join(" · "),
          actions: h.result && onReview ? [el("button", { type: "button", class: "wb-inline-link",
            text: "讲评", onClick: () => onReview(h.result) }), ...hwActionBtns(h)] : hwActionBtns(h),
        })),
        ...(!pubDeduped.length ? (wb.homeworks?.unsubmitted || []).map(h => renderTaskRow({
          badgeText: "未交",
          badgeTone: "is-muted",
          student: h.student,
          course: h.name,
          meta: h.date?.slice(5) || "",
          actions: hwActionBtns(h),
        })) : []),
      ];

      if (pendingRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "待办" }),
            el("small", { class: "tabular", text: countText(hwPending) }),
          ]),
          el("div", { class: "wb-task-list" }, pendingRows),
        ]));
      }
      if (historyRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "历史" }),
            el("small", { class: "tabular", text: String(historyRows.length) }),
          ]),
          el("div", { class: "wb-task-list" }, historyRows),
          hasMore ? renderLoadMore("homework", hiddenCount) : null,
        ]));
      }
      if (!pendingRows.length && !historyRows.length) {
        groups.push(el("p", { class: "wb-empty-line", text: "暂无作业记录" }));
      }
    }
  }

  // 3. MOCK EXAMS & REPORTS
  if (sectionTab === "all" || sectionTab === "mock") {
    const mockActionBtns = (m, siblings = []) => {
      const btns = [];
      if (m.mockUid && onDownloadPaper) {
        btns.push(
          createPureActionButton(el, {
            kind: "qp",
            onTrigger: () => onDownloadPaper({ source: "mock", kind: "qp", item: m }),
          }),
          createPureActionButton(el, {
            kind: "ms",
            onTrigger: () => onDownloadPaper({ source: "mock", kind: "ms", item: m }),
          })
        );
      }
      if (m.reportUid && m.studentUid && m.mockUid && onViewMockReport) {
        btns.push(
          createPureActionButton(el, {
            kind: "report",
            onTrigger: () => onViewMockReport(m, siblings),
          })
        );
      }
      return btns;
    };

    const pendingRows = [
      ...(wb.mocks?.toAssign || []).map(m => renderTaskRow({
        category: sectionTab === "all" ? "模考" : "",
        badgeText: "待发",
        badgeTone: "is-warn",
        student: m.student,
        course: m.className,
        meta: m.due ? `截止 ${m.due.slice(5)}` : "",
      })),
      ...(wb.mocks?.toGrade || []).map(m => renderTaskRow({
        category: sectionTab === "all" ? "模考" : "",
        badgeText: "待批",
        badgeTone: "is-warn",
        student: m.student,
        course: m.name,
        meta: m.date?.slice(5) || "",
        actions: mockActionBtns(m),
      })),
      ...(wb.mocks?.toReport || []).map(m => renderTaskRow({
        category: sectionTab === "all" ? "模考" : "",
        badgeText: "待填",
        badgeTone: "is-mid",
        student: m.student,
        course: m.name,
        meta: [m.date?.slice(5), m.scoreText].filter(Boolean).join(" · "),
        actions: mockActionBtns(m),
      })),
    ];

    if (sectionTab === "all") {
      unifiedRows.push(...pendingRows);
    } else {
      const pubSrc = Array.isArray(wb.mocks?.published) ? wb.mocks.published : [];
      const pendingMockKeys = new Set([
        ...(wb.mocks?.toGrade || []).map(x => `${x.mockUid}:${x.student}`),
        ...(wb.mocks?.toReport || []).map(x => `${x.mockUid}:${x.student}`),
      ]);
      const pubFiltered = pubSrc.filter(m => !pendingMockKeys.has(`${m.mockUid}:${m.student}`) || m.reportUid);
      const { visible: visPub, hasMore, hiddenCount } = sliceByWindow(pubFiltered, "mock");

      const reportSiblings = visPub.filter(m => m.reportUid && m.studentUid && m.mockUid);
      const historyRows = visPub.map(m => {
        const canReport = Boolean(m.reportUid && m.studentUid && m.mockUid && onViewMockReport);
        return renderTaskRow({
          badgeText: m.reportUid ? "已报" : (m.totalScore ? `${m.totalScore}分` : "已发"),
          badgeTone: m.reportUid ? "is-good" : "is-muted",
          student: m.student,
          course: m.name,
          meta: [m.date?.slice(5), m.scoreText, m.examHour ? `${m.examHour}分` : ""].filter(Boolean).join(" · "),
          onRowClick: canReport ? () => onViewMockReport(m, reportSiblings) : null,
          actions: mockActionBtns(m, reportSiblings),
        });
      });

      if (pendingRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "待办" }),
            el("small", { class: "tabular", text: countText(mkTotalPending) }),
          ]),
          el("div", { class: "wb-task-list" }, pendingRows),
        ]));
      }
      if (historyRows.length) {
        groups.push(el("section", { class: "wb-group" }, [
          el("div", { class: "wb-group-head" }, [
            el("span", { text: "历史" }),
            el("small", { class: "tabular", text: String(historyRows.length) }),
          ]),
          el("div", { class: "wb-task-list" }, historyRows),
          hasMore ? renderLoadMore("mock", hiddenCount) : null,
        ]));
      }
      if (!pendingRows.length && !historyRows.length) {
        groups.push(el("p", { class: "wb-empty-line", text: "暂无模考记录" }));
      }
    }
  }

  if (sectionTab === "all") {
    if (unifiedRows.length) {
      scroll.append(el("div", { class: "wb-list-panel is-unified" }, [
        el("div", { class: "wb-task-list" }, unifiedRows),
      ]));
    } else if (!unknown) {
      scroll.append(el("div", { class: "wb-list-panel is-unified" }, [
        el("div", { class: "wb-all-clear" }, [
          el("span", { text: "暂无待办" }),
          el("button", {
            type: "button",
            class: "wb-inline-link",
            onClick: () => onUpdateState({ sectionTab: "students" }),
            text: `查看 ${stuCount} 位学生 →`,
          }),
        ]),
      ]));
    }
  } else if (groups.length) {
    scroll.append(el("div", { class: "wb-list-panel" }, groups));
  }

  if (sectionTab === "students") {
    const table = el("table", { class: "ana-table tabular" }, [
      el("thead", {}, [
        el("tr", {}, [
          "学生", "体系", "板书", "反馈", "作业(发/批/未)", "模考", "提交率", "正确率", "最近上课",
        ].map((h, idx) => el("th", { class: idx <= 1 ? "is-left" : "", text: h }))),
      ]),
      el("tbody", {}, (wb.studentMatrix || []).map(s => el("tr", {
        class: "is-clickable",
        onClick: () => onOpenStudentAnalytics?.(s.name),
      }, [
        el("td", { class: "is-left" }, [el("strong", { text: s.name })]),
        el("td", { class: "is-left ana-cell-muted", text: `${s.classType} · ${s.system}` }),
        el("td", {}, [
          s.whiteboardReady
            ? el("span", { class: "ana-badge is-good", text: "就绪" })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", {}, [
          unknown ? el("span", { text: "—" }) : s.pendingFb
            ? el("span", { class: "ana-badge is-warn", text: `${s.pendingFb}` })
            : el("span", { class: "ana-badge is-good", text: "清" }),
        ]),
        el("td", { text: unknown ? "—" : `${s.pendingHwAssign}/${s.pendingHwGrade}/${s.unsubmittedHw}` }),
        el("td", {}, [
          unknown ? el("span", { text: "—" }) : s.pendingMock
            ? el("span", { class: "ana-badge is-mid", text: `${s.pendingMock}` })
            : el("span", { class: "ana-cell-muted", text: "0" }),
        ]),
        el("td", {}, [
          s.subRate !== null && s.subRate !== undefined
            ? el("span", { class: `ana-badge ${s.subRate >= 75 ? "is-good" : "is-mid"}`, text: `${s.subRate}%` })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", {}, [
          s.recentAcc !== null && s.recentAcc !== undefined
            ? el("span", { class: `ana-badge ${s.recentAcc >= 80 ? "is-good" : s.recentAcc >= 60 ? "is-mid" : "is-warn"}`, text: `${s.recentAcc}%` })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", { class: "ana-cell-muted", text: s.lastLesson ? s.lastLesson.slice(5) : "—" }),
      ]))),
    ]);
    scroll.append(el("section", { class: "wb-list-panel wb-student-panel" }, [
      el("div", { class: "ana-table-wrap" }, [table]),
    ]));
  }
}

export function openTeacherSetupDialog({
  appRoot, el, icon, bridgeConfig, bridgeInfo, localFolderScan, guestMode, nowYmd,
  onConnectBridge, onDirectoryLoaded, onFileLoaded, onLoadDemo, localOnly = false,
  privateSiteUrl = "", siteMode = "", isMobile = false, onSavePrivateUrl = null, onOpenPrivateSite = null,
}) {
  const existing = appRoot.querySelector(".wb-setup-dialog");
  if (existing) existing.remove();

  const statusMsg = el("p", { class: "wb-setup-msg", role: "status", text: "" });
  const privateUrlInput = el("input", {
    type: "url",
    class: "wb-setup-input",
    value: privateSiteUrl || "",
    placeholder: "https://your-mac.ts.net/",
    "aria-label": "个人私网地址",
    autocomplete: "off",
    inputmode: "url",
  });

  let privateBadgeEl = null;
  let privateDotEl = null;
  let messageTimer;
  function flash(message) {
    clearTimeout(messageTimer);
    statusMsg.textContent = message;
    messageTimer = setTimeout(() => {
      if (statusMsg.textContent === message) statusMsg.textContent = "";
    }, 1100);
  }
  const savePrivate = () => {
    if (!onSavePrivateUrl) return "";
    const res = onSavePrivateUrl(privateUrlInput.value.trim());
    if (res?.ok) {
      privateUrlInput.value = res.url || "";
      flash(res.url ? "已保存个人私网地址" : "已清除个人私网地址");
      if (privateBadgeEl) {
        privateBadgeEl.textContent = res.url ? "已配置" : "未配置";
        privateBadgeEl.className = `ana-badge ${res.url ? "is-good" : "is-mid"}`;
      }
      if (privateDotEl) {
        privateDotEl.className = `private-dot ${res.url ? "is-online" : ""}`;
      }
      return res.url || "";
    }
    flash(res?.message || "请输入有效的 https:// 私网地址");
    return null;
  };

  // Mobile-first compact Private Site Status Card (zero desktop 127.0.0.1 / folder clutter, zero clipping)
  if (isMobile) {
    const isOnlinePrivate = siteMode === "private" || siteMode === "local" || siteMode === "sample";
    const hasSavedUrl = Boolean(privateSiteUrl);
    const badgeText = siteMode === "private" ? "已直连"
      : siteMode === "local" || siteMode === "sample" ? "本机预览"
        : hasSavedUrl ? "已配置" : "未配置";
    const statusTitle = isOnlinePrivate ? "私网连接" : "公网只读";
    const dotCls = isOnlinePrivate ? "is-online" : (hasSavedUrl ? "is-online" : "is-warn");
    privateDotEl = el("span", { class: `private-dot ${dotCls}`, "aria-hidden": "true" });
    privateBadgeEl = el("span", { class: `ana-badge ${isOnlinePrivate || hasSavedUrl ? "is-good" : "is-mid"}`, text: badgeText });

    const dialog = el("dialog", { class: "wb-setup-dialog is-mobile-private", "aria-label": "个人私网连接状态" }, [
      el("div", { class: "dialog-head" }, [
        el("h2", { text: "个人私网" }),
        el("button", {
          type: "button", class: "dialog-close-btn", "aria-label": "关闭面板",
          onClick: () => dialog.close(),
        }, [icon("close", 17)]),
      ]),
      el("div", { class: "wb-setup-body" }, [
        el("div", { class: "private-status-card" }, [
          el("div", { class: "private-status-head" }, [
            el("span", { class: "private-status-title" }, [
              privateDotEl,
              el("span", { text: statusTitle }),
            ]),
            privateBadgeEl,
          ]),
          isOnlinePrivate ? null : el("div", { class: "private-url-row" }, [
            privateUrlInput,
            el("div", { class: "private-actions-row" }, [
              el("button", {
                type: "button", class: "wb-primary-btn",
                onClick: () => {
                  const saved = savePrivate();
                  if (saved === null) return;
                  if (saved && onOpenPrivateSite) {
                    dialog.close();
                    onOpenPrivateSite();
                  } else if (!saved) {
                    statusMsg.textContent = "请先填写个人私网 HTTPS 地址";
                  }
                },
                text: "打开个人私网",
              }),
              el("button", {
                type: "button", class: "wb-ghost-btn",
                onClick: () => { savePrivate(); },
                text: "保存",
              }),
            ]),
          ]),
          isOnlinePrivate ? el("div", { class: "private-actions-row" }, [
            el("button", {
              type: "button", class: "wb-primary-btn",
              onClick: () => dialog.close(),
              text: "继续使用",
            }),
            el("button", {
              type: "button", class: "wb-ghost-btn",
              onClick: () => { location.reload(); },
              text: "重试",
            }),
          ]) : null,
        ]),
        !isOnlinePrivate && onLoadDemo ? el("div", { class: "wb-guide-actions" }, [
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: () => { onLoadDemo(); dialog.close(); },
            text: "载入匿名样例",
          }),
        ]) : null,
        statusMsg,
      ]),
    ]);
    appRoot.appendChild(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    return;
  }

  const portInput = el("input", {
    type: "number", class: "wb-setup-input", value: String(bridgeConfig.port || DEFAULT_BRIDGE_PORT),
    "aria-label": "本机桥接端口",
  });
  const tokenInput = el("input", {
    type: "password", class: "wb-setup-input", value: bridgeConfig.token || "",
    placeholder: "本机桥接配对令牌",
    "aria-label": "本机桥接令牌",
  });
  const botInput = el("input", {
    type: "text", class: "wb-setup-input", value: bridgeConfig.botName || (guestMode ? "" : "白费劲"),
    placeholder: guestMode ? "填写你的 Orca 会话名称（如：教学助手）" : "Orca 目标会话名称（默认：白费劲）",
    "aria-label": "Orca 会话名称",
  });
  const autoPairedToken = !guestMode && Boolean(bridgeConfig.token);
  if (autoPairedToken) {
    tokenInput.value = "";
    tokenInput.removeAttribute("value");
    tokenInput.placeholder = "随课表自动配对";
    for (const input of [botInput, portInput, tokenInput]) input.disabled = true;
  }

  const fileInput = el("input", {
    type: "file",
    accept: ".json,.html",
    hidden: true,
    onChange: async (ev) => {
      const f = ev.target.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        let parsed = null;
        let sched = null;
        if (f.name.toLowerCase().endsWith(".html")) {
          parsed = normalizeAnalyticsDataset(extractDashboardJsonFromHtml(text));
        } else {
          const obj = JSON.parse(text);
          if (Array.isArray(obj?.lessons) && Array.isArray(obj?.windowDays)) sched = obj;
          parsed = normalizeAnalyticsDataset(obj.analytics || obj);
        }
        if (!parsed && !sched) throw new Error("unrecognized_file");
        onFileLoaded({ analytics: parsed, schedule: sched, fileName: f.name });
        dialog.close();
      } catch {
        statusMsg.textContent = "未能识别该文件，请选择学情 JSON、看板 HTML 或标准课表 JSON。";
      }
    },
  });

  const dirInput = el("input", {
    type: "file",
    webkitdirectory: "",
    multiple: true,
    hidden: true,
    onChange: async (ev) => {
      const files = [...(ev.target.files || [])].map(f => ({
        fromPicker: false,
        webkitRelativePath: f.webkitRelativePath,
        name: f.name,
        getFile: async () => f,
      }));
      if (!files.length) return;
      statusMsg.textContent = "正在本地解析目录结构…";
      const result = await scanLocalDirectoryFiles(files, nowYmd);
      onDirectoryLoaded(result);
      dialog.close();
    },
  });

  const checkPill = (ok, label, detail) => el("div", { class: "wb-diag-row" }, [
    el("span", { class: `ana-badge ${ok ? "is-good" : "is-mid"}`, text: ok ? "已就绪" : "待配置" }),
    el("strong", { text: label }),
    el("span", { class: "wb-diag-detail", text: detail }),
  ]);

  const bridgeOk = Boolean(bridgeInfo?.reachable && bridgeInfo?.authenticated);
  const orcaOk = Boolean(bridgeInfo?.orcaInstalled || bridgeInfo?.orcaBotReady);
  const folderOk = Boolean(localFolderScan?.folderNames?.length || bridgeInfo?.studentRootExists);
  const cmdText = "python3 ~/Downloads/suyue_teacher_bridge.py --student-root ~/Desktop/Student";

  const dialog = el("dialog", { class: "wb-setup-dialog", "aria-label": "工作台与学情数据源接入" }, [
    el("div", { class: "dialog-head" }, [
      el("h2", { text: guestMode ? "接入教师工作台与学情" : "数据源与接入" }),
      el("button", {
        type: "button", class: "dialog-close-btn", "aria-label": "关闭面板",
        onClick: () => dialog.close(),
      }, [icon("close", 17)]),
    ]),
    el("div", { class: "wb-setup-body" }, [
      localOnly ? null : el("div", { class: "private-status-card" }, [
        el("div", { class: "private-status-head" }, [
          el("span", { class: "private-status-title" }, [
            el("span", { class: `private-dot ${privateSiteUrl ? "is-online" : ""}`, "aria-hidden": "true" }),
            el("span", { text: "个人私网" }),
          ]),
          el("span", { class: `ana-badge ${privateSiteUrl ? "is-good" : "is-mid"}`, text: privateSiteUrl ? "已配置" : "未配置" }),
        ]),
        el("div", { class: "private-url-row" }, [
          privateUrlInput,
          el("div", { class: "private-actions-row" }, [
            el("button", {
              type: "button", class: "wb-primary-btn",
              onClick: () => {
                const saved = savePrivate();
                if (saved === null) return;
                if (saved && onOpenPrivateSite) {
                  dialog.close();
                  onOpenPrivateSite();
                } else if (!saved) {
                  statusMsg.textContent = "请先填写个人私网 HTTPS 地址";
                }
              },
              text: "打开个人私网",
            }),
            el("button", { type: "button", class: "wb-ghost-btn", onClick: () => { savePrivate(); }, text: "保存地址" }),
          ]),
        ]),
      ]),
      localOnly ? null : el("div", { class: "wb-diag-box" }, [
        checkPill(bridgeOk, "本机桥接", bridgeOk ? "已连接" : "未连接"),
        checkPill(folderOk, "本地学生目录", folderOk ? `已识别 ${localFolderScan?.folderNames?.length || "本地"} 个在读目录` : "「学生姓名-体系/MM.DD/」"),
        checkPill(orcaOk, "Orca 客户端", orcaOk ? `已就绪（${bridgeConfig.botName || "白费劲"}）` : "未就绪"),
      ]),
      localOnly ? null : el("section", { class: "wb-setup-sec" }, [
        el("h3", { text: "本机桥接" }),
        !guestMode && bridgeConfig.token ? null : el("div", { class: "wb-cmd-bar" }, [
          el("code", { text: cmdText }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(cmdText);
                flash("已复制启动命令");
              } catch { statusMsg.textContent = cmdText; }
            },
            text: "复制命令",
          }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: () => {
              downloadTeacherBridgeScript(botInput.value.trim());
              flash("已发起脚本下载");
            },
            text: "下载脚本 (.py)",
          }),
        ]),
        el("div", { class: "wb-setup-fields" }, [
          portInput,
          botInput,
          tokenInput,
          el("button", {
            type: "button", class: "wb-primary-btn",
            onClick: async () => {
              statusMsg.textContent = "正在连接本机桥接…";
              const nextBot = botInput.value.trim();
              if (guestMode) saveTeacherBotName(nextBot);
              const ok = await onConnectBridge({
                port: Number(portInput.value) || DEFAULT_BRIDGE_PORT,
                token: autoPairedToken ? bridgeConfig.token : tokenInput.value.trim(),
                botName: guestMode ? nextBot : (nextBot || "白费劲"),
              });
              if (ok) dialog.close();
              else statusMsg.textContent = "未连上本机桥接或令牌不匹配。";
            },
            text: "连接并同步",
          }),
        ]),
      ]),
      el("section", { class: "wb-setup-sec" }, [
        el("h3", { text: localOnly ? "本地文件" : "本地文件" }),
        el("div", { class: "wb-guide-actions" }, [
          el("button", {
            type: "button", class: "wb-primary-btn",
            onClick: async () => {
              try {
                if (typeof window.showDirectoryPicker === "function") {
                  const res = await pickLocalStudentDirectory(nowYmd);
                  if (res) { onDirectoryLoaded(res); dialog.close(); return; }
                }
                dirInput.click();
              } catch (err) {
                if (err?.name !== "AbortError") dirInput.click();
              }
            },
            text: "选择本地学生文件夹",
          }),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: () => fileInput.click(), text: "导入学情 JSON / HTML" }),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: () => { onLoadDemo(); dialog.close(); }, text: "载入匿名样例体验" }),
        ]),
      ]),
      fileInput,
      dirInput,
      statusMsg,
    ]),
  ]);

  dialog.addEventListener("click", ev => { if (ev.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  appRoot.appendChild(dialog);
  dialog.showModal();
}
