/* suyue-shell-v2.1.1 */
import {
  viewBox,
  shell,
  desks,
  homeDesk,
  landmarks,
  core,
  rooms,
  navGraph,
} from "./floorplan-data.js?v=2.1.1";
import {
  validateEnvelope,
  deriveAesKey,
  decryptSchedule,
  loadRememberedKey,
  saveRememberedKey,
  clearRememberedKey,
  createLockSync,
} from "./crypto.js?v=2.1.1";
import {
  getRoomById,
  findShortestPath,
  simplifyCollinearPoints,
  buildDayItinerary,
  computeRouteArrows,
  computeSingleRoute,
  computeRoomStayPlans,
} from "./routing.js?v=2.1.1";
import { exportScheduleIcs, revokeAllExportUrls } from "./ics.js?v=2.1.1";

const SVG_NS = "http://www.w3.org/2000/svg";
const DATA_URL = "./data/schedule.enc.json";
const DATA_CACHE = "suyue-12f-data-v1";
const BJT_OFFSET_MS = 8 * 3600_000;
const MIN_SCALE = 1;
const MAX_SCALE = 3.2;
const AXIS_START_MIN = 8 * 60;  // 08:00
const AXIS_END_MIN = 22 * 60;   // 22:00
const AXIS_SPAN_MIN = AXIS_END_MIN - AXIS_START_MIN; // 840 min
const AXIS_TICKS = ["08:00", "11:30", "15:00", "18:30", "22:00"];
const desktopLayout = window.matchMedia("(min-width: 1024px)");

const appRoot = document.getElementById("app");

const state = {
  unlocked: false,
  unlocking: false,
  unlockGeneration: 0,
  envelope: null,
  aesKey: null,
  schedule: null,
  studentsById: new Map(),

  selectedDate: null,
  calendarMonth: null,
  monthOpen: false,
  userSelectedDate: false,
  lastKnownBjtDate: null,

  mode: "schedule", // "schedule" | "find"
  subView: null,    // null | "lesson" | "room" | "students"
  subViewReturn: null, // { mode, subView }

  selectedLessonUid: null,
  previewRouteUid: null,
  detailGroupUids: [],
  expandedSignals: new Set(),

  selectedRoomId: null,
  stayExpanded: false,
  selectedStayPlan: null,
  stayAlert: null,
  stayNotice: null,
  refreshError: "",
  mobileRhythmOpen: false,

  // Find Room morphing filter capsule
  findExpanded: false,
  findTimeMin: null, // null = live "现在" on today, else 14:00 on other days
  findDuration: 0,   // 0, 30, 60, 90, 120, 180
  findSize: "all",   // "all" | "large" | "small"
  findStatus: "free", // "free" | "all" | "busy" | "disabled"

  filterStudentId: null,
  moreMenuOpen: false,
  mapOptionsOpen: false,
  toastMessage: null,
  toastIsError: false,
  copyMessage: null,

  isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  usedCacheFallback: false,
  updateAvailable: false,
  refreshing: false,
  refreshFeedback: null,

  // Mobile full-screen map & high-damping sheet
  mobileMapOpen: false,
  mobileSheetState: "peek", // "peek" | "expanded"

  // Map transform & orientation
  mapOrientation: desktopLayout.matches ? "landscape" : "portrait",
  userMapOrientation: null,
  scale: 1,
  tx: 0,
  ty: 0,
  svgBaseScale: 0.3,
};

let dom = {};
let tickTimer = null;
let toastTimer = null;
let refreshFeedbackTimer = null;
let scheduleRefresh = null;
let stayPollTimer = null;
let stayPlansSchedule = null;
const stayPlansByDate = new Map();
let mapResizeObserver = null;
let lockSync = null;
let reducedMotionMql = null;
let lastClockBoundaryKey = "";

const sheetSpring = {
  x: 0,
  v: 0,
  target: 0,
  startX: 0,
  minY: 0,
  maxY: 0,
  rafId: null,
  lastTs: 0,
  elapsedMs: 0,
  acc: 0,
  initialized: false,
  dragging: false,
};

// ===== Beijing Time & Formatting Helpers =====

function getBjtParts(nowMs = Date.now()) {
  const d = new Date(nowMs + BJT_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const ymd = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const hhmm = [d.getUTCHours(), d.getUTCMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  return { year, month, day, ymd, hhmm };
}

function addDaysToYmd(ymd, delta) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function getMondayOfWeek(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const isoDay = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
  return addDaysToYmd(ymd, -(isoDay - 1));
}

function getWeekDates(ymd) {
  const startMon = getMondayOfWeek(ymd);
  return Array.from({ length: 7 }, (_, i) => addDaysToYmd(startMon, i));
}

function getMonthGridDates(monthYm) {
  const [y, m] = monthYm.split("-").map(Number);
  const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const startMon = getMondayOfWeek(first);
  const lastUtc = new Date(Date.UTC(y, m - 1, lastDay));
  const lastIso = lastUtc.getUTCDay() === 0 ? 7 : lastUtc.getUTCDay();
  const endSun = addDaysToYmd(last, 7 - lastIso);
  const dates = [];
  let cur = startMon;
  while (cur <= endSun && dates.length < 42) {
    dates.push(cur);
    cur = addDaysToYmd(cur, 1);
  }
  return dates;
}

function shiftMonthYm(monthYm, delta) {
  const [y, m] = monthYm.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthTitle(monthYm) {
  const [y, m] = monthYm.split("-").map(Number);
  return `${y}年${m}月`;
}

function formatDateShort(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const wd = ["日", "一", "二", "三", "四", "五", "六"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日 周${wd}`;
}

function parseHhmmToMin(str) {
  if (typeof str !== "string") return 0;
  if (str === "24:00") return 1440;
  const [h, m] = str.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatMinToHhmm(min) {
  const clamped = Math.max(0, Math.min(1440, Math.round(min)));
  if (clamped === 1440) return "24:00";
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatDurationLabel(mins) {
  if (!Number.isFinite(mins) || mins <= 0) return "0分";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}分`;
}

function formatHours(h) {
  if (h === null || h === undefined) return "";
  return Number.isInteger(h) ? String(h) : String(Number(h.toFixed(1)));
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// ===== DOM & Icon Helpers =====

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = text;
  return el;
}

function htmlEl(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      el.setAttribute(k, "");
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string") el.appendChild(document.createTextNode(child));
    else el.appendChild(child);
  }
  return el;
}

function createIconSvg(name, size = 18) {
  const svg = svgEl("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  if (name === "eye") {
    svg.appendChild(svgEl("path", { d: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 3 }));
  } else if (name === "eye-off") {
    svg.appendChild(svgEl("path", { d: "M3 3l18 18" }));
    svg.appendChild(svgEl("path", { d: "M10.6 10.6a2 2 0 0 0 2.8 2.8" }));
    svg.appendChild(svgEl("path", { d: "M9.9 5.2A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.3 4.3" }));
    svg.appendChild(svgEl("path", { d: "M6.6 6.6A17.2 17.2 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 4.3-.9" }));
  } else if (name === "chevron-down") {
    svg.appendChild(svgEl("path", { d: "M6 9l6 6 6-6" }));
  } else if (name === "chevron-left") {
    svg.appendChild(svgEl("path", { d: "M15 18l-6-6 6-6" }));
  } else if (name === "more") {
    svg.appendChild(svgEl("circle", { cx: 5, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
    svg.appendChild(svgEl("circle", { cx: 19, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
  } else if (name === "close") {
    svg.appendChild(svgEl("line", { x1: 6, y1: 6, x2: 18, y2: 18 }));
    svg.appendChild(svgEl("line", { x1: 18, y1: 6, x2: 6, y2: 18 }));
  } else if (name === "map") {
    svg.appendChild(svgEl("polygon", { points: "3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" }));
    svg.appendChild(svgEl("line", { x1: 9, y1: 3, x2: 9, y2: 18 }));
    svg.appendChild(svgEl("line", { x1: 15, y1: 6, x2: 15, y2: 21 }));
  } else if (name === "pin") {
    svg.appendChild(svgEl("path", { d: "M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z" }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 11, r: 2 }));
  } else if (name === "compass") {
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 8.5 }));
    svg.appendChild(svgEl("polygon", { points: "10,10 15.8,8.2 14,14 8.2,15.8", fill: "currentColor", stroke: "none" }));
  } else if (name === "schedule") {
    svg.appendChild(svgEl("rect", { x: 4, y: 4, width: 16, height: 16, rx: 3 }));
    svg.appendChild(svgEl("line", { x1: 8, y1: 9, x2: 16, y2: 9 }));
    svg.appendChild(svgEl("line", { x1: 8, y1: 13, x2: 13, y2: 13 }));
    svg.appendChild(svgEl("line", { x1: 8, y1: 16.5, x2: 11, y2: 16.5 }));
  } else if (name === "rooms") {
    svg.appendChild(svgEl("rect", { x: 3.5, y: 5, width: 7.5, height: 14, rx: 1.5 }));
    svg.appendChild(svgEl("rect", { x: 13, y: 9, width: 7.5, height: 10, rx: 1.5 }));
    svg.appendChild(svgEl("line", { x1: 6, y1: 9.5, x2: 8.5, y2: 9.5 }));
    svg.appendChild(svgEl("line", { x1: 6, y1: 13, x2: 8.5, y2: 13 }));
  } else if (name === "calendar") {
    svg.appendChild(svgEl("rect", { x: 3, y: 5, width: 18, height: 16, rx: 2 }));
    svg.appendChild(svgEl("line", { x1: 16, y1: 3, x2: 16, y2: 7 }));
    svg.appendChild(svgEl("line", { x1: 8, y1: 3, x2: 8, y2: 7 }));
    svg.appendChild(svgEl("line", { x1: 3, y1: 10, x2: 21, y2: 10 }));
  } else if (name === "search") {
    svg.appendChild(svgEl("circle", { cx: 10.5, cy: 10.5, r: 5.5 }));
    svg.appendChild(svgEl("path", { d: "m15 15 5 5" }));
  } else if (name === "download") {
    svg.appendChild(svgEl("path", { d: "M12 4v11" }));
    svg.appendChild(svgEl("path", { d: "m7.5 11.5 4.5 4.5 4.5-4.5" }));
    svg.appendChild(svgEl("path", { d: "M4 19h16" }));
  } else if (name === "lock") {
    svg.appendChild(svgEl("rect", { x: 5, y: 11, width: 14, height: 9, rx: 2 }));
    svg.appendChild(svgEl("path", { d: "M8 11V8a4 4 0 0 1 8 0v3" }));
  } else if (name === "refresh") {
    svg.appendChild(svgEl("path", { d: "M20 11a8 8 0 1 0 2 5.3" }));
    svg.appendChild(svgEl("polyline", { points: "20 4 20 11 13 11" }));
  } else if (name === "user") {
    svg.appendChild(svgEl("circle", { cx: 12, cy: 8.5, r: 3.5 }));
    svg.appendChild(svgEl("path", { d: "M5.5 19.5a6.5 6.5 0 0 1 13 0" }));
  }
  return svg;
}

function createRingSvg(kind) {
  const svg = svgEl("svg", { class: "status-ring", viewBox: "0 0 12 12", "aria-hidden": "true" });
  if (kind === "final") {
    svg.appendChild(svgEl("circle", { cx: 6, cy: 6, r: 4.5, fill: "none", stroke: "var(--final)", "stroke-width": 1.6 }));
  } else {
    svg.appendChild(svgEl("path", {
      d: "M 6 1.5 A 4.5 4.5 0 1 1 1.5 6",
      fill: "none",
      stroke: "var(--low-hours)",
      "stroke-width": 1.6,
      "stroke-linecap": "round",
    }));
  }
  return svg;
}

function createSignalGlyph(key) {
  const svg = svgEl("svg", { width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": "true" });
  if (key === "submitted") {
    svg.appendChild(svgEl("circle", { cx: 5, cy: 5, r: 3.5, fill: "var(--submitted)" }));
  } else if (key === "pendingMark") {
    svg.appendChild(svgEl("circle", { cx: 5, cy: 5, r: 3.5, fill: "none", stroke: "var(--pending-mark)", "stroke-width": 1.2 }));
    svg.appendChild(svgEl("path", { d: "M 5 1.5 A 3.5 3.5 0 0 0 5 8.5 Z", fill: "var(--pending-mark)" }));
  } else if (key === "pendingFeedback") {
    svg.appendChild(svgEl("rect", { x: 1.8, y: 1.8, width: 6.4, height: 6.4, rx: 1, fill: "none", stroke: "var(--pending-feedback)", "stroke-width": 1.4 }));
  } else if (key === "pendingMock") {
    svg.appendChild(svgEl("polygon", { points: "5,1 9,5 5,9 1,5", fill: "var(--pending-mock)" }));
  }
  return svg;
}

function bindPress(el) {
  if (!el) return el;
  const down = () => { if (!prefersReducedMotion() && !el.disabled) el.classList.add("is-pressed"); };
  const up = () => el.classList.remove("is-pressed");
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("pointerleave", up);
  el.addEventListener("blur", up);
  return el;
}

// ===== Core Schedule & Occupancy Business Logic =====

async function fetchEnvelope() {
  const url = `${DATA_URL}?fresh=${crypto.randomUUID()}`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`fetch_${res.status}`);
  const obj = await res.json();
  validateEnvelope(obj);
  return obj;
}

async function loadStartupEnvelope() {
  try {
    if (!navigator.onLine) throw new Error("offline");
    const envelope = await fetchEnvelope();
    state.usedCacheFallback = false;
    return envelope;
  } catch (err) {
    const cached = await window.caches?.match(DATA_URL, { cacheName: DATA_CACHE });
    if (!cached) throw err;
    const envelope = await cached.json();
    validateEnvelope(envelope);
    state.usedCacheFallback = true;
    return envelope;
  }
}

function lessonTitle(lesson) {
  return lesson.displayName.includes(lesson.courseShort)
    ? lesson.displayName
    : `${lesson.displayName} · ${lesson.courseShort}`;
}

function getLessonAlertLevel(lesson) {
  if (lesson.isFinalLesson) return "final";
  if (lesson.isGroup && Array.isArray(lesson.studentAlerts)) {
    if (lesson.studentAlerts.some((a) => a.isFinalLesson)) return "final";
    if (lesson.studentAlerts.some((a) => a.hoursRemaining !== null && a.hoursRemaining <= 2)) return "low";
    return null;
  }
  if (lesson.hoursRemaining !== null && lesson.hoursRemaining <= 2) return "low";
  return null;
}

function getTriggeredSignals(lesson) {
  const s = lesson.signals || {};
  const list = [];
  if (s.submitted === true) list.push({ key: "submitted", label: "已交卷" });
  if (s.pendingMark === true) list.push({ key: "pendingMark", label: "待批改" });
  if (s.pendingFeedback === true) list.push({ key: "pendingFeedback", label: "待反馈" });
  if (s.pendingMock === true) list.push({ key: "pendingMock", label: "待模考" });
  return list;
}

function getDayLessons(date, filtered = false) {
  if (!state.schedule) return [];
  return state.schedule.lessons.filter((l) => {
    if (l.date !== date) return false;
    if (filtered && state.filterStudentId) {
      return l.studentIds.includes(state.filterStudentId);
    }
    return true;
  });
}

function getDayModeCounts(date, filtered = true) {
  const list = getDayLessons(date, filtered);
  let offline = 0;
  let online = 0;
  for (const l of list) {
    if (l.mode === "online") online += 1;
    else offline += 1;
  }
  return { total: list.length, offline, online };
}

function getFocusLessonInfo(date, lessons, nowMs = Date.now()) {
  if (!lessons || lessons.length === 0) {
    return { kind: "empty", lesson: null, nextLesson: null };
  }
  const todayYmd = getBjtParts(nowMs).ymd;
  if (date === todayYmd) {
    const curIdx = lessons.findIndex((l) => l.startMs <= nowMs && nowMs < l.endMs);
    if (curIdx !== -1) {
      return { kind: "current", lesson: lessons[curIdx], nextLesson: lessons[curIdx + 1] || null };
    }
    const nextIdx = lessons.findIndex((l) => l.startMs > nowMs);
    if (nextIdx !== -1) {
      return { kind: "upcoming", lesson: lessons[nextIdx], nextLesson: null };
    }
    return { kind: "ended", lesson: null, nextLesson: null };
  }
  return { kind: "scheduled", lesson: lessons[0], nextLesson: null };
}

function findNextTeachingDay(afterYmd) {
  if (!state.schedule) return null;
  for (const day of state.schedule.windowDays) {
    if (day.date <= afterYmd) continue;
    const list = getDayLessons(day.date, true);
    if (list.length > 0) return { date: day.date, lessons: list };
  }
  return null;
}

function formatCountdown(focusInfo, nowMs) {
  if (focusInfo.kind === "current" && focusInfo.lesson) {
    const mins = Math.max(1, Math.ceil((focusInfo.lesson.endMs - nowMs) / 60_000));
    return `剩余 ${formatDurationLabel(mins)} · ${focusInfo.lesson.endTime} 下课`;
  }
  if (focusInfo.kind === "upcoming" && focusInfo.lesson) {
    const mins = Math.max(1, Math.ceil((focusInfo.lesson.startMs - nowMs) / 60_000));
    if (mins <= 180) return `${formatDurationLabel(mins)}后开课`;
    return `今日 ${focusInfo.lesson.startTime} 开课`;
  }
  return "";
}

function getLessonProgressRatio(focusInfo, nowMs) {
  if (focusInfo.kind === "current" && focusInfo.lesson) {
    const total = Math.max(60_000, focusInfo.lesson.endMs - focusInfo.lesson.startMs);
    const remaining = Math.max(0, Math.min(total, focusInfo.lesson.endMs - nowMs));
    const ratio = remaining / total;
    return {
      ratio,
      minutes: Math.max(1, Math.ceil(remaining / 60_000)),
      pct: Math.round(ratio * 100),
      label: "本节剩余",
    };
  }
  if (focusInfo.kind === "upcoming" && focusInfo.lesson) {
    const diffMs = Math.max(0, focusInfo.lesson.startMs - nowMs);
    const mins = Math.max(1, Math.ceil(diffMs / 60_000));
    const windowMs = 60 * 60_000;
    const ratio = Math.max(0.08, Math.min(1, 1 - Math.min(diffMs, windowMs) / windowMs));
    return {
      ratio,
      minutes: mins,
      pct: Math.round(ratio * 100),
      label: "距开始",
    };
  }
  return null;
}

function createGaugeArcSvg(ratio) {
  const r = 64;
  const cx = 90;
  const cy = 76;
  const clamped = Math.max(0.02, Math.min(1, ratio));
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - clamped);
  const angle = Math.PI * (1 - clamped);
  const tipX = cx + r * Math.cos(angle);
  const tipY = cy - r * Math.sin(angle);
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const svg = svgEl("svg", {
    class: "hero-gauge-svg",
    viewBox: "0 0 180 86",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("path", {
    d,
    fill: "none",
    stroke: "#363C42",
    "stroke-width": 9.5,
    "stroke-linecap": "round",
  }));
  svg.appendChild(svgEl("path", {
    d,
    fill: "none",
    stroke: "#3BA078",
    "stroke-width": 9.5,
    "stroke-linecap": "round",
    "stroke-dasharray": arcLen.toFixed(2),
    "stroke-dashoffset": dashOffset.toFixed(2),
    "data-live-gauge-arc": String(r),
  }));
  svg.appendChild(svgEl("circle", {
    cx: tipX.toFixed(1),
    cy: tipY.toFixed(1),
    r: 5.2,
    fill: "#D46E42",
    stroke: "#1C1F22",
    "stroke-width": 2,
    "data-live-gauge-tip": "true",
  }));
  return svg;
}

function createCompactGaugeSvg(ratio) {
  const r = 13;
  const cx = 17;
  const cy = 17;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0.04, Math.min(1, ratio));
  const svg = svgEl("svg", {
    class: "mobile-gauge-svg",
    width: 34,
    height: 34,
    viewBox: "0 0 34 34",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("circle", {
    cx, cy, r, fill: "none", stroke: "#3A4046", "stroke-width": 3.4,
  }));
  svg.appendChild(svgEl("circle", {
    cx, cy, r, fill: "none", stroke: "#3BA078", "stroke-width": 3.4,
    "stroke-linecap": "round",
    "stroke-dasharray": circ.toFixed(2),
    "stroke-dashoffset": (circ * (1 - clamped)).toFixed(2),
    transform: `rotate(-90 ${cx} ${cy})`,
    "data-live-compact-ring": "true",
  }));
  return svg;
}

function hasOccupancyData(date = state.selectedDate) {
  return Boolean(
    state.schedule?.classroomOccupancy?.activeRooms?.length &&
    state.schedule.windowDays.some((d) => d.date === date)
  );
}

function getEffectiveFindMin(nowMs = Date.now()) {
  if (Number.isFinite(state.findTimeMin)) {
    return Math.max(0, Math.min(1439, state.findTimeMin));
  }
  const bjt = getBjtParts(nowMs);
  if (state.selectedDate === bjt.ymd) {
    return parseHhmmToMin(bjt.hhmm);
  }
  return 14 * 60;
}

function getRoomOccupancyForDate(roomId, dateYmd) {
  if (!hasOccupancyData(dateYmd)) return { status: "unknown", labNote: null, slots: [], busy: [] };
  const occ = state.schedule.classroomOccupancy;
  const labNote = occ.labNotes[roomId] || null;
  if (!occ.activeRooms.includes(roomId)) return { status: "disabled", labNote, slots: [], busy: [] };
  const slots = (occ.slots[dateYmd]?.[roomId] || [])
    .map(([start, end, kind]) => [parseHhmmToMin(start), parseHhmmToMin(end), start, end, kind])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const busy = [];
  for (const [start, end] of slots) {
    const last = busy.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else busy.push([start, end]);
  }
  return { status: "free", labNote, slots, busy };
}

function getRoomAvailabilityAt(roomId, dateYmd, queryMin) {
  const info = getRoomOccupancyForDate(roomId, dateYmd);
  if (info.status !== "free") return info;
  const current = info.busy.find(([start, end]) => start <= queryMin && queryMin < end);
  const next = info.busy.find(([start]) => start >= (current?.[1] ?? queryMin));
  const nextStart = next?.[0] ?? null;
  const effectiveEnd = nextStart ?? AXIS_END_MIN;
  const freeMinutes = current ? 0 : Math.max(0, (nextStart ?? 1440) - queryMin);
  const teachingFreeMinutes = current ? 0 : Math.max(0, effectiveEnd - queryMin);
  return {
    ...info,
    status: current ? "busy" : "free",
    nextStart,
    busyUntilStr: current ? formatMinToHhmm(current[1]) : null,
    freeUntilStr: !current && next ? formatMinToHhmm(nextStart) : null,
    freeMinutes,
    teachingFreeMinutes,
  };
}

/**
 * Strictly merge and deduplicate classroomOccupancy slots with teacher's own lessons
 * for a given room & date so overlapping/matching intervals are NEVER listed twice.
 */
function buildMergedRoomSchedule(roomId, dateYmd, av, fullItinerary) {
  const ownItems = (fullItinerary?.roomSummaries.get(roomId)?.items || [])
    .slice()
    .sort((a, b) => a.lesson.startMs - b.lesson.startMs);

  const rawSlots = Array.isArray(av?.slots) ? av.slots : [];
  const consumedSlotIdx = new Set();
  const entries = [];
  const mineIntervals = [];
  const otherIntervals = [];

  for (const it of ownItems) {
    const l = it.lesson;
    const sMin = parseHhmmToMin(l.startTime);
    const eMin = parseHhmmToMin(l.endTime);
    mineIntervals.push([sMin, eMin]);

    // First look for exact time match in occupancy slots
    let matchIdx = rawSlots.findIndex(
      ([rs, re], idx) => !consumedSlotIdx.has(idx) && rs === sMin && re === eMin
    );
    // Fallback: heavy overlap (>= 80% of shorter interval) to catch minor rounding differences
    if (matchIdx === -1) {
      matchIdx = rawSlots.findIndex(([rs, re], idx) => {
        if (consumedSlotIdx.has(idx)) return false;
        const overlap = Math.min(re, eMin) - Math.max(rs, sMin);
        const minDur = Math.max(1, Math.min(re - rs, eMin - sMin));
        return overlap / minDur >= 0.8;
      });
    }
    if (matchIdx !== -1) {
      consumedSlotIdx.add(matchIdx);
    }

    entries.push({
      isMine: true,
      startMin: sMin,
      endMin: eMin,
      startTime: l.startTime,
      endTime: l.endTime,
      lesson: l,
      seq: it.seq,
    });
  }

  const seenOtherKeys = new Set();
  rawSlots.forEach(([sMin, eMin, sStr, eStr, kind], idx) => {
    if (consumedSlotIdx.has(idx)) return;
    const dedupKey = `${sStr}|${eStr}|${kind}`;
    if (seenOtherKeys.has(dedupKey)) return;
    seenOtherKeys.add(dedupKey);
    otherIntervals.push([sMin, eMin]);
    entries.push({
      isMine: false,
      startMin: sMin,
      endMin: eMin,
      startTime: sStr,
      endTime: eStr,
      kind,
    });
  });

  entries.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin || (b.isMine ? 1 : 0) - (a.isMine ? 1 : 0));
  return { entries, mineIntervals, otherIntervals };
}

function formatRoomHeadlineStatus(av, queryMin) {
  if (av.status === "unknown") return "暂无占用数据";
  if (av.status === "disabled") return "停用 · 未开放排课";
  if (av.status === "busy") {
    return `占用至 ${av.busyUntilStr}`;
  }
  if (av.freeUntilStr) {
    const dur = av.nextStart - queryMin;
    return `空闲至 ${av.freeUntilStr}${dur > 0 ? ` · ${formatDurationLabel(dur)}` : ""}`;
  }
  return "全天空闲";
}

function formatRoomDetailStatus(av, queryMin) {
  if (av.status === "unknown") return "该日期暂无教室占用数据";
  if (av.status === "disabled") return "停用教室 · 未开放排课";
  if (av.status === "busy") {
    return `当前占用 · ${av.busyUntilStr} 释放`;
  }
  if (av.freeUntilStr) {
    const dur = Math.max(0, av.nextStart - queryMin);
    return `当前空闲 · 还可空 ${formatDurationLabel(dur)}（至 ${av.freeUntilStr}）`;
  }
  if (queryMin < AXIS_END_MIN) {
    return `当前空闲 · 当日后续无占用（至 22:00 剩 ${formatDurationLabel(AXIS_END_MIN - queryMin)}）`;
  }
  return "当前空闲 · 当日后续无占用";
}

// Distance from homeDesk for polite tie-breaking in Find Room recommendations
const deskDistanceCache = new Map();
function getDeskDistance(roomId) {
  if (deskDistanceCache.has(roomId)) return deskDistanceCache.get(roomId);
  const doorNode = navGraph.roomDoorNode[roomId];
  const d = doorNode ? (findShortestPath(navGraph.homeDeskNode, doorNode)?.distance ?? 9999) : 9999;
  deskDistanceCache.set(roomId, d);
  return d;
}

function computeFindRoomData(queryMin) {
  const counts = { free: 0, freeLarge: 0, freeSmall: 0, busy: 0, disabled: 0 };
  const matched = [];
  const matchedIds = new Set();

  for (const room of rooms) {
    const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
    if (av.status === "unknown") continue;

    if (av.status === "free") {
      counts.free += 1;
      if (room.roomSize === "large") counts.freeLarge += 1;
      else counts.freeSmall += 1;
    } else if (av.status === "busy") {
      counts.busy += 1;
    } else if (av.status === "disabled") {
      counts.disabled += 1;
    }

    const sizeOk =
      state.findSize === "all" ||
      (state.findSize === "large" && room.roomSize === "large") ||
      (state.findSize === "small" && room.roomSize === "small");
    if (!sizeOk) continue;

    const statusOk =
      state.findStatus === "all" ||
      (state.findStatus === "free" && av.status === "free") ||
      (state.findStatus === "busy" && av.status === "busy") ||
      (state.findStatus === "disabled" && av.status === "disabled");
    if (!statusOk) continue;

    if (state.findDuration > 0 && (av.status !== "free" || av.freeMinutes < state.findDuration)) {
      continue;
    }

    matched.push({ room, av, dist: getDeskDistance(room.id) });
    matchedIds.add(room.id);
  }

  // Sort: free rooms first, sorted by continuous free duration descending, then closest to desk, then roomId
  const statusRank = { free: 0, busy: 1, disabled: 2, unknown: 3 };
  matched.sort((a, b) => {
    const sr = statusRank[a.av.status] - statusRank[b.av.status];
    if (sr !== 0) return sr;
    if (a.av.status === "free") {
      // Longer continuous free duration first
      if (b.av.freeMinutes !== a.av.freeMinutes) return b.av.freeMinutes - a.av.freeMinutes;
      // Prefer non-lab rooms slightly over lab rooms
      const labA = a.av.labNote ? 1 : 0;
      const labB = b.av.labNote ? 1 : 0;
      if (labA !== labB) return labA - labB;
      // Prefer closer to teacher's desk
      if (a.dist !== b.dist) return a.dist - b.dist;
    }
    return a.room.id.localeCompare(b.room.id, "en", { numeric: true });
  });

  return { counts, matched, matchedIds };
}

function getFindCapsuleText(nowMs = Date.now()) {
  const isNow = state.findTimeMin === null && state.selectedDate === getBjtParts(nowMs).ymd;
  const timePart = isNow ? "现在" : formatMinToHhmm(getEffectiveFindMin(nowMs));
  const durMap = { 0: "任意时长", 30: "≥30分", 60: "≥1h", 90: "≥1.5h", 120: "≥2h", 180: "≥3h" };
  const durPart = durMap[state.findDuration] || "任意时长";
  const parts = [timePart, durPart];
  if (state.findSize === "large") parts.push("大教室");
  else if (state.findSize === "small") parts.push("小教室");
  if (state.findStatus === "busy") parts.push("仅占用");
  else if (state.findStatus === "all") parts.push("全部状态");
  else if (state.findStatus === "disabled") parts.push("已停用");
  return parts.join(" · ");
}

// ===== Toast & Refresh =====

function getStayPlans(schedule = state.schedule, date = state.selectedDate) {
  if (stayPlansSchedule !== schedule) {
    stayPlansSchedule = schedule;
    stayPlansByDate.clear();
  }
  if (!stayPlansByDate.has(date)) stayPlansByDate.set(date, computeRoomStayPlans(schedule, date));
  return stayPlansByDate.get(date);
}

function stayPlanKey(data, plan) {
  return JSON.stringify(data.physLessons.map(({ lesson }, i) => [lesson.lessonUid, plan.seq[i]]));
}

function getSelectedStayPlan(data) {
  const selected = state.selectedStayPlan;
  if (selected?.date !== data.date || state.filterStudentId) return null;
  return data.plans.find((plan) => stayPlanKey(data, plan) === selected.key) ||
    data.evaluatePlan?.(selected.rooms, { tag: "当前方案" }) || null;
}

function clearStaySelection() {
  state.selectedStayPlan = null;
  state.stayAlert = null;
  state.selectedRoomId = null;
}

function checkSelectedStayPlan(before, after) {
  const selected = state.selectedStayPlan;
  if (selected?.date !== before.date) return;
  const reasons = [];
  const roomsByLesson = new Map(JSON.parse(selected.key));
  const nextLessons = new Map(after.physLessons.map((item) => [item.lesson.lessonUid, item]));
  before.physLessons.forEach((previous) => {
    const uid = previous.lesson.lessonUid;
    const room = roomsByLesson.get(uid);
    const next = nextLessons.get(uid);
    const { seq, lesson } = next || previous;
    const reason = !next ? "课节已取消、改为线上或移出当日"
      : !after.ok ? "最新课表缺少闲忙，无法确认可用"
      : after.roomIssue?.(room, next);
    if (reason) reasons.push(`第 ${seq} 节 ${lesson.startTime}–${lesson.endTime} ${room}：${reason}`);
  });
  for (const { seq, lesson } of after.physLessons) {
    if (!roomsByLesson.has(lesson.lessonUid)) {
      reasons.push(`第 ${seq} 节 ${lesson.startTime}–${lesson.endTime} ${lesson.roomId}：课表新增或调整了线下课节`);
    }
  }
  if (!reasons.length) {
    const rooms = after.physLessons.map(({ lesson }) => roomsByLesson.get(lesson.lessonUid));
    state.selectedStayPlan = { date: after.date, rooms, key: stayPlanKey(after, { seq: rooms }) };
    return;
  }
  clearStaySelection();
  state.stayAlert = { date: after.date, reasons };
  void notifyStayConflict();
}

function canNotifyStayConflict() {
  return typeof Notification !== "undefined" &&
    typeof ServiceWorkerRegistration !== "undefined" &&
    typeof ServiceWorkerRegistration.prototype.showNotification === "function";
}

async function notifyStayConflict() {
  if (!canNotifyStayConflict() || Notification.permission !== "granted") return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.showNotification("所选路线不可用", {
      body: "打开苏悦 12F 查看冲突详情并重新选择路线。",
      tag: "suyue-route-unavailable",
    });
  } catch {
    // The in-app alert remains available when system notifications are blocked.
  }
}

async function requestStayNotifications() {
  try {
    const permission = await Notification.requestPermission();
    if (!state.unlocked) return;
    if (permission === "granted") showToast("已开启路线系统通知");
    else if (permission === "denied") showToast("浏览器已阻止系统通知，仍可查看应用内预警", true);
    updateUI();
  } catch {
    if (state.unlocked) showToast("无法开启系统通知，仍可查看应用内预警", true);
  }
}

function getRouteItinerary(itinerary, data, plan, priorityUid) {
  if (!plan) return itinerary;
  const roomsByLesson = new Map(data.physLessons.map(({ lesson }, i) => [lesson.lessonUid, plan.seq[i]]));
  return buildDayItinerary(itinerary.lessons.map(({ lesson }) =>
    roomsByLesson.has(lesson.lessonUid) ? { ...lesson, roomId: roomsByLesson.get(lesson.lessonUid) } : lesson
  ), priorityUid);
}

function getRouteChanges(schedule) {
  const date = state.selectedDate;
  const before = getStayPlans();
  const after = getStayPlans(schedule, date);
  const changes = new Set();
  const oldLessons = new Map(before.dayLessons.map((lesson, i) => [lesson.lessonUid, { lesson, i }]));
  const describe = (lesson) => `${lesson.startTime}–${lesson.endTime} ${lesson.roomId || "线上"}`;
  after.dayLessons.forEach((lesson, i) => {
    const previous = oldLessons.get(lesson.lessonUid);
    oldLessons.delete(lesson.lessonUid);
    if (!previous) changes.add(`第 ${i + 1} 节新增 ${describe(lesson)}`);
    else if (describe(previous.lesson) !== describe(lesson)) {
      changes.add(`第 ${i + 1} 节课表有变（${describe(previous.lesson)} → ${describe(lesson)}）`);
    } else if (lessonTitle(previous.lesson) !== lessonTitle(lesson) || previous.lesson.mode !== lesson.mode) {
      changes.add(`第 ${i + 1} 节 ${describe(lesson)} 课程信息有变`);
    }
  });
  for (const { lesson, i } of oldLessons.values()) changes.add(`原第 ${i + 1} 节 ${describe(lesson)} 已移出当日课表`);

  const oldPhysical = new Map(before.physLessons.map((item) => [item.lesson.lessonUid, item]));
  const newPhysical = new Map(after.physLessons.map((item) => [item.lesson.lessonUid, item]));
  for (const data of [before, after]) {
    for (const plan of [...data.plans, data.baseline].filter(Boolean)) {
      data.physLessons.forEach(({ lesson }, i) => {
        const oldItem = oldPhysical.get(lesson.lessonUid);
        const item = newPhysical.get(lesson.lessonUid);
        if (!oldItem || !item) return;
        const room = plan.seq[i];
        const was = before.roomIssue?.(room, oldItem);
        const now = after.roomIssue?.(room, item);
        if (was === now || (!now && was !== "已被占用")) return;
        if (now === undefined) return;
        changes.add(`第 ${item.seq} 节 ${item.lesson.startTime}–${item.lesson.endTime} ${room} ${now || "已空出"}`);
      });
    }
  }
  const keys = (data) => data.plans.map((p) => stayPlanKey(data, p)).sort().join("\n");
  if (keys(before) !== keys(after)) changes.add("可选教室方案已更新");
  if (before.ok && !after.ok && before.physLessons.length) changes.add("最新数据缺少教室闲忙");
  checkSelectedStayPlan(before, after);
  return [...changes];
}

function showToast(msg, isError = false, ms = 2800) {
  state.toastMessage = msg;
  state.toastIsError = isError;
  renderToastBar();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    state.toastMessage = null;
    state.toastIsError = false;
    renderToastBar();
  }, ms);
}

function formatUpdatedShort() {
  const ts = state.envelope?.updated_at || state.schedule?.generatedAt || "";
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : "--";
}

async function manualRefresh() {
  if (!state.unlocked) return;
  if (state.updateAvailable) {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
      }
    } catch {
      // fall through
    }
    location.reload();
    return;
  }
  if (state.refreshing) return;
  state.refreshing = true;
  showToast("正在刷新课表与闲忙…", false, 5000);
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.update?.().catch(() => {});
  } catch {
    // ignore
  }
  let result = "error";
  const previousNotice = state.stayNotice;
  const previousAlert = state.stayAlert;
  try {
    result = await refreshCiphertextInBackground();
  } finally {
    state.refreshing = false;
    if (!state.unlocked) return;
    const changes = state.stayNotice !== previousNotice &&
      state.stayNotice?.date === state.selectedDate && state.stayNotice.messages;
    if (result === "updated" && ((state.stayAlert && state.stayAlert !== previousAlert) ||
        (changes?.length && appRoot.querySelector(".stay-notice")))) {
      state.toastMessage = null;
      renderToastBar();
    } else if (result === "updated" && changes?.length) showToast(changes.join("；"), false, 6500);
    else if (result === "updated") showToast(`已更新 · ${formatUpdatedShort()}`, false, 2200);
    else if (result === "unchanged") showToast(`已发布课表无变化 · ${formatUpdatedShort()}`, false, 1800);
    else if (result === "error") showToast(state.refreshError, true, 4200);
  }
}

function refreshCiphertextInBackground() {
  if (!state.unlocked || !state.aesKey) return Promise.resolve("skipped");
  const gen = state.unlockGeneration;
  if (scheduleRefresh?.gen === gen) return scheduleRefresh.promise;
  const promise = checkPublishedSchedule(gen).finally(() => {
    if (scheduleRefresh?.gen === gen) scheduleRefresh = null;
  });
  scheduleRefresh = { gen, promise };
  return promise;
}

async function checkPublishedSchedule(gen) {
  try {
    const freshEnv = await fetchEnvelope();
    if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
    if (state.refreshError && state.toastMessage === state.refreshError) {
      state.toastMessage = null;
      renderToastBar();
    }
    state.refreshError = "";
    if (state.envelope && freshEnv.updated_at === state.envelope.updated_at && freshEnv.ct_b64 === state.envelope.ct_b64) {
      state.usedCacheFallback = false;
      state.updateAvailable = false;
      state.isOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;
      return "unchanged";
    }
    if (state.envelope && freshEnv.salt_b64 !== state.envelope.salt_b64) {
      state.envelope = freshEnv;
      await lockApp(false, "口令已更新，请重新解锁");
      return "locked";
    }
    const schedule = await decryptSchedule(freshEnv, state.aesKey);
    if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
    state.usedCacheFallback = false;
    state.updateAvailable = false;
    state.isOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;
    const previousAlert = state.stayAlert;
    const routeChanges = getRouteChanges(schedule);
    const conflictDetected = state.stayAlert && state.stayAlert !== previousAlert;
    const messages = conflictDetected ? [] : routeChanges;
    if (conflictDetected) state.stayNotice = null;
    if (messages.length) state.stayNotice = { date: state.selectedDate, messages };
    applyUnlockedSchedule(schedule, freshEnv, state.aesKey, true);
    if (messages.length && !appRoot.querySelector(".stay-notice")) {
      showToast(messages.join("；"), false, 6500);
    }
    return "updated";
  } catch (err) {
    if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
    const msg = String(err && err.message ? err.message : "");
    if (msg.startsWith("invalid_")) {
      state.usedCacheFallback = false;
      state.updateAvailable = true;
      showToast("发现新版本，点击菜单刷新更新", false, 4500);
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        reg?.update?.().catch(() => {});
      } catch {
        // ignore
      }
      return "update_available";
    }
    state.usedCacheFallback = true;
    const reason = !navigator.onLine ? "设备离线"
      : err?.name === "TimeoutError" ? "连接超时"
      : /^fetch_\d+$/.test(msg) ? `服务器返回 ${msg.slice(6)}`
      : err instanceof TypeError ? "无法连接服务器" : "无法读取最新数据";
    const message = `刷新失败（${reason}），已保留当前课表与动线`;
    if (state.selectedStayPlan?.date === state.selectedDate && state.refreshError !== message && !state.refreshing) {
      showToast(message, true, 4200);
    }
    state.refreshError = message;
    return "error";
  }
}

async function checkStayRoute() {
  const date = state.selectedDate;
  const notice = state.stayNotice;
  const alert = state.stayAlert;
  const result = await refreshCiphertextInBackground();
  if (!state.unlocked || state.selectedDate !== date) return;
  if (result === "error") showToast(state.refreshError, true, 4200);
  if (result === "unchanged" ||
      (result === "updated" && state.stayNotice === notice && state.stayAlert === alert)) {
    showToast("课表与教室闲忙无变化", false, 1800);
  }
}

async function handleExportMonth() {
  if (!state.schedule) return;
  const monthYm = state.calendarMonth || (state.selectedDate ? state.selectedDate.slice(0, 7) : null);
  try {
    const gen = state.unlockGeneration;
    const result = await exportScheduleIcs(state.schedule, monthYm ? { month: monthYm } : {});
    if (!state.unlocked || gen !== state.unlockGeneration || result.aborted) return;
    showToast(`已导出 ${monthYm ? Number(monthYm.slice(5, 7)) + "月" : ""}课表日历 (.ics)`, false, 2800);
  } catch {
    showToast("导出失败", true, 2600);
  }
}

// ===== Auth Lifecycle =====

function applyUnlockedSchedule(schedule, envelope, aesKey, preserveSelection = false) {
  const panelScroll = preserveSelection ? dom.panelStage?.scrollTop : 0;
  if ("caches" in window) {
    caches.open(DATA_CACHE)
      .then((cache) => cache.put(
        new URL(DATA_URL, location.href),
        new Response(JSON.stringify(envelope), { headers: { "Content-Type": "application/json" } })
      ))
      .catch(() => {});
  }
  state.unlocking = false;
  state.unlocked = true;
  state.envelope = envelope;
  state.aesKey = aesKey;
  state.schedule = schedule;
  state.studentsById = new Map(schedule.students.map((s) => [s.id, s]));

  const todayYmd = getBjtParts().ymd;
  state.lastKnownBjtDate = todayYmd;

  const validDates = new Set(schedule.windowDays.map((d) => d.date));
  if (!preserveSelection || !state.selectedDate) {
    state.selectedDate = validDates.has(todayYmd) ? todayYmd : schedule.windowDays[0].date;
    state.userSelectedDate = false;
  }
  if (!preserveSelection || !state.calendarMonth) {
    state.calendarMonth = state.selectedDate.slice(0, 7);
  }
  if (state.filterStudentId && !state.studentsById.has(state.filterStudentId)) {
    state.filterStudentId = null;
  }
  if (state.selectedLessonUid && !schedule.lessons.some((l) => l.lessonUid === state.selectedLessonUid)) {
    state.selectedLessonUid = null;
    if (state.subView === "lesson") state.subView = null;
  }

  startTimers();
  renderApp();
  if (panelScroll && dom.panelStage) dom.panelStage.scrollTop = panelScroll;
}

function stopTimers() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  if (stayPollTimer) { clearInterval(stayPollTimer); stayPollTimer = null; }
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (refreshFeedbackTimer) { clearTimeout(refreshFeedbackTimer); refreshFeedbackTimer = null; }
  if (mapResizeObserver) { mapResizeObserver.disconnect(); mapResizeObserver = null; }
  stopSheetSpring();
}

function startTimers() {
  stopTimers();
  stayPollTimer = setInterval(() => {
    if (document.visibilityState === "visible" && state.selectedStayPlan?.date === state.selectedDate) {
      void refreshCiphertextInBackground();
    }
  }, 5 * 60_000);
  // Targeted minute/30s updates — NEVER redraws SVG unless class state boundary changed!
  tickTimer = setInterval(() => {
    if (!state.unlocked || document.visibilityState !== "visible") return;
    const nowMs = Date.now();
    const nowBjt = getBjtParts(nowMs).ymd;
    if (nowBjt !== state.lastKnownBjtDate) {
      if (!state.userSelectedDate && state.schedule.windowDays.some((d) => d.date === nowBjt)) {
        selectDate(nowBjt, { userSelected: false, closeMonth: false });
      }
      state.lastKnownBjtDate = nowBjt;
      refreshCiphertextInBackground();
      updateUI();
      return;
    }

    const visibleLessons = getDayLessons(state.selectedDate, true);
    const focus = getFocusLessonInfo(state.selectedDate, visibleLessons, nowMs);
    const boundaryKey = `${nowBjt}|${state.selectedDate}|${focus.kind}|${focus.lesson?.lessonUid || ""}|${focus.nextLesson?.lessonUid || ""}`;
    if (boundaryKey !== lastClockBoundaryKey) {
      updateUI();
      return;
    }

    // Targeted partial DOM patch only (zero SVG redraw!)
    patchLiveClockNodes(focus, nowMs);
  }, 30_000);
}

function patchLiveClockNodes(focus, nowMs) {
  const countdownText = formatCountdown(focus, nowMs);
  appRoot.querySelectorAll("[data-live-countdown]").forEach((el) => {
    el.textContent = countdownText;
  });

  const progress = getLessonProgressRatio(focus, nowMs);
  if (progress) {
    const valueText = progress.minutes >= 120
      ? `${(progress.minutes / 60).toFixed(1)}h`
      : String(progress.minutes);
    const unitText = progress.minutes >= 120 ? "" : "分";
    const isLive = focus.kind === "current";
    appRoot.querySelectorAll("[data-live-hero-val]").forEach((el) => { el.textContent = valueText; });
    appRoot.querySelectorAll("[data-live-hero-unit]").forEach((el) => { el.textContent = unitText; el.hidden = !unitText; });
    appRoot.querySelectorAll("[data-live-hero-sub]").forEach((el) => {
      el.textContent = isLive ? `${progress.label} · ${progress.pct}%` : progress.label;
    });
    const r = 64;
    const cx = 90;
    const cy = 76;
    const clamped = Math.max(0.02, Math.min(1, progress.ratio));
    const arcLen = Math.PI * r;
    const dashOffset = arcLen * (1 - clamped);
    const angle = Math.PI * (1 - clamped);
    appRoot.querySelectorAll("[data-live-gauge-arc]").forEach((el) => {
      el.setAttribute("stroke-dashoffset", dashOffset.toFixed(2));
    });
    appRoot.querySelectorAll("[data-live-gauge-tip]").forEach((el) => {
      el.setAttribute("cx", (cx + r * Math.cos(angle)).toFixed(1));
      el.setAttribute("cy", (cy - r * Math.sin(angle)).toFixed(1));
    });
    const compactCirc = 2 * Math.PI * 13;
    const compactClamped = Math.max(0.04, Math.min(1, progress.ratio));
    appRoot.querySelectorAll("[data-live-compact-ring]").forEach((el) => {
      el.setAttribute("stroke-dashoffset", (compactCirc * (1 - compactClamped)).toFixed(2));
    });
    appRoot.querySelectorAll("[data-live-compact-pct]").forEach((el) => {
      el.textContent = `${progress.pct}%`;
    });
  }

  const bjt = getBjtParts(nowMs);
  appRoot.querySelectorAll("[data-live-rhythm-now]").forEach((el) => {
    el.textContent = `${bjt.hhmm} 当前`;
  });

  const queryMin = getEffectiveFindMin(nowMs);
  appRoot.querySelectorAll("[data-live-timeline-pin]").forEach((pin) => {
    if (queryMin >= AXIS_START_MIN && queryMin <= AXIS_END_MIN) {
      const pct = ((queryMin - AXIS_START_MIN) / AXIS_SPAN_MIN) * 100;
      pin.hidden = false;
      pin.style.left = `${pct.toFixed(2)}%`;
    } else {
      pin.hidden = true;
    }
  });

  if (state.selectedRoomId && state.subView === "room") {
    const av = getRoomAvailabilityAt(state.selectedRoomId, state.selectedDate, queryMin);
    const statusText = formatRoomDetailStatus(av, queryMin);
    appRoot.querySelectorAll("[data-live-free-text]").forEach((el) => {
      el.textContent = statusText;
    });
  }

  if (state.mode === "find" && state.findTimeMin === null) {
    const capsuleEl = appRoot.querySelector("[data-live-capsule]");
    if (capsuleEl) capsuleEl.textContent = getFindCapsuleText(nowMs);
  }
}

async function lockApp(broadcast = true, errorMessage = "") {
  state.unlockGeneration += 1;
  state.unlocked = false;
  state.unlocking = false;
  state.aesKey = null;
  state.schedule = null;
  state.studentsById = new Map();
  state.selectedDate = null;
  state.calendarMonth = null;
  state.monthOpen = false;
  state.userSelectedDate = false;
  state.mode = "schedule";
  state.subView = null;
  state.subViewReturn = null;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.detailGroupUids = [];
  state.expandedSignals = new Set();
  state.selectedRoomId = null;
  state.stayExpanded = false;
  state.selectedStayPlan = null;
  state.stayAlert = null;
  state.stayNotice = null;
  state.refreshError = "";
  state.findExpanded = false;
  state.findTimeMin = null;
  state.findDuration = 0;
  state.findSize = "all";
  state.findStatus = "free";
  state.filterStudentId = null;
  state.moreMenuOpen = false;
  state.mapOptionsOpen = false;
  state.toastMessage = null;
  state.mobileMapOpen = false;
  state.mobileSheetState = "peek";
  state.mapOrientation = desktopLayout.matches ? "landscape" : "portrait";
  state.userMapOrientation = null;
  state.scale = 1;
  state.tx = 0;
  state.ty = 0;
  lastClockBoundaryKey = "";

  stopTimers();
  revokeAllExportUrls();
  document.removeEventListener("pointerdown", handleGlobalPointerDown);
  dom = {};
  appRoot.replaceChildren();
  await clearRememberedKey();

  if (broadcast && lockSync) lockSync.broadcastLock();
  renderUnlockScreen(errorMessage);
}

// ===== Unlock Screen =====

function renderUnlockScreen(initialError = "") {
  appRoot.innerHTML = "";
  let passwordVisible = false;

  const input = htmlEl("input", {
    id: "passphrase-input",
    class: "unlock-input",
    type: "password",
    placeholder: "输入访问口令",
    autocomplete: "current-password",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    "aria-label": "口令",
    required: true,
  });

  const toggleBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "unlock-toggle",
      "aria-label": "显示口令",
      "aria-pressed": "false",
      onClick: () => {
        passwordVisible = !passwordVisible;
        input.type = passwordVisible ? "text" : "password";
        toggleBtn.setAttribute("aria-label", passwordVisible ? "隐藏口令" : "显示口令");
        toggleBtn.setAttribute("aria-pressed", String(passwordVisible));
        toggleBtn.replaceChildren(createIconSvg(passwordVisible ? "eye-off" : "eye"));
        input.focus();
      },
    },
    [createIconSvg("eye")]
  );

  const submitBtn = bindPress(htmlEl("button", { type: "submit", class: "unlock-submit", text: "解锁" }));
  const errorEl = htmlEl("p", { class: "unlock-error", role: "alert", "aria-live": "assertive", text: initialError });

  const form = htmlEl(
    "form",
    {
      class: "unlock-card",
      novalidate: true,
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (state.unlocking) return;
        const passphrase = input.value;
        if (!passphrase) {
          errorEl.textContent = "请输入口令";
          input.focus();
          return;
        }
        const gen = ++state.unlockGeneration;
        state.unlocking = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "解锁中…";
        errorEl.textContent = "";

        try {
          let envelope = state.envelope;
          if (!envelope) {
            try {
              envelope = await loadStartupEnvelope();
              state.envelope = envelope;
            } catch {
              if (gen !== state.unlockGeneration) return;
              errorEl.textContent = "离线数据不可用";
              input.focus();
              return;
            }
          }

          let aesKey;
          let schedule;
          try {
            aesKey = await deriveAesKey(passphrase, envelope);
            schedule = await decryptSchedule(envelope, aesKey);
          } catch (err) {
            if (gen !== state.unlockGeneration) return;
            errorEl.textContent = err && err.name === "OperationError" ? "口令不正确" : "数据校验失败";
            input.focus();
            input.select();
            return;
          }

          if (gen !== state.unlockGeneration) return;
          input.value = "";
          await saveRememberedKey(envelope, aesKey);
          try { navigator.storage?.persist?.().catch(() => {}); } catch { /* ignore */ }
          if (gen !== state.unlockGeneration) return;
          applyUnlockedSchedule(schedule, envelope, aesKey, false);
        } finally {
          if (gen === state.unlockGeneration && !state.unlocked) {
            state.unlocking = false;
            submitBtn.disabled = false;
            submitBtn.textContent = "解锁";
          }
        }
      },
    },
    [
      htmlEl("div", { class: "unlock-brand" }, [
        htmlEl("h1", { class: "unlock-title", text: "苏悦 12F" }),
        htmlEl("p", { class: "unlock-subtitle", text: "端到端加密课表与教室导览" }),
      ]),
      htmlEl("label", { class: "sr-only", for: "passphrase-input", text: "口令" }),
      htmlEl("div", { class: "unlock-field" }, [input, toggleBtn]),
      submitBtn,
      errorEl,
    ]
  );

  appRoot.appendChild(htmlEl("main", { class: "unlock-screen" }, [form]));
  input.focus();
}

// ===== Static Architectural Floorplan SVG =====

function isMapLandscape() {
  return state.mapOrientation === "landscape";
}

function getMapViewBoxDims() {
  return isMapLandscape() ? { w: 1800, h: 1080 } : { w: 1080, h: 1800 };
}

function buildOfficeEWallPath(item) {
  const [x, y, w, h] = item.rect;
  const x2 = x + w;
  const y2 = y + h;
  const openings = (item.openings || []).map((p) => p[1]).sort((a, b) => a - b);
  const half = 12;
  const segs = [`M${x} ${y}H${x2}V${y2}H${x}`];
  let curY = y;
  for (const oy of openings) {
    const g1 = Math.max(curY, oy - half);
    const g2 = Math.min(y2, oy + half);
    if (g1 > curY) segs.push(`M${x} ${curY}V${g1}`);
    curY = g2;
  }
  if (curY < y2) segs.push(`M${x} ${curY}V${y2}`);
  return segs.join(" ");
}

function createStaticFloorplanSvg() {
  const land = isMapLandscape();
  const svg = svgEl("svg", {
    class: "floorplan-svg",
    viewBox: land ? "0 0 1800 1080" : viewBox,
    preserveAspectRatio: "xMidYMid meet",
    role: "group",
    "aria-label": "苏悦 12F 平面图",
  });
  const world = svgEl("g", {
    id: "fp-world",
    ...(land ? { transform: "translate(0, 1080) rotate(-90)" } : {}),
  });
  svg.appendChild(world);

  // 1. Architectural Shell & Corridors
  const gShell = svgEl("g", { id: "layer-shell" });
  gShell.appendChild(svgEl("polygon", {
    class: "fp-shell",
    points: shell.poly.map((p) => `${p[0]},${p[1]}`).join(" "),
  }));
  for (const linePts of shell.windows) {
    gShell.appendChild(svgEl("polyline", {
      class: "fp-window",
      points: linePts.map((p) => `${p[0]},${p[1]}`).join(" "),
    }));
  }
  world.appendChild(gShell);

  // 2. Soft Rounded Rooms + Architectural Core
  const gRooms = svgEl("g", { id: "layer-rooms" });
  for (const r of rooms) {
    const [x, y, w, h] = r.rect;
    const sizeClass = r.roomSize === "large" ? "is-large" : "is-small";
    // Inset slightly by 2 units for crisp architectural grout gap between neighboring rooms!
    gRooms.appendChild(svgEl("rect", {
      class: `fp-room-fill ${sizeClass}`,
      "data-room-id": r.id,
      "data-room-size": r.roomSize || "small",
      x: x + 1.5,
      y: y + 1.5,
      width: Math.max(4, w - 3),
      height: Math.max(4, h - 3),
      rx: 6,
    }));
  }

  // Unified core blocks
  const coreById = new Map(core.map((c) => [c.id, c]));
  const landing = coreById.get("landing");
  const coreN = coreById.get("coreN");
  const coreS = coreById.get("coreS");
  if (coreN && landing) {
    const [nx, ny, nw, nh] = coreN.rect;
    const [lx, ly, lw] = landing.rect;
    const tPath = `M${lx} ${ly}H${lx + lw}V${ny}H${nx + nw}V${ny + nh}H${nx}V${ny}H${lx}Z`;
    gRooms.appendChild(svgEl("path", { class: "fp-core", d: tPath }));
  } else if (coreN) {
    const [x, y, w, h] = coreN.rect;
    gRooms.appendChild(svgEl("rect", { class: "fp-core", x, y, width: w, height: h, rx: 8 }));
  }
  if (coreS) {
    const [x, y, w, h] = coreS.rect;
    gRooms.appendChild(svgEl("rect", { class: "fp-core", x, y, width: w, height: h, rx: 8 }));
  }

  // Subtle architectural core detailing (stairs & passenger lift bays)
  if (coreN) {
    const [nx, ny, nw, nh] = coreN.rect;
    const sx = nx + 114;
    const sy = ny + 36;
    const steps = Array.from({ length: 10 }, (_, i) => `M${sx + i * 16} ${sy}v60`).join(" ");
    gRooms.appendChild(svgEl("path", { class: "fp-core-detail", d: `M${sx} ${sy}h160v60h-160Z ${steps}` }));
    gRooms.appendChild(svgEl("path", { class: "fp-core-subdivide", d: `M${nx + 18} ${ny + 180}H${nx + nw - 18} M${nx + 182} ${ny + 180}V${ny + nh - 108}` }));
    const liftY = ny + nh;
    for (let i = 0; i < 4; i++) {
      const lx = nx + 18 + i * 82;
      gRooms.appendChild(svgEl("path", { class: "fp-core-detail", d: `M${lx} ${liftY - 2}v-68h68v68` }));
    }
  }
  if (coreS) {
    const [sx0, sy0, sw0, sh0] = coreS.rect;
    for (let i = 0; i < 3; i++) {
      const lx = sx0 + 100 + i * 82;
      gRooms.appendChild(svgEl("path", { class: "fp-core-detail", d: `M${lx} ${sy0 + 2}v68h68v-68` }));
    }
    const sx = sx0 + 98;
    const sy = sy0 + sh0 - 110;
    const steps = Array.from({ length: 10 }, (_, i) => `M${sx + i * 16} ${sy}v60`).join(" ");
    gRooms.appendChild(svgEl("path", { class: "fp-core-detail", d: `M${sx} ${sy}h160v60h-160Z ${steps}` }));
  }
  world.appendChild(gRooms);

  // 3. Landmarks & Home Desk
  const gLandmarks = svgEl("g", { id: "layer-landmarks" });
  for (const lm of landmarks) {
    const [x, y, w, h] = lm.rect;
    if (lm.id === "hall") {
      gLandmarks.appendChild(svgEl("rect", { class: "fp-landmark-hall", x, y, width: w, height: h, rx: 6 }));
      gLandmarks.appendChild(svgEl("path", {
        class: "fp-hall-portal",
        d: `M${x} ${y + 18}v16 M${x} ${y + h - 34}v16 M${x + w} ${y + 18}v16 M${x + w} ${y + h - 34}v16`,
      }));
    } else if (lm.id === "officeE") {
      gLandmarks.appendChild(svgEl("rect", { class: "fp-landmark-office-e", x, y, width: w, height: h, rx: 6 }));
      gLandmarks.appendChild(svgEl("path", { class: "fp-office-e-wall", d: buildOfficeEWallPath(lm) }));
      gLandmarks.appendChild(svgEl("line", { class: "fp-office-e-window-line", x1: x + w - 12, y1: y + 10, x2: x + w - 12, y2: y + h - 10 }));
    } else if (lm.id === "teaN" || lm.id === "teaC") {
      gLandmarks.appendChild(svgEl("rect", { class: "fp-landmark-lounge", x: x + 2, y: y + 2, width: w - 4, height: h - 4, rx: 8 }));
    } else if (lm.id === "front") {
      gLandmarks.appendChild(svgEl("rect", { class: "fp-landmark-front", x, y, width: w, height: h, rx: 10 }));
    } else {
      gLandmarks.appendChild(svgEl("rect", { class: "fp-landmark-muted", x: x + 2, y: y + 2, width: w - 4, height: h - 4, rx: 8 }));
    }
  }

  for (const [dx, dy] of desks) {
    const isHome = dx === homeDesk.pos[0] && dy === homeDesk.pos[1];
    if (isHome) {
      gLandmarks.appendChild(svgEl("rect", {
        class: "fp-home-desk",
        x: dx - 14,
        y: dy - 14,
        width: 28,
        height: 28,
        rx: 7,
        role: "img",
        "aria-label": homeDesk.ariaLabel,
      }));
    } else {
      gLandmarks.appendChild(svgEl("rect", {
        class: "fp-desk",
        x: dx - 13,
        y: dy - 6.5,
        width: 26,
        height: 13,
        rx: 4,
      }));
    }
  }

  const landmarkLabelSpecs = [
    { x: 490, y: 74, text: "茶水", zoomOnly: false },
    { x: 812, y: 1056, text: "茶水", zoomOnly: false },
    { x: 490, y: 1030, text: "电梯厅", zoomOnly: false },
    { x: 577, y: 705, text: "卫生间", zoomOnly: false },
    { x: 160, y: 1079, text: "前台", zoomOnly: true },
  ];
  for (const spec of landmarkLabelSpecs) {
    gLandmarks.appendChild(svgEl("text", {
      "data-landmark": spec.text,
      class: spec.zoomOnly ? "fp-landmark-label fp-landmark-zoom-only" : "fp-landmark-label",
      x: spec.x,
      y: spec.y,
      "data-base-px": "11",
    }, spec.text));
  }
  world.appendChild(gLandmarks);

  // 4-7. Dynamic layers
  world.appendChild(svgEl("g", { id: "layer-room-states" }));
  world.appendChild(svgEl("g", { id: "layer-routes" }));
  world.appendChild(svgEl("g", { id: "layer-labels-and-markers" }));
  world.appendChild(svgEl("g", { id: "layer-hit-areas" }));
  return svg;
}

function applyMapOrientation() {
  if (!dom.svg) return;
  const land = isMapLandscape();
  dom.svg.setAttribute("viewBox", land ? "0 0 1800 1080" : viewBox);
  const world = dom.svg.querySelector("#fp-world");
  if (world) {
    if (land) world.setAttribute("transform", "translate(0, 1080) rotate(-90)");
    else world.removeAttribute("transform");
  }
  dom.mapStage.dataset.orientation = state.mapOrientation;
}

// ===== Main Unlocked Shell =====

function createDesktopRail() {
  const scheduleBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "schedule",
    "aria-label": "课表",
    title: "课表",
    onClick: () => {
      state.monthOpen = false;
      setMode("schedule");
      updateUI();
    },
  }, [createIconSvg("schedule", 19)]);

  const findBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "find",
    "aria-label": "找教室",
    title: "找教室",
    onClick: () => {
      state.monthOpen = false;
      setMode("find");
      updateUI();
    },
  }, [createIconSvg("rooms", 19)]);

  const calendarBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "calendar",
    "aria-label": "展开或收起月历",
    title: "月历",
    onClick: () => {
      state.monthOpen = !state.monthOpen;
      if (state.monthOpen && state.selectedDate) {
        state.calendarMonth = state.selectedDate.slice(0, 7);
      }
      updateUI();
    },
  }, [createIconSvg("calendar", 19)]);

  const searchBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "search",
    "aria-label": "全局搜索",
    title: "搜索学生、课程或房号",
    onClick: () => openSearch(),
  }, [createIconSvg("search", 19)]);

  const refreshBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "refresh",
    "aria-label": "刷新课表与闲忙",
    title: "刷新课表与教室闲忙",
    onClick: () => manualRefresh(),
  }, [createIconSvg("refresh", 18)]);

  const exportBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "export",
    "aria-label": "导出本月课表",
    title: "导出本月 .ics",
    onClick: () => handleExportMonth(),
  }, [createIconSvg("download", 18)]);

  const lockBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn is-lock",
    "data-rail-id": "lock",
    "aria-label": "锁定应用",
    title: "锁定",
    onClick: () => lockApp(true),
  }, [createIconSvg("lock", 18)]);

  const rail = htmlEl("nav", { class: "app-rail", "aria-label": "主导航栏" }, [
    htmlEl("div", { class: "rail-brand", title: "苏悦 12F", "aria-hidden": "true" }, [
      createIconSvg("compass", 20),
    ]),
    htmlEl("div", { class: "rail-group" }, [scheduleBtn, findBtn, calendarBtn, searchBtn]),
    htmlEl("div", { class: "rail-spacer", "aria-hidden": "true" }),
    htmlEl("div", { class: "rail-group" }, [refreshBtn, exportBtn, lockBtn]),
  ]);

  return {
    rail,
    buttons: { schedule: scheduleBtn, find: findBtn, calendar: calendarBtn, refresh: refreshBtn },
  };
}

function updateDeckOverflowMask() {
  if (!dom.desktopDeckWrap || !dom.desktopDeck) return;
  const el = dom.desktopDeck;
  const maxScroll = el.scrollWidth - el.clientWidth;
  dom.desktopDeckWrap.classList.toggle("is-overflow-left", el.scrollLeft > 6);
  dom.desktopDeckWrap.classList.toggle("is-overflow-right", maxScroll > 6 && el.scrollLeft < maxScroll - 6);
}

function syncDesktopOnlyDom() {
  if (!dom.shellEl || !dom.workspaceStage) return;
  if (desktopLayout.matches) {
    if (!dom.appRail) {
      const created = createDesktopRail();
      dom.appRail = created.rail;
      dom.railButtons = created.buttons;
      dom.shellEl.insertBefore(dom.appRail, dom.sidePanel);
    }
    if (!dom.desktopDeckWrap) {
      const deck = htmlEl("section", { class: "desktop-deck", "aria-label": "当日快捷课节" });
      deck.addEventListener("scroll", updateDeckOverflowMask, { passive: true });
      const wrap = htmlEl("div", { class: "desktop-deck-wrap", hidden: true }, [deck]);
      dom.desktopDeck = deck;
      dom.desktopDeckWrap = wrap;
      dom.workspaceStage.appendChild(wrap);
      if (mapResizeObserver) mapResizeObserver.observe(deck);
    }
  } else {
    if (dom.appRail) {
      dom.appRail.remove();
      dom.appRail = null;
      dom.railButtons = null;
    }
    if (dom.desktopDeckWrap) {
      if (mapResizeObserver && dom.desktopDeck) mapResizeObserver.unobserve(dom.desktopDeck);
      dom.desktopDeckWrap.remove();
      dom.desktopDeckWrap = null;
      dom.desktopDeck = null;
    }
  }
}

function updateRailState() {
  if (!dom.railButtons) return;
  const { schedule, find, calendar, refresh } = dom.railButtons;
  const isSched = state.mode === "schedule" && !state.monthOpen;
  const isFind = state.mode === "find" && !state.monthOpen;
  schedule.classList.toggle("is-active", isSched);
  find.classList.toggle("is-active", isFind);
  calendar.classList.toggle("is-active", state.monthOpen);
  schedule.setAttribute("aria-pressed", String(isSched));
  find.setAttribute("aria-pressed", String(isFind));
  calendar.setAttribute("aria-pressed", String(state.monthOpen));
  if (refresh) {
    refresh.classList.toggle("is-spinning", Boolean(state.refreshing));
    refresh.title = state.updateAvailable
      ? "发现新版本，点击刷新"
      : `刷新课表（更新于 ${formatUpdatedShort()}）`;
  }
}

function renderApp() {
  appRoot.innerHTML = "";

  // 1. Minimal Single-Row Top Bar
  const monthLabel = htmlEl("span", { class: "month-label" });
  const monthChevron = createIconSvg("chevron-down", 16);
  monthChevron.classList.add("month-chevron");
  const monthTrigger = htmlEl("button", {
    type: "button",
    class: "month-trigger",
    "aria-expanded": "false",
    "aria-label": "展开或收起月历",
    onClick: () => {
      state.monthOpen = !state.monthOpen;
      if (state.monthOpen && state.selectedDate) {
        state.calendarMonth = state.selectedDate.slice(0, 7);
      }
      updateUI();
    },
  }, [monthLabel, monthChevron]);

  const todayPill = htmlEl("button", {
    type: "button",
    class: "today-pill",
    text: "回今天",
    hidden: true,
    onClick: () => jumpToToday(),
  });

  const studentFilterSlot = htmlEl("div", { class: "student-filter-slot" });

  const moreBtn = htmlEl("button", {
    type: "button",
    class: "icon-btn mobile-more-btn",
    "aria-label": "更多菜单",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
    "data-action": "more-toggle",
    onClick: (ev) => toggleMoreMenu(ev.currentTarget),
  }, [createIconSvg("more", 19)]);

  const topbar = htmlEl("header", { class: "topbar" }, [
    monthTrigger,
    htmlEl("div", { class: "topbar-right" }, [todayPill, studentFilterSlot, moreBtn]),
  ]);

  // 2. Inline Collapsible Month Calendar Popover
  const monthPrevBtn = htmlEl("button", {
    type: "button",
    class: "month-step-btn",
    "aria-label": "上个月",
    text: "‹",
    onClick: () => {
      state.calendarMonth = shiftMonthYm(state.calendarMonth, -1);
      renderCalendarChrome();
    },
  });
  const monthPopoverLabel = htmlEl("span", { class: "month-popover-label" });
  const monthNextBtn = htmlEl("button", {
    type: "button",
    class: "month-step-btn",
    "aria-label": "下个月",
    text: "›",
    onClick: () => {
      state.calendarMonth = shiftMonthYm(state.calendarMonth, 1);
      renderCalendarChrome();
    },
  });
  const monthGrid = htmlEl("div", { class: "month-grid" });
  const monthPopover = htmlEl("div", { class: "month-popover", hidden: true }, [
    htmlEl("div", { class: "month-popover-head" }, [monthPrevBtn, monthPopoverLabel, monthNextBtn]),
    htmlEl("div", { class: "cal-weekdays", "aria-hidden": "true" },
      ["一", "二", "三", "四", "五", "六", "日"].map((d) => htmlEl("span", { class: "cal-weekday-label", text: d }))
    ),
    monthGrid,
  ]);

  // 3. Compact 7-Day Week Strip
  const weekStrip = htmlEl("div", { class: "week-strip", role: "group", "aria-label": "本周日期" });
  const weekStripWrap = htmlEl("div", { class: "week-strip-wrap" }, [weekStrip]);

  // 4. Liquid Sliding Segmented Control (课表 | 找教室)
  const modeSegment = htmlEl("div", {
    class: "mode-segment",
    role: "tablist",
    "aria-label": "功能切换",
    "data-mode": state.mode,
    onKeydown: (ev) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) return;
      ev.preventDefault();
      const next = ev.key === "Home" ? "schedule" : ev.key === "End" ? "find"
        : state.mode === "schedule" ? "find" : "schedule";
      setMode(next);
      modeSegment.querySelector(`[data-mode="${next}"]`)?.focus();
    },
  }, [
    htmlEl("span", { class: "mode-thumb", "aria-hidden": "true" }),
    htmlEl("button", {
      type: "button",
      role: "tab",
      class: "mode-tab",
      "data-mode": "schedule",
      "aria-selected": "true",
      text: "课表",
      onClick: () => setMode("schedule"),
    }),
    htmlEl("button", {
      type: "button",
      role: "tab",
      class: "mode-tab",
      "data-mode": "find",
      "aria-selected": "false",
      text: "找教室",
      onClick: () => setMode("find"),
    }),
  ]);
  const modeRailWrap = htmlEl("div", { class: "mode-rail-wrap" }, [modeSegment]);

  // 5. Toast / Active Student Filter Bar
  const panelToastWrap = htmlEl("div", { class: "panel-toast-wrap" });
  const routeAlertWrap = htmlEl("div", { class: "route-alert-wrap" });

  // 6. Scrollable Content Stage
  const panelStage = htmlEl("div", { class: "panel-stage" });

  const sidePanel = htmlEl("aside", { class: "side-panel", "aria-label": "课表与教室导航" }, [
    topbar,
    monthPopover,
    weekStripWrap,
    modeRailWrap,
    routeAlertWrap,
    panelToastWrap,
    panelStage,
  ]);

  // Mobile floating button to enter full-screen map
  const mobileMapFab = bindPress(htmlEl("button", {
    type: "button",
    class: "mobile-map-fab",
    "aria-label": "打开 12F 平面图",
    onClick: () => openMobileMap(),
  }, [createIconSvg("map", 17), htmlEl("span", { text: "平面图" })]));

  // ===== Map Stage =====
  const svg = createStaticFloorplanSvg();
  const mapTransform = htmlEl("div", { class: "map-transform" }, [svg]);
  const mapViewport = htmlEl("div", { class: "map-viewport" }, [mapTransform]);

  const mobileMapBack = htmlEl("button", {
    type: "button",
    class: "mobile-map-back",
    "aria-label": "返回列表",
    onClick: () => closeMobileMap(),
  }, [createIconSvg("chevron-left", 17), htmlEl("span", { text: "返回" })]);

  const routePill = htmlEl("div", { class: "route-pill", hidden: true, role: "status", "aria-live": "polite" });
  const onlineLeaderSvg = svgEl("svg", { class: "online-leader-svg", "aria-hidden": "true" });
  const onlineIsland = htmlEl("button", {
    type: "button",
    class: "online-island",
    hidden: true,
    onClick: () => openOnlineDetail(),
  });

  // Bottom-right lightweight map floating island: ONLY "复位" and "选项"
  const mapOptionsPopover = htmlEl("div", { class: "map-options-popover", hidden: true, "data-map-popover": "true" });
  const mapResetBtn = htmlEl("button", {
    type: "button",
    class: "map-island-btn",
    text: "复位",
    "aria-label": "复位地图视图",
    onClick: () => {
      setMapTransform(1, 0, 0, true);
    },
  });
  const mapOptionsBtn = htmlEl("button", {
    type: "button",
    class: "map-island-btn",
    text: "选项",
    "aria-expanded": "false",
    "data-action": "map-options-toggle",
    onClick: (ev) => {
      ev.stopPropagation();
      state.mapOptionsOpen = !state.mapOptionsOpen;
      renderMapOptionsPopover();
    },
  });
  const mapIslandWrap = htmlEl("div", { class: "map-island-wrap" }, [
    mapOptionsPopover,
    htmlEl("div", { class: "map-island" }, [
      mapResetBtn,
      htmlEl("span", { class: "map-island-sep", "aria-hidden": "true" }),
      mapOptionsBtn,
    ]),
  ]);

  // Mobile high-damping bottom sheet inside full-screen map
  const sheetGrabberBtn = htmlEl("button", {
    type: "button",
    class: "sheet-grabber-btn",
    "aria-label": "展开或收起底部抽屉",
    onClick: () => {
      setMobileSheetState(state.mobileSheetState === "peek" ? "expanded" : "peek");
    },
  }, [htmlEl("span", { class: "sheet-grabber-bar", "aria-hidden": "true" })]);
  const sheetHeader = htmlEl("div", { class: "sheet-header" }, [sheetGrabberBtn]);
  const sheetPeekBar = htmlEl("div", { class: "sheet-peek-bar" });
  const sheetBody = htmlEl("div", { class: "sheet-body" });
  const mobileSheet = htmlEl("section", { class: "mobile-sheet", "aria-label": "地图详情抽屉" }, [
    sheetHeader,
    sheetPeekBar,
    sheetBody,
  ]);

  const mapStage = htmlEl("main", {
    class: "map-stage",
    "data-zoomed": "false",
    "data-orientation": state.mapOrientation,
  }, [
    mapViewport,
    mobileMapBack,
    routePill,
    onlineLeaderSvg,
    onlineIsland,
    mapIslandWrap,
    mobileSheet,
  ]);

  const workspaceStage = htmlEl("div", { class: "workspace-stage" }, [mapStage]);

  // Popover Menu (⋯)
  const moreMenu = htmlEl("div", { class: "more-menu", role: "menu", hidden: true });

  const safeProbe = htmlEl("div", {
    class: "safe-probe",
    "aria-hidden": "true",
    style: "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:var(--safe-top);padding-bottom:var(--safe-bottom);",
  });

  const shellEl = htmlEl("div", {
    class: "app-shell",
    "data-mobile-map": String(state.mobileMapOpen),
    "data-mode": state.mode,
  }, [safeProbe, sidePanel, mobileMapFab, workspaceStage, moreMenu]);

  appRoot.appendChild(shellEl);

  dom = {
    safeProbe,
    shellEl,
    appRail: null,
    railButtons: null,
    sidePanel,
    monthTrigger,
    monthLabel,
    todayPill,
    studentFilterSlot,
    moreBtn,
    monthPopover,
    monthPopoverLabel,
    monthGrid,
    weekStripWrap,
    weekStrip,
    modeSegment,
    panelToastWrap,
    routeAlertWrap,
    panelStage,
    mobileMapFab,
    workspaceStage,
    mapStage,
    mapViewport,
    mapTransform,
    svg,
    routePill,
    onlineLeaderSvg,
    onlineIsland,
    mapResetBtn,
    mapOptionsBtn,
    mapOptionsPopover,
    desktopDeckWrap: null,
    desktopDeck: null,
    mobileSheet,
    sheetHeader,
    sheetGrabberBtn,
    sheetPeekBar,
    sheetBody,
    moreMenu,
  };

  syncDesktopOnlyDom();

  mapTransform.addEventListener("transitionend", positionOnlineIsland);
  bindMapGestures();
  bindMobileSheetGestures();

  if (typeof ResizeObserver !== "undefined") {
    mapResizeObserver = new ResizeObserver(() => {
      updateSvgBaseScale();
      updateDynamicLabelSizes();
      positionOnlineIsland();
      updateDeckOverflowMask();
      if (!desktopLayout.matches && state.mobileMapOpen && !sheetSpring.dragging && !sheetSpring.rafId) {
        syncMobileSheetPosition(false);
      }
    });
    mapResizeObserver.observe(mapViewport);
    mapResizeObserver.observe(onlineIsland);
    if (dom.desktopDeck) mapResizeObserver.observe(dom.desktopDeck);
  }

  document.addEventListener("pointerdown", handleGlobalPointerDown);

  updateUI();
  requestAnimationFrame(() => {
    updateSvgBaseScale();
    updateDynamicLabelSizes();
    setMapTransform(state.scale, state.tx, state.ty, false);
    positionOnlineIsland();
  });
}

function handleGlobalPointerDown(ev) {
  if (state.moreMenuOpen && !dom.moreMenu.contains(ev.target) && !ev.target.closest?.('[data-action="more-toggle"]')) {
    closeMoreMenu();
  }
  if (state.mapOptionsOpen && !dom.mapOptionsPopover.contains(ev.target) && !ev.target.closest?.('[data-action="map-options-toggle"]')) {
    state.mapOptionsOpen = false;
    renderMapOptionsPopover();
  }
}

function closeMoreMenu() {
  state.moreMenuOpen = false;
  if (dom.moreMenu) dom.moreMenu.hidden = true;
  if (dom.moreBtn) dom.moreBtn.setAttribute("aria-expanded", "false");
}

function toggleMoreMenu(btn) {
  if (state.moreMenuOpen) {
    closeMoreMenu();
    return;
  }
  state.moreMenuOpen = true;
  renderMoreMenuItems();
  dom.moreMenu.hidden = false;
  const rect = btn.getBoundingClientRect();
  dom.moreMenu.style.top = `${rect.bottom + 6}px`;
  dom.moreMenu.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
  btn.setAttribute("aria-expanded", "true");
}

function renderMoreMenuItems() {
  if (!dom.moreMenu) return;
  const updatedStr = state.isOffline || state.usedCacheFallback
    ? `离线 · ${formatUpdatedShort()}`
    : formatUpdatedShort();
  const refreshTitle = state.updateAvailable ? "更新新版本" : state.refreshing ? "正在刷新…" : "刷新课表";

  const menuItems = [
    htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); openSearch(); },
    }, [htmlEl("span", { text: "搜索" }), htmlEl("span", { class: "more-menu-meta", text: "学生 / 教室" })]),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => {
        closeMoreMenu();
        state.mode = "schedule";
        state.subView = "students";
        updateUI();
      },
    }, [
      htmlEl("span", { text: "按学生筛选" }),
      state.filterStudentId
        ? htmlEl("span", { class: "more-menu-meta", text: state.studentsById.get(state.filterStudentId)?.shortName || "" })
        : null,
    ]),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); manualRefresh(); },
    }, [htmlEl("span", { text: refreshTitle }), htmlEl("span", { class: "more-menu-meta", text: updatedStr })]),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); handleExportMonth(); },
    }, [htmlEl("span", { text: "导出月课表" }), htmlEl("span", { class: "more-menu-meta", text: ".ics" })]),
    htmlEl("div", { class: "more-menu-sep" }),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item is-danger",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); lockApp(true); },
    }, [htmlEl("span", { text: "锁定" })]),
  ];
  dom.moreMenu.replaceChildren(...menuItems.filter(Boolean));
}

// ===== Navigation & State Transitions =====

function setMode(nextMode) {
  if (state.mode === nextMode && !state.subView) return;
  state.mode = nextMode;
  state.subView = null;
  state.subViewReturn = null;
  if (nextMode === "find") {
    state.selectedLessonUid = null;
    state.previewRouteUid = null;
  } else {
    state.findExpanded = false;
  }
  updateUI();
}

function selectDate(ymd, { userSelected = true, closeMonth = true } = {}) {
  if (state.selectedDate !== ymd) {
    clearStaySelection();
    state.stayNotice = null;
    state.stayExpanded = false;
  }
  state.selectedDate = ymd;
  state.calendarMonth = ymd.slice(0, 7);
  state.userSelectedDate = userSelected;
  if (closeMonth) state.monthOpen = false;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.detailGroupUids = [];
  state.findTimeMin = null;
  if (state.subView === "lesson") state.subView = null;
  updateUI();
}

function jumpToToday() {
  selectDate(getBjtParts().ymd, { userSelected: false, closeMonth: true });
}

function openLessonDetail(lessonUid, { openMapOnMobile = false } = {}) {
  const lesson = state.schedule?.lessons.find((l) => l.lessonUid === lessonUid);
  if (!lesson) return;
  state.subViewReturn = { mode: state.mode, subView: state.subView === "lesson" ? null : state.subView };
  state.mode = "schedule";
  state.subView = "lesson";
  state.selectedLessonUid = lessonUid;
  state.previewRouteUid = lessonUid;
  state.selectedRoomId = lesson.roomId || null;
  state.expandedSignals = new Set();

  const dayLessons = getDayLessons(state.selectedDate, true);
  state.detailGroupUids = lesson.roomId
    ? dayLessons.filter((l) => l.roomId === lesson.roomId).map((l) => l.lessonUid)
    : dayLessons.filter((l) => l.mode === "online").map((l) => l.lessonUid);

  if (openMapOnMobile && !desktopLayout.matches) {
    state.mobileMapOpen = true;
    state.mobileSheetState = "peek";
  }

  updateUI();
  if (lesson.roomId) focusRoomGentlyOnMap(lesson.roomId);
  if (!desktopLayout.matches && state.mobileMapOpen) {
    requestAnimationFrame(() => {
      updateSvgBaseScale();
      syncMobileSheetPosition(false);
    });
  }
}

function openRoomDetail(roomId, { openMapOnMobile = false, fromMap = false } = {}) {
  const room = getRoomById(roomId);
  if (!room) return;
  if (state.subView !== "room") {
    state.subViewReturn = { mode: state.mode, subView: state.subView };
  }
  state.selectedRoomId = roomId;
  state.subView = "room";
  if (openMapOnMobile && !desktopLayout.matches) {
    state.mobileMapOpen = true;
    state.mobileSheetState = "peek";
  }
  updateUI();
  if (!fromMap) focusRoomGentlyOnMap(roomId);
  if (!desktopLayout.matches && state.mobileMapOpen) {
    requestAnimationFrame(() => {
      updateSvgBaseScale();
      syncMobileSheetPosition(false);
    });
  }
}

function openOnlineDetail() {
  const onlineLessons = getDayLessons(state.selectedDate, true).filter((l) => l.mode === "online");
  if (!onlineLessons.length) return;
  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  let chosen = onlineLessons[0];
  if (state.selectedDate === todayYmd) {
    chosen = onlineLessons.find((l) => l.startMs <= nowMs && nowMs < l.endMs)
      || onlineLessons.find((l) => l.startMs > nowMs)
      || onlineLessons[0];
  }
  openLessonDetail(chosen.lessonUid);
}

function closeSubView() {
  const ret = state.subViewReturn;
  state.subView = null;
  state.subViewReturn = null;
  if (ret && ret.mode) state.mode = ret.mode;
  if (state.mode === "schedule") {
    state.selectedLessonUid = null;
    state.previewRouteUid = null;
    state.selectedRoomId = null;
  } else {
    state.selectedRoomId = null;
  }
  updateUI();
}

function openMobileMap() {
  if (desktopLayout.matches) return;
  state.mobileMapOpen = true;
  state.mobileSheetState = "peek";
  dom.shellEl.setAttribute("data-mobile-map", "true");
  renderMobileSheet();
  requestAnimationFrame(() => {
    updateSvgBaseScale();
    updateDynamicLabelSizes();
    syncMobileSheetPosition(false);
    positionOnlineIsland();
  });
}

function closeMobileMap() {
  state.mobileMapOpen = false;
  dom.shellEl.setAttribute("data-mobile-map", "false");
  stopSheetSpring();
}

function selectStudentFilter(studentId) {
  state.filterStudentId = studentId;
  state.subView = null;
  state.mode = "schedule";
  const currentMatches = getDayLessons(state.selectedDate, true);
  if (currentMatches.length === 0) {
    const firstMatchDay = state.schedule.windowDays.find((d) => getDayLessons(d.date, true).length > 0);
    if (firstMatchDay) {
      selectDate(firstMatchDay.date);
      return;
    }
  }
  updateUI();
}

// ===== Master UI Render =====

function updateUI() {
  if (!state.unlocked || !state.schedule || !dom.shellEl) return;
  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  const fullDayLessons = getDayLessons(state.selectedDate, false);
  const visibleDayLessons = getDayLessons(state.selectedDate, true);
  const focusInfo = getFocusLessonInfo(state.selectedDate, visibleDayLessons, nowMs);

  lastClockBoundaryKey = `${todayYmd}|${state.selectedDate}|${focusInfo.kind}|${focusInfo.lesson?.lessonUid || ""}|${focusInfo.nextLesson?.lessonUid || ""}`;

  const priorityUid = state.selectedLessonUid || focusInfo.lesson?.lessonUid || null;
  const fullItinerary = buildDayItinerary(fullDayLessons, priorityUid);
  if (state.filterStudentId) {
    for (const room of fullItinerary.roomSummaries.values()) {
      const matches = room.items.filter((it) => it.lesson.studentIds.includes(state.filterStudentId));
      if (!matches.length) continue;
      const picked = matches.find((it) => it.lesson.lessonUid === priorityUid) || matches[0];
      room.displaySeq = picked.seq;
      room.displayCount = 1;
      room.hasOmo = matches.some((it) => it.lesson.mode === "omo");
    }
  }

  dom.shellEl.dataset.mode = state.mode;
  dom.shellEl.setAttribute("data-mobile-map", String(state.mobileMapOpen));

  syncDesktopOnlyDom();
  updateRailState();
  renderCalendarChrome(nowMs);
  renderTopbarStudentSlot();
  renderModeSegment();
  renderToastBar();
  renderStayAlert();
  renderPanelStage(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  renderMapDynamicLayers(fullItinerary, focusInfo, nowMs);
  renderOnlineIsland(fullItinerary, focusInfo);
  renderMapOptionsPopover();
  if (desktopLayout.matches) {
    renderDesktopDeck(fullItinerary, visibleDayLessons, focusInfo);
  } else {
    renderMobileSheet(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  }
  updateDynamicLabelSizes();
}

function renderCalendarChrome(nowMs = Date.now()) {
  if (!dom.monthLabel) return;
  const todayYmd = getBjtParts(nowMs).ymd;
  const activeMonth = state.calendarMonth || (state.selectedDate || todayYmd).slice(0, 7);
  state.calendarMonth = activeMonth;

  dom.monthLabel.textContent = formatMonthTitle(activeMonth);
  dom.monthTrigger.setAttribute("aria-expanded", String(state.monthOpen));
  dom.todayPill.hidden = state.selectedDate === todayYmd;

  dom.monthPopover.hidden = !state.monthOpen;
  dom.weekStripWrap.hidden = state.monthOpen;

  const wdNames = ["日", "一", "二", "三", "四", "五", "六"];

  const makeDayBtn = (dateYmd, showWeekday, isOutside = false) => {
    const counts = getDayModeCounts(dateYmd, true);
    const isSelected = dateYmd === state.selectedDate;
    const isToday = dateYmd === todayYmd;
    const [, mm, dd] = dateYmd.split("-").map(Number);
    const wdIdx = new Date(`${dateYmd}T00:00:00Z`).getUTCDay();

    const loadDots = [];
    const totalDots = Math.min(4, counts.offline + counts.online);
    let remOffline = counts.offline;
    for (let i = 0; i < totalDots; i++) {
      const isOff = remOffline > 0;
      if (isOff) remOffline -= 1;
      loadDots.push(htmlEl("span", { class: isOff ? "day-load-dot" : "day-load-dot is-online" }));
    }

    const btn = bindPress(htmlEl("button", {
      type: "button",
      class: "day-cell",
      "data-date": dateYmd,
      "data-today": String(isToday),
      "data-empty": String(counts.total === 0),
      "data-outside-month": String(isOutside),
      "aria-pressed": String(isSelected),
      "aria-current": isToday ? "date" : null,
      "aria-label": `${mm}月${dd}日 周${wdNames[wdIdx]}，${counts.total}节课${isToday ? "，今天" : ""}`,
      onClick: () => selectDate(dateYmd),
    }, [
      showWeekday ? htmlEl("span", { class: "day-wd", text: wdNames[wdIdx] }) : null,
      htmlEl("span", { class: "day-num-wrap" }, [
        htmlEl("span", { class: "day-num", text: String(dd) }),
        htmlEl("span", { class: "day-today-dot", "aria-hidden": "true" }),
      ]),
      htmlEl("span", { class: "day-load", "aria-hidden": "true" }, loadDots),
    ]));
    return btn;
  };

  if (state.monthOpen) {
    dom.monthPopoverLabel.textContent = formatMonthTitle(activeMonth);
    const monthDates = getMonthGridDates(activeMonth);
    dom.monthGrid.replaceChildren(
      ...monthDates.map((d) => makeDayBtn(d, false, !d.startsWith(`${activeMonth}-`)))
    );
  } else {
    const weekDates = getWeekDates(state.selectedDate || todayYmd);
    dom.weekStrip.replaceChildren(...weekDates.map((d) => makeDayBtn(d, true, false)));
  }
}

function renderModeSegment() {
  if (!dom.modeSegment) return;
  dom.modeSegment.dataset.mode = state.mode;
  dom.modeSegment.querySelectorAll(".mode-tab").forEach((tab) => {
    const active = tab.dataset.mode === state.mode;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
}

function renderTopbarStudentSlot() {
  if (!dom.studentFilterSlot) return;
  if (state.filterStudentId) {
    const st = state.studentsById.get(state.filterStudentId);
    const label = st?.shortName || st?.name || "学生";
    const chip = htmlEl("div", { class: "topbar-student-chip is-active" }, [
      htmlEl("button", {
        type: "button",
        class: "topbar-student-name",
        "aria-label": `已筛选学生 ${label}，点击切换`,
        text: label,
        onClick: () => {
          state.mode = "schedule";
          state.subView = state.subView === "students" ? null : "students";
          updateUI();
        },
      }),
      htmlEl("button", {
        type: "button",
        class: "topbar-student-clear",
        "aria-label": "清除学生筛选",
        onClick: () => {
          state.filterStudentId = null;
          if (state.subView === "students") state.subView = null;
          updateUI();
        },
      }, [createIconSvg("close", 12)]),
    ]);
    dom.studentFilterSlot.replaceChildren(chip);
  } else {
    const btn = htmlEl("button", {
      type: "button",
      class: state.subView === "students" ? "topbar-student-btn is-open" : "topbar-student-btn",
      "aria-label": "按学生筛选",
      "aria-pressed": String(state.subView === "students"),
      onClick: () => {
        state.mode = "schedule";
        state.subView = state.subView === "students" ? null : "students";
        updateUI();
      },
    }, [
      createIconSvg("user", 13),
      htmlEl("span", { text: "学生" }),
    ]);
    dom.studentFilterSlot.replaceChildren(btn);
  }
}

function renderToastBar() {
  if (!dom.panelToastWrap) return;
  const children = [];
  if (state.toastMessage) {
    children.push(htmlEl("div", {
      class: state.toastIsError ? "status-toast is-error" : "status-toast",
      role: "status",
      "aria-live": "polite",
      text: state.toastMessage,
    }));
  }
  dom.panelToastWrap.replaceChildren(...children);
}

function renderStayAlert() {
  const alert = state.stayAlert?.date === state.selectedDate ? state.stayAlert : null;
  if (dom.renderedStayAlert === alert) return;
  dom.renderedStayAlert = alert;
  dom.routeAlertWrap.replaceChildren();
  if (!alert) return;
  dom.routeAlertWrap.appendChild(htmlEl("section", { class: "route-alert", "aria-label": "所选路线不可用" }, [
    htmlEl("div", { role: "alert" }, [
      htmlEl("strong", { text: "所选路线不可用" }),
      htmlEl("ul", {}, alert.reasons.map((text) => htmlEl("li", { text }))),
      htmlEl("p", { text: "已恢复原排课动线" }),
    ]),
    htmlEl("div", { class: "route-alert-actions" }, [
      htmlEl("button", { type: "button", text: "重新选路线", onClick: () => {
        state.mode = "schedule";
        state.subView = null;
        state.filterStudentId = null;
        state.stayExpanded = true;
        if (state.mobileMapOpen) closeMobileMap();
        updateUI();
        void checkStayRoute();
      } }),
      htmlEl("button", { type: "button", text: "确认", onClick: () => {
        state.stayAlert = null;
        state.stayNotice = null;
        updateUI();
      } }),
    ]),
  ]));
}

// ===== Panel Content Views =====

function renderPanelStage(fullItinerary, visibleDayLessons, focusInfo, nowMs) {
  if (!dom.panelStage) return;
  const prevScroll = dom.panelStage.scrollTop;

  let content;
  if (state.subView === "students") {
    content = buildStudentPickerView();
  } else if (state.subView === "room" && state.selectedRoomId) {
    content = buildRoomDetailView(state.selectedRoomId, fullItinerary, nowMs);
  } else if (state.subView === "lesson" && state.selectedLessonUid) {
    content = buildLessonDetailView(fullItinerary);
  } else if (state.mode === "find") {
    content = buildFindRoomView(nowMs);
  } else {
    content = buildScheduleView(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  }

  dom.panelStage.replaceChildren(content);
  if (!state.subView && !(state.mode === "find" && state.findExpanded)) {
    dom.panelStage.scrollTop = prevScroll;
  } else {
    dom.panelStage.scrollTop = 0;
  }
}

function buildScheduleView(itinerary, visibleDayLessons, focusInfo, nowMs) {
  const wrap = htmlEl("div", { class: "stage-view" });

  // 1. Matte Graphite Focal Hero Card (Desktop: 180° SVG Gauge / Mobile: Compact Dark Card + 34px Ring)
  wrap.appendChild(buildScheduleHeroCard(itinerary, focusInfo, nowMs));

  // 2. Day route and classroom alternatives
  const routeChainCard = buildRouteChainCard(itinerary, visibleDayLessons, focusInfo);
  if (routeChainCard) wrap.appendChild(routeChainCard);

  // 3. Real-Data Teaching Rhythm Histogram (08:00–22:00 auto-expanding; desktop always visible, mobile toggleable)
  if (desktopLayout.matches || state.mobileRhythmOpen) {
    const rhythmCard = buildRhythmHistogramCard(itinerary, visibleDayLessons, nowMs);
    if (rhythmCard) wrap.appendChild(rhythmCard);
  }

  // 4. Today's Lesson Stream
  if (visibleDayLessons.length > 0) {
    wrap.appendChild(htmlEl("div", { class: "section-label" }, [
      htmlEl("span", { text: `${formatDateShort(state.selectedDate)} · 共 ${visibleDayLessons.length} 节` }),
      state.filterStudentId
        ? htmlEl("span", { class: "section-label-hint", text: "保留原课序" })
        : null,
    ]));
    wrap.appendChild(htmlEl("div", { class: "lesson-card-group" }, [
      buildLessonList(itinerary, visibleDayLessons, focusInfo),
    ]));
  }

  return wrap;
}

function buildScheduleHeroCard(itinerary, focusInfo, nowMs) {
  if (focusInfo.kind === "empty" || focusInfo.kind === "ended") {
    const nextDay = findNextTeachingDay(state.selectedDate);
    const title = focusInfo.kind === "ended" ? "今日课程已结束" : "当日无课";
    const subText = nextDay
      ? `下一教学日：${formatDateShort(nextDay.date)} · ${nextDay.lessons.length} 节（首节 ${nextDay.lessons[0].startTime}）`
      : "当前课表窗口内暂无后续排课";

    return htmlEl("section", { class: "desktop-hero-card is-empty", "data-glow": "pine", "aria-label": title }, [
      htmlEl("div", { class: "hero-top-row" }, [
        htmlEl("span", { class: "hero-status", text: formatDateShort(state.selectedDate) }),
      ]),
      htmlEl("h2", { class: "hero-empty-title", text: title }),
      htmlEl("p", { class: "hero-empty-sub", text: subText }),
      nextDay
        ? htmlEl("button", {
          type: "button",
          class: "hero-jump-btn",
          text: `查看 ${formatDateShort(nextDay.date)}`,
          onClick: () => selectDate(nextDay.date),
        })
        : null,
    ]);
  }

  const lesson = focusInfo.lesson;
  const item = itinerary.byUid.get(lesson.lessonUid);
  const isLive = focusInfo.kind === "current";
  const nextLesson = focusInfo.nextLesson;
  const progress = getLessonProgressRatio(focusInfo, nowMs);
  const place = lesson.roomId || "线上";
  const modeLabel = lesson.mode === "omo" ? "OMO" : lesson.mode === "online" ? "线上" : "线下";

  // Matte graphite Aman off-center glow: subtle deep pine normally, warm terra when approaching switch / tight transfer
  let glow = "pine";
  let nextSub = "";
  if (isLive && nextLesson) {
    const sameRoom = Boolean(nextLesson.roomId && lesson.roomId && nextLesson.roomId === lesson.roomId);
    const gap = Math.round((nextLesson.startMs - lesson.endMs) / 60_000);
    if (!sameRoom && nextLesson.roomId && lesson.roomId && gap <= 20) {
      glow = "terra";
      nextSub = `下节 ${nextLesson.startTime} 换至 ${nextLesson.roomId}（${gap}分）`;
    } else {
      nextSub = `下节 ${nextLesson.startTime} ${nextLesson.roomId || "线上"}${sameRoom ? " · 同房" : ""}`;
    }
  } else if (item?.tightTransferFrom) {
    glow = "terra";
    nextSub = `紧转场 ${item.tightTransferFrom.fromRoomId} → ${item.tightTransferFrom.toRoomId}（${item.tightTransferFrom.gapMinutes}分）`;
  } else if (nextLesson) {
    const sameRoom = Boolean(nextLesson.roomId && lesson.roomId && nextLesson.roomId === lesson.roomId);
    nextSub = `下节 ${nextLesson.startTime} ${nextLesson.roomId || "线上"}${sameRoom ? " · 同房" : ""}`;
  } else {
    nextSub = `${lesson.startTime}–${lesson.endTime} · ${modeLabel}`;
  }

  const statusText = isLive ? "进行中" : focusInfo.kind === "upcoming" ? "下一节" : "首节课";
  const openFocus = () => openLessonDetail(lesson.lessonUid, { openMapOnMobile: !desktopLayout.matches });
  const locateFocus = (ev) => {
    ev.stopPropagation();
    state.selectedLessonUid = lesson.lessonUid;
    state.previewRouteUid = lesson.lessonUid;
    const stay = getStayPlans();
    const plan = getSelectedStayPlan(stay);
    const roomId = plan?.seq[stay.physLessons.findIndex((p) => p.lesson.lessonUid === lesson.lessonUid)] || lesson.roomId;
    state.selectedRoomId = roomId || null;
    if (!desktopLayout.matches) {
      state.mobileMapOpen = true;
      state.mobileSheetState = "peek";
    }
    updateUI();
    if (roomId) focusRoomGentlyOnMap(roomId);
    if (!desktopLayout.matches) {
      requestAnimationFrame(() => {
        updateSvgBaseScale();
        syncMobileSheetPosition(false);
      });
    }
  };

  // Mobile: Compact Matte Graphite Hero Card (with 34×34 circular progress ring when live)
  if (!desktopLayout.matches) {
    const countdownText = formatCountdown(focusInfo, nowMs);
    const topRight = countdownText || `${lesson.startTime}–${lesson.endTime}`;
    const card = bindPress(htmlEl("div", {
      role: "button",
      tabIndex: 0,
      class: "mobile-hero-card",
      "data-glow": glow,
      "aria-label": `${statusText}，${lesson.startTime}–${lesson.endTime}，${lessonTitle(lesson)}，${place}`,
      onClick: openFocus,
      onKeydown: (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openFocus(); }
      },
    }, [
      htmlEl("div", { class: "mobile-hero-body" }, [
        htmlEl("div", { class: "mobile-hero-stack" }, [
          htmlEl("div", { class: "hero-top-row" }, [
            htmlEl("span", { class: isLive ? "hero-status is-live" : "hero-status" }, [
              isLive ? htmlEl("span", { class: "hero-status-dot", "aria-hidden": "true" }) : null,
              `${statusText} · ${modeLabel}`,
            ]),
            htmlEl("span", {
              class: "hero-range tabular",
              "data-live-countdown": countdownText ? "true" : null,
              text: topRight,
            }),
          ]),
          htmlEl("div", { class: "mobile-hero-main" }, [
            htmlEl("span", { class: "mobile-hero-time tabular", text: lesson.startTime }),
            htmlEl("span", { class: "mobile-hero-title", text: lessonTitle(lesson) }),
            htmlEl("span", { class: "mobile-hero-room tabular", text: place }),
          ]),
          htmlEl("div", { class: "mobile-hero-foot" }, [
            htmlEl("span", { class: glow === "terra" ? "hero-lesson-next is-terra tabular" : "hero-lesson-next tabular", text: nextSub }),
            htmlEl("span", { class: "hero-locate-cue" }, [
              createIconSvg("pin", 11),
              htmlEl("span", { text: lesson.roomId ? "定位" : "详情" }),
            ]),
          ]),
        ]),
        isLive && progress
          ? htmlEl("div", { class: "mobile-gauge-box", "aria-hidden": "true" }, [
            createCompactGaugeSvg(progress.ratio),
            htmlEl("span", { class: "mobile-gauge-pct tabular", "data-live-compact-pct": "true", text: `${progress.pct}%` }),
          ])
          : null,
      ]),
    ]));
    return card;
  }

  // Desktop: Matte Graphite Hero Card with 180° SVG Semi-Circle Gauge
  const showGauge = Boolean(progress && (focusInfo.kind === "current" || focusInfo.kind === "upcoming"));
  const valueText = progress
    ? (progress.minutes >= 120 ? `${(progress.minutes / 60).toFixed(1)}h` : String(progress.minutes))
    : "";
  const unitText = progress && progress.minutes >= 120 ? "" : "分";

  return bindPress(htmlEl("div", {
    role: "button",
    tabIndex: 0,
    class: showGauge ? "desktop-hero-card" : "desktop-hero-card is-compact",
    "data-glow": glow,
    "aria-label": `${statusText}，${lesson.startTime}–${lesson.endTime}，${lessonTitle(lesson)}，${place}`,
    onClick: openFocus,
    onKeydown: (ev) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openFocus(); }
    },
  }, [
    htmlEl("div", { class: "hero-top-row" }, [
      htmlEl("span", { class: isLive ? "hero-status is-live" : "hero-status" }, [
        isLive ? htmlEl("span", { class: "hero-status-dot", "aria-hidden": "true" }) : null,
        `${statusText} · ${modeLabel}`,
      ]),
      htmlEl("span", { class: "hero-range tabular", text: `${lesson.startTime}–${lesson.endTime}` }),
    ]),
    showGauge
      ? htmlEl("div", { class: "hero-gauge-wrap" }, [
        createGaugeArcSvg(progress.ratio),
        htmlEl("div", { class: "hero-gauge-center" }, [
          htmlEl("div", { class: "hero-gauge-val tabular" }, [
            htmlEl("strong", { "data-live-hero-val": "true", text: valueText }),
            htmlEl("span", { "data-live-hero-unit": "true", hidden: !unitText, text: unitText }),
          ]),
          htmlEl("span", {
            class: "hero-gauge-sub tabular",
            "data-live-hero-sub": "true",
            text: isLive ? `${progress.label} · ${progress.pct}%` : progress.label,
          }),
        ]),
      ])
      : null,
    htmlEl("div", { class: "hero-bottom-row" }, [
      htmlEl("div", { class: "hero-lesson-meta" }, [
        htmlEl("span", { class: "hero-lesson-title", text: lessonTitle(lesson) }),
        htmlEl("span", { class: glow === "terra" ? "hero-lesson-next is-terra tabular" : "hero-lesson-next tabular", text: nextSub }),
      ]),
      htmlEl("div", { class: "hero-right-cluster" }, [
        htmlEl("span", { class: "hero-room-code tabular", text: place }),
        lesson.roomId
          ? htmlEl("button", {
            type: "button",
            class: "hero-locate-btn",
            "aria-label": `定位 ${lesson.roomId} 到平面图`,
            title: "定位到平面图",
            onClick: locateFocus,
          }, [createIconSvg("pin", 12), htmlEl("span", { text: "定位" })])
          : null,
      ]),
    ]),
  ]));
}

function buildRouteChainCard(itinerary, visibleDayLessons, focusInfo) {
  if (!visibleDayLessons.length) return null;
  const stayPlan = getStayPlans();
  const selected = getSelectedStayPlan(stayPlan);
  const visibleSet = new Set(visibleDayLessons.map((l) => l.lessonUid));
  const route = getRouteItinerary(itinerary, stayPlan, selected, state.selectedLessonUid);
  const items = route.lessons.filter((it) => visibleSet.has(it.lesson.lessonUid));
  if (!items.length) return null;

  let tightCount = 0;
  let sameRoomCount = 0;
  for (const it of items) {
    if (it.tightTransferFrom) tightCount += 1;
    if (it.chainedWithPrev) sameRoomCount += 1;
  }

  const summaryText = tightCount > 0
    ? `紧转场 ${tightCount}`
    : sameRoomCount > 0
      ? `同房连堂 ${sameRoomCount}`
      : `共 ${items.length} 节`;
  const summaryClass = tightCount > 0 ? "route-chain-badge is-tight" : "route-chain-badge";

  const options = stayPlan.baseline?.switches > 0
    ? stayPlan.plans.filter((plan) => plan.seq.join("|") !== stayPlan.baseline.seq.join("|")).slice(0, 3)
    : [];
  if (selected && !options.includes(selected)) options.push(selected);
  const canSwitch = !state.filterStudentId && (stayPlan.baseline?.switches > 0 || selected || state.stayExpanded);

  const headRight = [];
  headRight.push(htmlEl("span", { class: summaryClass, text: summaryText }));

  if (canSwitch) {
    headRight.push(htmlEl("button", {
      type: "button",
      class: state.stayExpanded || selected ? "route-action-chip is-active" : "route-action-chip",
      "aria-expanded": String(state.stayExpanded),
      "data-action": "stay-compare-toggle",
      onClick: () => {
        state.stayExpanded = !state.stayExpanded;
        updateUI();
        if (state.stayExpanded) void checkStayRoute();
      },
    }, ["切换"]));
  }

  if (!desktopLayout.matches) {
    headRight.push(htmlEl("button", {
      type: "button",
      class: state.mobileRhythmOpen ? "route-action-chip is-active" : "route-action-chip",
      "aria-expanded": String(state.mobileRhythmOpen),
      onClick: () => {
        state.mobileRhythmOpen = !state.mobileRhythmOpen;
        updateUI();
      },
    }, [htmlEl("span", { text: state.mobileRhythmOpen ? "收起节奏" : "节奏" })]));
  }

  const nodes = [];
  items.forEach((it, idx) => {
    if (idx > 0) {
      nodes.push(htmlEl("span", { class: "route-chain-sep", "aria-hidden": "true", text: "›" }));
    }
    const isLive = focusInfo.kind === "current" && focusInfo.lesson?.lessonUid === it.lesson.lessonUid;
    const isSelected = state.selectedLessonUid === it.lesson.lessonUid;
    const isTight = Boolean(it.tightTransferFrom);
    const isOnline = it.lesson.mode === "online";
    const cls = ["route-chain-pill", "tabular"];
    if (isLive) cls.push("is-live");
    else if (isTight) cls.push("is-tight");
    else if (isOnline) cls.push("is-online");
    if (isSelected) cls.push("is-selected");
    const label = it.lesson.roomId || "线上";

    nodes.push(bindPress(htmlEl("button", {
      type: "button",
      class: cls.join(" "),
      "aria-label": `第 ${it.seq} 节 ${it.lesson.startTime} ${label}`,
      "aria-pressed": String(isSelected),
      onClick: () => {
        if (desktopLayout.matches && state.selectedLessonUid === it.lesson.lessonUid) {
          openLessonDetail(it.lesson.lessonUid);
          return;
        }
        state.selectedLessonUid = it.lesson.lessonUid;
        state.previewRouteUid = it.lesson.lessonUid;
        state.selectedRoomId = it.lesson.roomId || null;
        if (!desktopLayout.matches) {
          state.mobileMapOpen = true;
          state.mobileSheetState = "peek";
        }
        updateUI();
        if (it.lesson.roomId) focusRoomGentlyOnMap(it.lesson.roomId);
        if (!desktopLayout.matches) {
          requestAnimationFrame(() => {
            updateSvgBaseScale();
            syncMobileSheetPosition(false);
          });
        }
      },
    }, [label])));
  });

  const cardChildren = [
    htmlEl("div", { class: "route-chain-head" }, [
      htmlEl("span", { class: "route-chain-title", text: "当日动线" }),
      htmlEl("div", { class: "route-chain-actions" }, headRight),
    ]),
    htmlEl("div", { class: "route-chain-row" }, nodes),
  ];

  if (state.stayNotice?.date === state.selectedDate) {
    cardChildren.push(htmlEl("ul", { class: "stay-notice", role: "status" },
      state.stayNotice.messages.map((text) => htmlEl("li", { text }))));
  }

  if (canSwitch && state.stayExpanded) {
    const body = htmlEl("div", { class: "stay-body" });
    if (!options.length) body.appendChild(htmlEl("div", { class: "stay-summary-line", text: "暂无其他可用方案" }));
    for (const opt of options) {
      const isRec = opt === stayPlan.recommended;
      const active = selected === opt;
      const metrics = [`换${opt.switches}次`];
      if (opt.savingsPct > 0) metrics.push(`路程省${opt.savingsPct}%`);
      if (opt.unverifiedOmoRooms.length) metrics.push(`核OMO:${opt.unverifiedOmoRooms.join("/")}`);

      body.appendChild(htmlEl("button", {
        type: "button",
        class: active ? "stay-plan-option is-active" : "stay-plan-option",
        "aria-pressed": String(active),
        onClick: () => {
          clearStaySelection();
          state.stayNotice = null;
          state.selectedStayPlan = { date: state.selectedDate, key: stayPlanKey(stayPlan, opt), rooms: opt.seq };
          updateUI();
          void checkStayRoute();
        },
      }, [
        htmlEl("div", { class: "stay-plan-top" }, [
          htmlEl("span", { class: "stay-plan-tag", text: `${isRec ? "推荐 · " : ""}${opt.tag}` }),
          htmlEl("span", { class: "stay-plan-metrics", text: metrics.join(" · ") }),
        ]),
        htmlEl("div", { class: "stay-plan-chain", text: opt.chain }),
      ]));
    }

    const actions = [];
    if (selected) actions.push(htmlEl("button", {
      type: "button", class: "stay-reset-btn", text: "还原原路线", onClick: restoreStayRoute,
    }));
    if (canNotifyStayConflict() && Notification.permission === "default") {
      actions.push(htmlEl("button", {
        type: "button", class: "stay-reset-btn", text: "开启系统通知", onClick: requestStayNotifications,
      }));
    }
    if (actions.length) body.appendChild(htmlEl("div", { class: "stay-plan-foot" }, actions));

    cardChildren.push(body);
  }

  return htmlEl("section", { class: "route-chain-card", "aria-label": "当日动线" }, cardChildren);
}

function restoreStayRoute() {
  clearStaySelection();
  updateUI();
  void checkStayRoute();
}

function buildRhythmHistogramCard(itinerary, visibleDayLessons, nowMs) {
  if (!itinerary.lessons.length) return null;
  const occAvailable = hasOccupancyData(state.selectedDate);
  const occByHour = new Array(24).fill(0);
  if (occAvailable && state.schedule?.classroomOccupancy?.slots) {
    const daySlots = state.schedule.classroomOccupancy.slots[state.selectedDate];
    if (daySlots && typeof daySlots === "object") {
      const iterateSlot = (startStr, endStr) => {
        const start = parseHhmmToMin(startStr);
        const end = endStr === "24:00" ? 1440 : parseHhmmToMin(endStr);
        if (start === null || end === null || end <= start) return;
        for (let h = Math.floor(start / 60); h < Math.min(24, Math.ceil(end / 60)); h++) {
          occByHour[h] += 1;
        }
      };
      if (Array.isArray(daySlots)) {
        for (const slot of daySlots) iterateSlot(slot.startTime, slot.endTime);
      } else {
        for (const roomTuples of Object.values(daySlots)) {
          if (!Array.isArray(roomTuples)) continue;
          for (const tuple of roomTuples) {
            if (Array.isArray(tuple) && tuple.length >= 2) iterateSlot(tuple[0], tuple[1]);
          }
        }
      }
    }
  }

  const visibleSet = new Set(visibleDayLessons.map((l) => l.lessonUid));
  const targetItems = state.filterStudentId
    ? itinerary.lessons.filter((it) => visibleSet.has(it.lesson.lessonUid))
    : itinerary.lessons;

  const ownByHour = new Array(24).fill(null);
  const ownMinutes = new Array(24).fill(0);
  let startHour = 8;
  let endHour = 22; // exclusive upper bound => hours 8..21 (08:00–22:00)

  for (const it of targetItems) {
    const start = parseHhmmToMin(it.lesson.startTime);
    const end = parseHhmmToMin(it.lesson.endTime);
    if (start === null || end === null || end <= start) continue;
    const sh = Math.max(0, Math.floor(start / 60));
    const eh = Math.min(24, Math.ceil(end / 60));
    if (sh < startHour) startHour = sh;
    if (eh > endHour) endHour = eh;
    for (let h = sh; h < eh; h++) {
      const overlap = Math.max(0, Math.min(end, (h + 1) * 60) - Math.max(start, h * 60));
      ownMinutes[h] = Math.min(60, ownMinutes[h] + overlap);
      if (it.tightTransferFrom) ownByHour[h] = "tight";
      else if (!ownByHour[h] || it.lesson.mode === "offline") ownByHour[h] = it.lesson.mode;
    }
  }

  const maxOcc = Math.max(1, ...occByHour.slice(startHour, endHour));
  const bjt = getBjtParts(nowMs);
  const isToday = state.selectedDate === bjt.ymd;
  const nowHour = Number(bjt.hhmm.slice(0, 2));

  const bars = [];
  for (let h = startHour; h < endHour; h++) {
    const ownKind = ownByHour[h];
    let pct = 15;
    let cls = "rhythm-bar";
    if (ownKind) {
      pct = Math.max(46, Math.round(42 + (ownMinutes[h] / 60) * 56));
      cls += ` is-${ownKind}`;
    } else if (occByHour[h] > 0) {
      pct = Math.max(24, Math.round(20 + (occByHour[h] / maxOcc) * 44));
      cls += " is-occ";
    }
    if (isToday && h === nowHour) cls += " is-now";
    bars.push(htmlEl("span", {
      class: cls,
      style: `height:${pct}%`,
      title: `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`,
    }));
  }

  const span = Math.max(1, endHour - startHour);
  const tickHours = [
    startHour,
    Math.round(startHour + span * 0.25),
    Math.round(startHour + span * 0.5),
    Math.round(startHour + span * 0.75),
    endHour,
  ];
  const pad2 = (n) => String(n).padStart(2, "0");

  return htmlEl("section", { class: "rhythm-card", "aria-label": `教学节奏 ${pad2(startHour)} 至 ${pad2(endHour)} 时` }, [
    htmlEl("div", { class: "rhythm-head" }, [
      htmlEl("span", { class: "rhythm-title", text: `教学节奏 (${pad2(startHour)}–${pad2(endHour)})` }),
      htmlEl("span", { class: "rhythm-now tabular" }, isToday
        ? [
          htmlEl("span", { class: "rhythm-now-dot", "aria-hidden": "true" }),
          htmlEl("span", { "data-live-rhythm-now": "true", text: `${bjt.hhmm} 当前` }),
        ]
        : [occAvailable ? "含占用分布" : "本人课表"]
      ),
    ]),
    htmlEl("div", {
      class: "rhythm-bars",
      style: `grid-template-columns:repeat(${span}, minmax(0, 1fr))`,
      "aria-hidden": "true",
    }, bars),
    htmlEl("div", { class: "rhythm-axis tabular", "aria-hidden": "true" },
      tickHours.map((h) => htmlEl("span", { text: pad2(h) }))
    ),
  ]);
}

function renderDesktopDeck(itinerary, visibleDayLessons, focusInfo) {
  if (!dom.desktopDeckWrap || !dom.desktopDeck) return;
  const shouldShow = desktopLayout.matches && state.mode === "schedule" && !state.monthOpen && visibleDayLessons.length > 0;
  const wasHidden = dom.desktopDeckWrap.hidden;
  dom.desktopDeckWrap.hidden = !shouldShow;
  if (!shouldShow) {
    dom.desktopDeck.replaceChildren();
    if (!wasHidden) {
      requestAnimationFrame(() => {
        updateSvgBaseScale();
        positionOnlineIsland();
      });
    }
    return;
  }

  const cards = [];
  for (const lesson of visibleDayLessons) {
    const item = itinerary.byUid.get(lesson.lessonUid);
    if (!item) continue;
    const isLive = focusInfo.kind === "current" && focusInfo.lesson?.lessonUid === lesson.lessonUid;
    const isSelected = state.selectedLessonUid === lesson.lessonUid;
    const isTight = Boolean(item.tightTransferFrom);
    const place = lesson.roomId || "线上";
    const modeLabel = isLive
      ? "进行中"
      : isTight
        ? `紧转场 ${item.tightTransferFrom.gapMinutes}分`
        : { offline: "线下", omo: "OMO", online: "线上" }[lesson.mode] || "";

    const cardCls = ["deck-card"];
    if (isLive) cardCls.push("is-live");
    else if (isTight) cardCls.push("is-tight");
    if (isSelected) cardCls.push("is-selected");

    const alertLevel = getLessonAlertLevel(lesson);
    const footRight = item.chainedWithPrev
      ? "同房免移"
      : alertLevel === "final"
        ? "末次"
        : alertLevel === "low"
          ? "临期"
          : lesson.mode === "online"
            ? "工位"
            : "";

    cards.push(bindPress(htmlEl("button", {
      type: "button",
      class: cardCls.join(" "),
      "data-lesson-uid": lesson.lessonUid,
      "aria-label": `第 ${item.seq} 节 ${lesson.startTime}–${lesson.endTime} ${lessonTitle(lesson)} ${place}`,
      onClick: () => openLessonDetail(lesson.lessonUid),
    }, [
      htmlEl("div", { class: "deck-card-top" }, [
        htmlEl("span", {
          class: isLive ? "deck-badge is-live" : isTight ? "deck-badge is-tight" : "deck-badge",
          text: `${item.seq} ${modeLabel}`,
        }),
        htmlEl("span", { class: "deck-room tabular", text: place }),
      ]),
      htmlEl("div", { class: "deck-title", text: lessonTitle(lesson) }),
      htmlEl("div", { class: "deck-foot tabular" }, [
        htmlEl("span", { text: `${lesson.startTime}–${lesson.endTime}` }),
        footRight ? htmlEl("span", { class: footRight === "末次" ? "deck-meta is-alert" : "deck-meta", text: footRight }) : null,
      ]),
    ])));
  }

  dom.desktopDeck.replaceChildren(...cards);
  requestAnimationFrame(() => {
    updateDeckOverflowMask();
    if (wasHidden) {
      updateSvgBaseScale();
      positionOnlineIsland();
    }
  });
}

function buildLessonList(itinerary, visibleDayLessons, focusInfo) {
  const list = htmlEl("ul", { class: "lesson-list" });
  const visibleUidSet = new Set(visibleDayLessons.map((l) => l.lessonUid));
  const breaks = new Map();
  let busyEnd = null;
  for (const { lesson } of itinerary.lessons) {
    if (busyEnd !== null && lesson.startMs > busyEnd) {
      breaks.set(lesson.lessonUid, Math.round((lesson.startMs - busyEnd) / 60_000));
    }
    busyEnd = Math.max(busyEnd ?? lesson.endMs, lesson.endMs);
  }

  for (const lesson of visibleDayLessons) {
    const item = itinerary.byUid.get(lesson.lessonUid);
    if (!item) continue;
    const room = getRoomById(lesson.roomId);
    const place = room ? [room.id, room.name].filter(Boolean).join(" · ") : "线上课";
    const alertLevel = getLessonAlertLevel(lesson);
    const isCurrent = focusInfo.kind === "current" && focusInfo.lesson?.lessonUid === lesson.lessonUid;
    const isSelected = state.selectedLessonUid === lesson.lessonUid;

    const prevVisible = item.chainedWithPrev &&
      itinerary.lessons[item.seq - 2] &&
      visibleUidSet.has(itinerary.lessons[item.seq - 2].lesson.lessonUid);

    const gap = breaks.get(lesson.lessonUid);
    if (gap && visibleUidSet.has(itinerary.lessons[item.seq - 2]?.lesson.lessonUid)) {
      const h = Math.floor(gap / 60);
      const m = gap % 60;
      list.appendChild(htmlEl("li", {
        class: "lesson-break",
        text: h ? `间隔 ${h}h${m ? ` ${m}m` : ""}` : `课间 ${m} 分`,
      }));
    }

    const modeLabel = lesson.mode === "omo" ? "OMO" : lesson.mode === "online" ? "线上" : "线下";
    const row = htmlEl("button", {
      type: "button",
      class: "lesson-row",
      "data-lesson-uid": lesson.lessonUid,
      "aria-current": isCurrent ? "true" : null,
      "aria-selected": isSelected ? "true" : null,
      onClick: () => openLessonDetail(lesson.lessonUid, { openMapOnMobile: !desktopLayout.matches }),
    }, [
      htmlEl("div", { class: "lesson-times" }, [
        htmlEl("span", { class: "lesson-start", text: lesson.startTime }),
        htmlEl("span", { class: "lesson-end", text: lesson.endTime }),
      ]),
      htmlEl("div", { class: "lesson-main" }, [
        htmlEl("div", { class: "lesson-top-line" }, [
          htmlEl("span", { class: "lesson-seq", text: String(item.seq) }),
          htmlEl("span", { class: "lesson-title", text: lessonTitle(lesson) }),
          alertLevel ? createRingSvg(alertLevel) : null,
        ]),
        htmlEl("div", { class: "lesson-sub-line" }, [
          htmlEl("span", { class: "lesson-room-label", text: place }),
        ]),
      ]),
      htmlEl("div", { class: "lesson-right" }, [
        htmlEl("span", { class: `mode-tag is-${lesson.mode}`, text: modeLabel }),
      ]),
    ]);

    list.appendChild(htmlEl("li", {
      class: prevVisible ? "lesson-item is-chained-prev" : "lesson-item",
    }, [row]));
  }
  return list;
}

// ===== Dedicated Find Room View (观默 Morphing Capsule + Aman Recommended Pick) =====

function buildFindRoomView(nowMs) {
  const wrap = htmlEl("div", { class: "stage-view" });
  if (!hasOccupancyData()) {
    wrap.appendChild(htmlEl("div", { class: "hero-card", "data-glow": "pine" }, [
      htmlEl("h2", { class: "hero-empty-title", text: "暂无当日教室占用数据" }),
      htmlEl("p", { class: "hero-empty-sub", text: `${formatDateShort(state.selectedDate)} 超出实时闲忙同步范围，请切换至同步窗口内日期。` }),
    ]));
    return wrap;
  }

  const queryMin = getEffectiveFindMin(nowMs);
  const { counts, matched } = computeFindRoomData(queryMin);

  // 1. Single Morphing Filter Capsule (观默)
  const morphFilter = htmlEl("div", { class: "morph-filter", "data-expanded": String(state.findExpanded) });
  morphFilter.appendChild(htmlEl("button", {
    type: "button",
    class: "morph-capsule",
    "aria-expanded": String(state.findExpanded),
    onClick: () => {
      state.findExpanded = !state.findExpanded;
      updateUI();
    },
  }, [
    htmlEl("div", { class: "morph-capsule-left" }, [
      htmlEl("span", { class: "morph-dot", "aria-hidden": "true" }),
      htmlEl("span", { class: "morph-summary", "data-live-capsule": "true", text: getFindCapsuleText(nowMs) }),
    ]),
    htmlEl("span", { class: "morph-action-hint", text: state.findExpanded ? "完成" : "筛选" }),
  ]));

  if (state.findExpanded) {
    const timeInput = htmlEl("input", {
      type: "time",
      class: "morph-time-input",
      "aria-label": "查询时刻",
      value: formatMinToHhmm(queryMin),
      onChange: (ev) => {
        if (!ev.target.value) return;
        state.findTimeMin = parseHhmmToMin(ev.target.value);
        updateUI();
      },
    });
    const stepTime = (delta) => {
      state.findTimeMin = Math.max(0, Math.min(1439, getEffectiveFindMin() + delta));
      updateUI();
    };

    const panel = htmlEl("div", { class: "morph-panel" }, [
      htmlEl("div", { class: "morph-row" }, [
        htmlEl("span", { class: "morph-row-label", text: "查询时段" }),
        htmlEl("div", { class: "morph-time-controls" }, [
          htmlEl("button", { type: "button", class: "morph-step-btn", text: "−30分", onClick: () => stepTime(-30) }),
          timeInput,
          htmlEl("button", { type: "button", class: "morph-step-btn", text: "+30分", onClick: () => stepTime(30) }),
          htmlEl("button", {
            type: "button",
            class: "morph-step-btn is-now",
            text: "现在",
            onClick: () => { state.findTimeMin = null; updateUI(); },
          }),
        ]),
      ]),
      htmlEl("div", { class: "morph-row" }, [
        htmlEl("span", { class: "morph-row-label", text: "连续空闲时长" }),
        htmlEl("div", { class: "morph-chips" }, [
          [0, "任意时长"], [30, "≥30分"], [60, "≥1h"], [90, "≥1.5h"], [120, "≥2h"], [180, "≥3h"],
        ].map(([mins, label]) => htmlEl("button", {
          type: "button",
          class: "morph-chip",
          "aria-pressed": String(state.findDuration === mins),
          text: label,
          onClick: () => {
            state.findDuration = mins;
            if (mins > 0 && state.findStatus !== "free") state.findStatus = "free";
            updateUI();
          },
        }))),
      ]),
      htmlEl("div", { class: "morph-row" }, [
        htmlEl("span", { class: "morph-row-label", text: "教室规格与状态" }),
        htmlEl("div", { class: "morph-chips" }, [
          ...[["all", "全部规格"], ["large", "大教室"], ["small", "小教室"]].map(([val, label]) => htmlEl("button", {
            type: "button",
            class: "morph-chip",
            "aria-pressed": String(state.findSize === val),
            text: label,
            onClick: () => { state.findSize = val; updateUI(); },
          })),
          ...[["free", "仅看空房"], ["busy", "仅看占用"], ["all", "全部状态"]].map(([val, label]) => htmlEl("button", {
            type: "button",
            class: "morph-chip",
            "aria-pressed": String(state.findStatus === val),
            text: label,
            onClick: () => {
              state.findStatus = val;
              if (val === "busy") state.findDuration = 0;
              updateUI();
            },
          })),
        ]),
      ]),
    ]);
    morphFilter.appendChild(panel);
  }
  wrap.appendChild(morphFilter);

  // 2. Ultra-quiet summary line
  wrap.appendChild(htmlEl("div", { class: "find-meta-line" }, [
    htmlEl("span", { text: `${counts.free} 间空闲（大 ${counts.freeLarge} · 小 ${counts.freeSmall}）` }),
    htmlEl("span", { text: `${counts.busy} 间占用` }),
  ]));

  // 3. Top Recommended Free Room Hero Card (Aman morning pine glow!)
  const topPick = matched.length > 0 && matched[0].av.status === "free" ? matched[0] : null;
  const listItems = topPick ? matched.slice(1) : matched;

  if (topPick) {
    const { room, av } = topPick;
    wrap.appendChild(bindPress(htmlEl("button", {
      type: "button",
      class: "hero-card is-clickable",
      "data-glow": "pine",
      "data-room-id": room.id,
      onClick: () => openRoomDetail(room.id, { openMapOnMobile: !desktopLayout.matches }),
    }, [
      htmlEl("div", { class: "hero-top" }, [
        htmlEl("span", { class: "hero-status", text: "首选推荐空房" }),
        htmlEl("span", {
          class: room.roomSize === "large" ? "size-tag is-large" : "size-tag",
          text: room.roomSize === "large" ? "大教室" : "小教室",
        }),
      ]),
      htmlEl("div", { class: "hero-main" }, [
        htmlEl("span", { class: "hero-place", text: room.id }),
        htmlEl("span", { class: "hero-time", text: av.freeUntilStr ? `空闲至 ${av.freeUntilStr}` : "全天空闲" }),
      ]),
      htmlEl("div", { class: "hero-sub" }, [
        htmlEl("span", { class: "hero-lesson-info", text: [room.name, av.freeUntilStr ? `还可空 ${formatDurationLabel(av.freeMinutes)}` : "当日无后续排课"].filter(Boolean).join(" · ") }),
        htmlEl("span", { class: "hero-map-cue" }, [createIconSvg("pin", 13), htmlEl("span", { text: "地图定位" })]),
      ]),
    ])));
  }

  // 4. Clean Room Result List (sorted by continuous free duration desc)
  const listCard = htmlEl("div", { class: "find-list-card" });
  if (matched.length === 0) {
    listCard.appendChild(htmlEl("div", { class: "find-empty", text: "当前筛选条件下暂无匹配教室" }));
  } else {
    for (const { room, av } of listItems) {
      const isSelected = state.selectedRoomId === room.id;
      const statusText = formatRoomHeadlineStatus(av, queryMin);
      const statusCls = av.status === "busy" ? "find-room-status is-busy"
        : av.status === "disabled" ? "find-room-status is-disabled" : "find-room-status";
      listCard.appendChild(htmlEl("button", {
        type: "button",
        class: isSelected ? "find-row is-selected" : "find-row",
        "data-room-id": room.id,
        onClick: () => openRoomDetail(room.id, { openMapOnMobile: !desktopLayout.matches }),
      }, [
        htmlEl("div", { class: "find-row-left" }, [
          htmlEl("div", { class: "find-row-headline" }, [
            htmlEl("span", { class: "find-room-id", text: room.id }),
            htmlEl("span", { class: statusCls, text: `· ${statusText}` }),
          ]),
          room.name || av.labNote
            ? htmlEl("span", { class: "find-row-sub", text: [room.name, av.labNote].filter(Boolean).join(" · ") })
            : null,
        ]),
        htmlEl("div", { class: "find-row-right" }, [
          htmlEl("span", {
            class: room.roomSize === "large" ? "size-tag is-large" : "size-tag",
            text: room.roomSize === "large" ? "大教室" : "小教室",
          }),
        ]),
      ]));
    }
  }
  wrap.appendChild(listCard);
  return wrap;
}

// ===== Lesson 3-Second Quick Card =====

function buildLessonDetailView(itinerary, { compact = false } = {}) {
  const item = state.selectedLessonUid ? itinerary.byUid.get(state.selectedLessonUid) : null;
  if (!item) {
    return htmlEl("div", { class: "detail-pane" }, [
      htmlEl("div", { class: "find-empty", text: "未选中课程" }),
    ]);
  }
  const { lesson } = item;
  const roomObj = lesson.roomId ? getRoomById(lesson.roomId) : null;
  const placeText = lesson.roomId
    ? (roomObj?.name ? `${lesson.roomId} · ${roomObj.name}` : lesson.roomId)
    : "线上课";
  const modeLabel = lesson.mode === "omo" ? "OMO" : lesson.mode === "online" ? "线上" : "线下";

  const pane = htmlEl("div", { class: "detail-pane" });

  if (!compact) {
    pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", { type: "button", class: "detail-back-btn", text: "‹ 返回课表", onClick: () => closeSubView() }),
      htmlEl("span", { class: "detail-seq-pill", text: `第 ${item.seq} 节` }),
    ]));
  }

  const card = htmlEl("div", { class: "detail-card" });

  // Same-room multi-lesson switcher
  if (state.detailGroupUids.length > 1) {
    card.appendChild(htmlEl("div", { class: "detail-switcher", role: "group", "aria-label": "同室课节切换" },
      state.detailGroupUids.map((uid) => {
        const grp = itinerary.byUid.get(uid);
        if (!grp) return null;
        return htmlEl("button", {
          type: "button",
          class: "detail-switch-btn",
          "aria-pressed": String(uid === lesson.lessonUid),
          text: `${grp.lesson.startTime}–${grp.lesson.endTime}`,
          onClick: () => {
            state.selectedLessonUid = uid;
            state.previewRouteUid = uid;
            state.expandedSignals = new Set();
            updateUI();
          },
        });
      })
    ));
  }

  // Title row
  const alertLevel = getLessonAlertLevel(lesson);
  if (!lesson.isGroup && lesson.studentIds.length === 1) {
    const sid = lesson.studentIds[0];
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("button", {
        type: "button",
        class: "detail-name-btn",
        "aria-label": `按学生 ${lesson.displayName} 筛选`,
        onClick: () => selectStudentFilter(sid),
      }, [htmlEl("span", { text: lesson.displayName }), alertLevel ? createRingSvg(alertLevel) : null]),
    ]));
  } else {
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("div", { class: "detail-name-btn", text: lesson.displayName }),
    ]));
  }

  // Time + place + tags
  card.appendChild(htmlEl("div", { class: "detail-meta-strip" }, [
    htmlEl("span", { class: "detail-time-big", text: `${lesson.startTime}–${lesson.endTime}` }),
    htmlEl("span", { class: `mode-tag is-${lesson.mode}`, text: modeLabel }),
    roomObj ? htmlEl("span", {
      class: roomObj.roomSize === "large" ? "size-tag is-large" : "size-tag",
      text: roomObj.roomSize === "large" ? "大教室" : "小教室",
    }) : null,
    htmlEl("div", { class: "detail-place-line" }, [
      htmlEl("span", { text: placeText }),
      !lesson.displayName.includes(lesson.courseShort)
        ? htmlEl("span", { class: "size-tag", text: lesson.courseShort })
        : null,
    ]),
  ]));

  // Group members
  if (lesson.isGroup && lesson.studentIds.length > 0) {
    const alertByStudent = new Map(lesson.studentAlerts.map((a) => [a.studentId, a]));
    card.appendChild(htmlEl("div", { class: "detail-members" }, lesson.studentIds.map((sid) => {
      const st = state.studentsById.get(sid);
      if (!st) return null;
      const alert = alertByStudent.get(sid);
      return htmlEl("button", {
        type: "button",
        class: "detail-member-btn",
        onClick: () => selectStudentFilter(sid),
      }, [
        htmlEl("span", { text: st.name }),
        alert?.isFinalLesson ? createRingSvg("final") : null,
        alert?.isFinalLesson ? htmlEl("span", { class: "detail-member-hours is-final", text: "末次" }) : null,
        !alert?.isFinalLesson && alert?.hoursRemaining !== null && alert?.hoursRemaining <= 2 ? createRingSvg("low") : null,
        !alert?.isFinalLesson && alert?.hoursRemaining !== null && alert?.hoursRemaining <= 2
          ? htmlEl("span", { class: "detail-member-hours", text: `剩 ${formatHours(alert.hoursRemaining)}h` }) : null,
      ]);
    })));
  }

  // Last topic & triggered signals
  const signals = getTriggeredSignals(lesson);
  if (lesson.lastTopic || signals.length > 0) {
    card.appendChild(htmlEl("div", { class: "detail-signals-row" }, [
      lesson.lastTopic ? htmlEl("span", { class: "detail-topic", text: lesson.lastTopic }) : null,
      ...signals.map((sig) => {
        const exp = state.expandedSignals.has(sig.key);
        return htmlEl("button", {
          type: "button",
          class: "signal-btn",
          "aria-label": sig.label,
          "aria-pressed": String(exp),
          onClick: () => {
            if (exp) state.expandedSignals.delete(sig.key);
            else state.expandedSignals.add(sig.key);
            updateUI();
          },
        }, [createSignalGlyph(sig.key), exp ? htmlEl("span", { text: sig.label }) : null]);
      }),
    ]));
  }

  // Transfer / remaining hours
  const extras = [];
  if (item.tightTransferFrom) {
    const tf = item.tightTransferFrom;
    extras.push(htmlEl("span", { class: "detail-transfer-pill", text: `紧转场 ${tf.fromRoomId} → ${tf.toRoomId} · ${tf.gapMinutes} 分` }));
  }
  if (!lesson.isGroup) {
    if (lesson.isFinalLesson) {
      extras.push(htmlEl("span", { class: "detail-hours-pill is-final" }, [createRingSvg("final"), "末次课"]));
    } else if (lesson.hoursRemaining !== null) {
      const low = lesson.hoursRemaining <= 2;
      extras.push(htmlEl("span", { class: low ? "detail-hours-pill" : "detail-hours-pill is-calm" }, [
        low ? createRingSvg("low") : null,
        `剩余 ${formatHours(lesson.hoursRemaining)}h`,
      ]));
    }
  }
  if (extras.length > 0) {
    card.appendChild(htmlEl("div", { class: "detail-extra-row" }, extras));
  }

  // Action links
  if (roomObj) {
    card.appendChild(htmlEl("button", {
      type: "button",
      class: "detail-action-link",
      onClick: () => openRoomDetail(roomObj.id),
    }, [
      htmlEl("span", { text: `查看 ${roomObj.id} 全天闲忙（08:00–22:00）` }),
      htmlEl("span", { "aria-hidden": "true", text: "›" }),
    ]));
  } else if (lesson.mode === "online") {
    const infoText = `${lesson.date} ${lesson.startTime}–${lesson.endTime} ${lesson.courseShort} 线上课`;
    card.appendChild(htmlEl("button", {
      type: "button",
      class: "detail-action-link",
      onClick: async () => {
        try {
          await navigator.clipboard?.writeText?.(infoText);
          state.copyMessage = "已复制课程信息";
        } catch {
          state.copyMessage = "请手动复制";
        }
        updateUI();
        setTimeout(() => { state.copyMessage = null; if (state.unlocked) updateUI(); }, 2000);
      },
    }, [htmlEl("span", { text: state.copyMessage || "复制线上课信息" })]));
  }

  pane.appendChild(card);
  return pane;
}

// ===== Room Detail View (08:00–22:00 Axis + Strict Deduplication) =====

function buildRoomDetailView(roomId, fullItinerary, nowMs, { compact = false } = {}) {
  const room = getRoomById(roomId);
  if (!room) return htmlEl("div", { class: "find-empty", text: "教室不存在" });

  const queryMin = getEffectiveFindMin(nowMs);
  const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
  const { entries, mineIntervals, otherIntervals } = buildMergedRoomSchedule(room.id, state.selectedDate, av, fullItinerary);

  const pane = htmlEl("div", { class: "detail-pane room-detail", "data-room-detail": room.id });

  if (!compact) {
    const backLabel = state.mode === "find" ? "‹ 返回找教室" : "‹ 返回课表";
    pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", { type: "button", class: "detail-back-btn", text: backLabel, onClick: () => closeSubView() }),
      htmlEl("span", { class: "detail-seq-pill", text: formatDateShort(state.selectedDate) }),
    ]));
  }

  const card = htmlEl("div", { class: "detail-card" });

  // Header (in compact mobile sheet mode, peek bar already shows Room ID + alias; show concise tags row instead)
  if (compact) {
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("span", {
        class: room.roomSize === "large" ? "size-tag is-large" : "size-tag",
        text: room.roomSize === "large" ? "大教室" : "小教室",
      }),
      av.labNote ? htmlEl("span", { class: "size-tag is-lab", text: av.labNote }) : null,
      htmlEl("span", { class: "detail-seq-pill", text: formatDateShort(state.selectedDate) }),
    ]));
  } else {
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("span", { class: "detail-room-title", text: room.id }),
      room.name ? htmlEl("span", { class: "detail-room-alias", text: room.name }) : null,
      htmlEl("span", {
        class: room.roomSize === "large" ? "size-tag is-large" : "size-tag",
        text: room.roomSize === "large" ? "大教室" : "小教室",
      }),
      av.labNote ? htmlEl("span", { class: "size-tag is-lab", text: av.labNote }) : null,
    ]));
  }

  // Live status readout
  card.appendChild(htmlEl("div", {
    class: `room-status-banner is-${av.status}`,
    "data-live-free-text": "true",
    text: formatRoomDetailStatus(av, queryMin),
  }));

  // Effective teaching timeline axis: 08:00–22:00 (480–1320 min)
  if (av.status === "free" || av.status === "busy" || entries.length > 0) {
    const axisBar = htmlEl("div", {
      class: "day-axis-bar",
      role: "img",
      "aria-label": "08:00 至 22:00 教学时段占用轴",
    });

    const appendBlocks = (intervals, isMine) => {
      for (const [sMin, eMin] of intervals) {
        const cs = Math.max(AXIS_START_MIN, sMin);
        const ce = Math.min(AXIS_END_MIN, eMin);
        if (ce <= cs) continue;
        const left = ((cs - AXIS_START_MIN) / AXIS_SPAN_MIN) * 100;
        const width = ((ce - cs) / AXIS_SPAN_MIN) * 100;
        axisBar.appendChild(htmlEl("span", {
          class: isMine ? "day-axis-block is-mine" : "day-axis-block",
          title: `${formatMinToHhmm(sMin)}–${formatMinToHhmm(eMin)}`,
          style: `left:${left.toFixed(2)}%;width:${Math.max(1.2, width).toFixed(2)}%`,
        }));
      }
    };
    appendBlocks(otherIntervals, false);
    appendBlocks(mineIntervals, true);

    const pinInRange = queryMin >= AXIS_START_MIN && queryMin <= AXIS_END_MIN;
    const pinLeft = pinInRange ? ((queryMin - AXIS_START_MIN) / AXIS_SPAN_MIN) * 100 : 0;
    axisBar.appendChild(htmlEl("span", {
      class: "day-axis-now",
      "data-live-timeline-pin": "true",
      hidden: !pinInRange,
      style: `left:${pinLeft.toFixed(2)}%`,
    }));

    card.appendChild(htmlEl("div", { class: "day-axis-wrap" }, [
      axisBar,
      htmlEl("div", { class: "day-axis-ticks" }, AXIS_TICKS.map((t) => htmlEl("span", { text: t }))),
    ]));

    // Strictly Deduplicated Schedule List
    if (entries.length > 0) {
      const listEl = htmlEl("div", { class: "merged-slot-list" });
      for (const entry of entries) {
        if (entry.isMine) {
          const l = entry.lesson;
          const modeLabel = l.mode === "omo" ? "OMO" : "线下";
          listEl.appendChild(htmlEl("button", {
            type: "button",
            class: "merged-slot-row is-mine",
            "data-slot-key": `${entry.startTime}-${entry.endTime}`,
            onClick: () => openLessonDetail(l.lessonUid),
          }, [
            htmlEl("div", { class: "merged-slot-left" }, [
              htmlEl("span", { class: "merged-slot-time", text: `${entry.startTime}–${entry.endTime}` }),
              htmlEl("span", { class: "merged-slot-desc", text: lessonTitle(l) }),
            ]),
            htmlEl("div", { class: "merged-slot-tags" }, [
              htmlEl("span", { class: "mode-tag is-mine", text: "我的课" }),
              htmlEl("span", { class: `mode-tag is-${l.mode}`, text: modeLabel }),
            ]),
          ]));
        } else {
          listEl.appendChild(htmlEl("div", {
            class: "merged-slot-row",
            "data-slot-key": `${entry.startTime}-${entry.endTime}`,
          }, [
            htmlEl("div", { class: "merged-slot-left" }, [
              htmlEl("span", { class: "merged-slot-time", text: `${entry.startTime}–${entry.endTime}` }),
              htmlEl("span", { class: "merged-slot-desc", text: entry.kind === 1 ? "预约占房" : "排课占用" }),
            ]),
          ]));
        }
      }
      card.appendChild(listEl);
    } else if (av.status === "free") {
      card.appendChild(htmlEl("div", { class: "merged-empty-note", text: "当日 08:00–22:00 无排课或占房记录" }));
    }
  }

  pane.appendChild(card);
  return pane;
}

function buildStudentPickerView() {
  const counts = new Map();
  for (const s of state.schedule.students) counts.set(s.id, 0);
  for (const l of state.schedule.lessons) {
    for (const sid of l.studentIds) counts.set(sid, (counts.get(sid) || 0) + 1);
  }

  const pane = htmlEl("div", { class: "detail-pane" });
  pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
    htmlEl("button", { type: "button", class: "detail-back-btn", text: "‹ 返回课表", onClick: () => { state.subView = null; updateUI(); } }),
    state.filterStudentId
      ? htmlEl("button", { type: "button", class: "stay-reset-btn", text: "清除筛选", onClick: () => { state.filterStudentId = null; state.subView = null; updateUI(); } })
      : null,
  ]));

  const ul = htmlEl("ul", { class: "student-picker-list" });
  for (const st of state.schedule.students) {
    const alertKind = st.isFinalWarning ? "final" : st.hoursRemaining !== null && st.hoursRemaining <= 2 ? "low" : null;
    ul.appendChild(htmlEl("li", {}, [
      htmlEl("button", {
        type: "button",
        class: "student-picker-btn",
        "aria-pressed": String(state.filterStudentId === st.id),
        onClick: () => selectStudentFilter(st.id),
      }, [
        htmlEl("span", { class: "student-picker-name" }, [
          htmlEl("span", { text: st.name }),
          alertKind ? createRingSvg(alertKind) : null,
        ]),
        htmlEl("span", { class: "student-picker-count", text: `${counts.get(st.id) || 0} 节` }),
      ]),
    ]));
  }
  pane.appendChild(htmlEl("div", { class: "lesson-card-group" }, [ul]));
  return pane;
}

// ===== Dynamic Map Layers (63-Room Relief, Occupied Protagonist, Soft Empty, Routes) =====

function drawSelectedRoomRing(layer, room) {
  const [x, y, w, h] = room.rect;
  const attrs = { x: x + 1.5, y: y + 1.5, width: Math.max(4, w - 3), height: Math.max(4, h - 3), rx: 6 };
  layer.appendChild(svgEl("rect", { ...attrs, class: "fp-room-selected-halo" }));
  layer.appendChild(svgEl("rect", { ...attrs, class: "fp-room-selected-ring" }));
}

function renderMapDynamicLayers(itinerary, focusInfo, nowMs) {
  if (!dom.svg) return;
  const gStates = dom.svg.querySelector("#layer-room-states");
  const gRoutes = dom.svg.querySelector("#layer-routes");
  const gLabels = dom.svg.querySelector("#layer-labels-and-markers");
  const gHits = dom.svg.querySelector("#layer-hit-areas");

  gStates.innerHTML = "";
  gRoutes.innerHTML = "";
  gLabels.innerHTML = "";
  gHits.innerHTML = "";

  if (state.mode === "find") {
    renderFindModeMap(gStates, gRoutes, gLabels, gHits, itinerary, nowMs);
  } else {
    renderScheduleModeMap(gStates, gRoutes, gLabels, gHits, itinerary, focusInfo, nowMs);
  }
}

function renderFindModeMap(gStates, gRoutes, gLabels, gHits, itinerary, nowMs) {
  dom.routePill.hidden = true;
  dom.routePill.innerHTML = "";

  const hallEl = dom.svg.querySelector('[data-landmark="电梯厅"]');
  if (hallEl) { hallEl.setAttribute("x", 490); hallEl.setAttribute("y", 1030); }

  const queryMin = getEffectiveFindMin(nowMs);
  const { matchedIds } = computeFindRoomData(queryMin);
  const hasNarrowFilter = state.findDuration > 0 || state.findSize !== "all" || state.findStatus !== "free";
  const land = isMapLandscape();

  for (const room of rooms) {
    const [x, y, w, h] = room.rect;
    const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
    const isSelected = state.selectedRoomId === room.id;
    const hasMyLesson = itinerary.roomSummaries.has(room.id);

    let cls = "fp-room-avail-free-small";
    let labelCls = "fp-room-label is-free-small";
    if (av.status === "unknown") {
      cls = "fp-room-avail-unknown";
      labelCls = "fp-room-label is-unknown";
    } else if (av.status === "disabled") {
      cls = "fp-room-avail-disabled";
      labelCls = "fp-room-label is-disabled";
    } else if (av.status === "busy") {
      cls = "fp-room-avail-busy";
      labelCls = "fp-room-label is-on-dark";
    } else if (room.roomSize === "large") {
      cls = "fp-room-avail-free-large";
      labelCls = "fp-room-label is-free-large";
    }

    gStates.appendChild(svgEl("rect", {
      class: cls,
      "data-avail-state": av.status,
      "data-room-id": room.id,
      x: x + 1.5,
      y: y + 1.5,
      width: Math.max(4, w - 3),
      height: Math.max(4, h - 3),
      rx: 6,
    }));

    if (isSelected) {
      drawSelectedRoomRing(gStates, room);
    } else if (hasNarrowFilter && matchedIds.has(room.id) && av.status === "free") {
      gStates.appendChild(svgEl("rect", {
        class: "fp-room-match",
        x: x + 1.5,
        y: y + 1.5,
        width: Math.max(4, w - 3),
        height: Math.max(4, h - 3),
        rx: 6,
      }));
    }

    // Room ID label stays anchored at room.labelPos — never jumps!
    gLabels.appendChild(svgEl("text", {
      class: labelCls,
      "data-room-label": room.id,
      "data-max-label-units": w / (room.id.length * 0.74),
      "data-max-label-landscape": h / (room.id.length * 0.74),
      x: room.labelPos[0],
      y: room.labelPos[1],
      "data-base-px": "10.5",
    }, room.id));

    if (hasMyLesson) {
      gLabels.appendChild(svgEl("circle", {
        class: av.status === "busy" ? "fp-room-mine-dot is-on-dark" : "fp-room-mine-dot",
        cx: x + w - 15,
        cy: y + 15,
        r: 6.5,
      }));
    }

    const hit = svgEl("rect", {
      class: "fp-hit-room",
      "data-room-id": room.id,
      x,
      y,
      width: w,
      height: h,
      tabindex: "0",
      role: "button",
      "aria-label": `${room.id}，${formatRoomHeadlineStatus(av, queryMin)}`,
    });
    hit.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openRoomDetail(room.id, { fromMap: true });
    });
    hit.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openRoomDetail(room.id, { fromMap: true });
      }
    });
    gHits.appendChild(hit);
  }
}

function renderScheduleModeMap(gStates, gRoutes, gLabels, gHits, itinerary, focusInfo, nowMs) {
  const stayData = getStayPlans();
  const comparePlan = getSelectedStayPlan(stayData);
  itinerary = getRouteItinerary(itinerary, stayData, comparePlan, state.selectedLessonUid || focusInfo.lesson?.lessonUid);
  const filterActive = Boolean(state.filterStudentId);
  const matchingUids = new Set(getDayLessons(state.selectedDate, true).map((l) => l.lessonUid));
  const fullDayLessons = itinerary.lessons.map((it) => it.lesson);
  const todayYmd = getBjtParts(nowMs).ymd;
  const isToday = state.selectedDate === todayYmd;

  const liveLesson = isToday && focusInfo.kind === "current" && focusInfo.lesson ? focusInfo.lesson : null;
  const liveRoomId = itinerary.byUid.get(liveLesson?.lessonUid)?.lesson.roomId || null;
  const selectedLesson = state.selectedLessonUid ? itinerary.byUid.get(state.selectedLessonUid)?.lesson || null : null;
  const selectedRoomId = state.selectedRoomId || selectedLesson?.roomId || null;

  // If occupancy data is available on this day, show subtle busy protagonist for non-scheduled occupied rooms?
  // Better yet: in Schedule mode, keep the teacher's schedule super clear & calm, while also showing occupied rooms in soft slate if desired — wait: let's check prompt!
  // Prompt §3:
  // - 占用教室仍是视觉主角（#374C52 + #F4F7F6）
  // - 空大 #DCE8E2 + #2C4B42；空小 #ECEBE6 + #4A5A55
  // - 主品牌/激活/当前课程高亮：深松绿 #125C4B
  // - 换教室动线与课程序号圆标：深暖陶橙 #C2562D
  // SHOWING REAL-TIME OCCUPANCY UNDERNEATH SCHEDULE MODE TOO (when occupancy data exists) makes BOTH Schedule and Find Room visually cohesive AND lets the teacher see occupied rooms at a glance on the home screen!
  const occAvailable = hasOccupancyData(state.selectedDate);
  const queryMin = getEffectiveFindMin(nowMs);

  for (const room of rooms) {
    const [x, y, w, h] = room.rect;
    const summary = itinerary.roomSummaries.get(room.id);
    const matchesFilter = !filterActive || Boolean(summary?.items.some((it) => matchingUids.has(it.lesson.lessonUid)));
    const isMyScheduled = Boolean(summary) && matchesFilter;
    const isLive = room.id === liveRoomId && isMyScheduled;
    const av = occAvailable ? getRoomAvailabilityAt(room.id, state.selectedDate, queryMin) : null;

    let stateCls = null;
    let labelCls = room.roomSize === "large" ? "fp-room-label is-free-large" : "fp-room-label is-free-small";

    if (isLive) {
      stateCls = "fp-room-live";
      labelCls = "fp-room-label is-live";
    } else if (isMyScheduled) {
      stateCls = "fp-room-today";
      labelCls = "fp-room-label is-today";
    } else if (av?.status === "busy") {
      stateCls = "fp-room-avail-busy";
      labelCls = "fp-room-label is-on-dark";
    } else if (av?.status === "disabled") {
      stateCls = "fp-room-avail-disabled";
      labelCls = "fp-room-label is-disabled";
    }

    if (stateCls) {
      gStates.appendChild(svgEl("rect", {
        class: stateCls,
        "data-room-id": room.id,
        "data-state": isLive ? "live" : isMyScheduled ? "today" : av?.status || "idle",
        x: x + 1.5,
        y: y + 1.5,
        width: Math.max(4, w - 3),
        height: Math.max(4, h - 3),
        rx: 6,
      }));
    }

    if (room.id === selectedRoomId) {
      drawSelectedRoomRing(gStates, room);
    }

    // Room ID label — always anchored cleanly at room.labelPos, never jumps!
    gLabels.appendChild(svgEl("text", {
      class: labelCls,
      "data-room-label": room.id,
      "data-max-label-units": w / (room.id.length * 0.74),
      "data-max-label-landscape": h / (room.id.length * 0.74),
      x: room.labelPos[0],
      y: room.labelPos[1],
      "data-base-px": "10.5",
    }, room.id));

    if (isMyScheduled) {
      // OMO tiny indicator
      if (summary.items.some((it) => matchingUids.has(it.lesson.lessonUid) && it.lesson.mode === "omo")) {
        gLabels.appendChild(svgEl("rect", {
          class: isLive ? "fp-omo-dot is-on-dark" : "fp-omo-dot",
          "data-omo-cx": room.omoPos[0],
          "data-omo-cy": room.omoPos[1],
          x: room.omoPos[0] - 8,
          y: room.omoPos[1] - 8,
          width: 16,
          height: 16,
          rx: 2.5,
        }));
      }

      // Sequence number badge
      const [bx, by] = room.badgePos;
      gLabels.appendChild(svgEl("circle", {
        class: isLive ? "fp-badge-circle is-on-dark" : "fp-badge-circle",
        cx: bx,
        cy: by,
        r: 22,
        "data-badge-r": "7.5",
      }));
      gLabels.appendChild(svgEl("text", {
        class: isLive ? "fp-badge-text is-on-dark" : "fp-badge-text",
        x: bx,
        y: by,
        "data-base-px": "10",
      }, String(summary.displaySeq)));

      if (summary.displayCount > 1) {
        const land = isMapLandscape();
        const mx = land ? bx : (room.zone === "D" ? bx + 32 : room.door.side === "W" ? bx - 74 : bx + 30);
        const my = land ? by + 32 : by;
        gLabels.appendChild(svgEl("text", {
          class: "fp-badge-multi",
          x: mx,
          y: my,
          "data-base-px": "10",
        }, `×${summary.displayCount}`));
      }
    }

    // All 63 rooms are tappable on the map -> converges focus ring & opens room detail without modal!
    const hit = svgEl("rect", {
      class: "fp-hit-room",
      "data-room-id": room.id,
      x,
      y,
      width: w,
      height: h,
      tabindex: "0",
      role: "button",
      "aria-label": `${room.id}${isMyScheduled ? `，今日有 ${summary.items.length} 节课` : ""}`,
    });
    hit.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openRoomDetail(room.id, { fromMap: true });
    });
    hit.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openRoomDetail(room.id, { fromMap: true });
      }
    });
    gHits.appendChild(hit);
  }

  // Draw route: either Compare Stay Plan route OR Single Active/Next Lesson route
  const hallEl = dom.svg.querySelector('[data-landmark="电梯厅"]');
  if (hallEl) { hallEl.setAttribute("x", 490); hallEl.setAttribute("y", 1030); }

  if (comparePlan) {
    // Draw consecutive legs of the compared stay plan
    let curNode = navGraph.homeDeskNode;
    for (const rid of comparePlan.seq) {
      const targetNode = navGraph.roomDoorNode[rid];
      if (!targetNode || targetNode === curNode) continue;
      const path = findShortestPath(curNode, targetNode);
      if (path && path.nodes.length >= 2) {
        const pts = simplifyCollinearPoints(path.points);
        const pStr = pts.map((p) => `${p[0]},${p[1]}`).join(" ");
        gRoutes.appendChild(svgEl("polyline", { class: "fp-route-halo", points: pStr }));
        gRoutes.appendChild(svgEl("polyline", { class: "fp-route-line is-compare", points: pStr }));
        for (const a of computeRouteArrows(pts)) {
          gRoutes.appendChild(svgEl("path", {
            class: "fp-route-chevron is-compare",
            d: "M-9,-7 L5,0 L-9,7",
            transform: `translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${a.angle.toFixed(1)})`,
          }));
        }
      }
      curNode = targetNode;
    }
    dom.routePill.hidden = false;
    dom.routePill.className = "route-pill is-compare";
    dom.routePill.replaceChildren(
      htmlEl("span", { class: "route-pill-dot", "aria-hidden": "true" }),
      htmlEl("span", { text: `已切换 · ${comparePlan.chain}` }),
      htmlEl("button", {
        type: "button",
        class: "route-pill-btn",
        text: "还原",
        onClick: restoreStayRoute,
      })
    );
    return;
  }

  const isPreview = Boolean(state.previewRouteUid && itinerary.byUid.has(state.previewRouteUid));
  let defaultRouteUid = null;
  if (isToday) {
    if (focusInfo.kind === "current" && focusInfo.nextLesson) defaultRouteUid = focusInfo.nextLesson.lessonUid;
    else if (focusInfo.kind === "upcoming" && focusInfo.lesson) defaultRouteUid = focusInfo.lesson.lessonUid;
  } else if (fullDayLessons.length > 0) {
    defaultRouteUid = fullDayLessons[0].lessonUid;
  }

  const routeTargetUid = isPreview ? state.previewRouteUid : defaultRouteUid;
  const showPreview = isPreview && routeTargetUid !== defaultRouteUid;
  const singleRoute = computeSingleRoute(fullDayLessons, routeTargetUid);

  if (singleRoute.kind === "route" && singleRoute.leg) {
    const leg = singleRoute.leg;
    const pStr = leg.points.map((p) => `${p[0]},${p[1]}`).join(" ");
    gRoutes.appendChild(svgEl("polyline", { class: "fp-route-halo", points: pStr }));
    gRoutes.appendChild(svgEl("polyline", { class: "fp-route-line", points: pStr }));
    for (const a of leg.arrows) {
      gRoutes.appendChild(svgEl("path", {
        class: "fp-route-chevron",
        d: "M-9,-7 L5,0 L-9,7",
        transform: `translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${a.angle.toFixed(1)})`,
      }));
    }
    const [ox, oy] = leg.originPoint;
    const [dx, dy] = leg.destPoint;
    gRoutes.appendChild(svgEl("circle", { class: "fp-route-origin", cx: ox, cy: oy, r: 12 }));
    gRoutes.appendChild(svgEl("circle", { class: "fp-route-dest", cx: dx, cy: dy, r: 13 }));

    const crossesHall = (leg.nodes.includes("286_1030") && leg.nodes.includes("694_1030")) || singleRoute.originKind === "lobby";
    if (hallEl && crossesHall) {
      if (isMapLandscape()) hallEl.setAttribute("x", 442);
      else hallEl.setAttribute("y", 998);
    }
  }

  if (singleRoute.kind === "none") {
    dom.routePill.hidden = true;
    dom.routePill.innerHTML = "";
  } else {
    dom.routePill.hidden = false;
    dom.routePill.className = "route-pill";
    const text = singleRoute.kind === "online" ? "线上课 · 工位"
      : singleRoute.kind === "same-room" ? `${singleRoute.targetLesson.roomId} · 原教室连堂`
        : `${singleRoute.label}${singleRoute.gapMinutes !== null && singleRoute.gapMinutes <= 15 ? ` · ${singleRoute.gapMinutes}分` : ""}`;
    const pillNodes = [
      htmlEl("span", { class: "route-pill-dot", "aria-hidden": "true" }),
      htmlEl("span", { text: showPreview ? `预览 · ${text}` : text }),
    ];
    if (showPreview) {
      pillNodes.push(htmlEl("button", {
        type: "button",
        class: "route-pill-btn",
        text: "回到下一节",
        onClick: () => { state.previewRouteUid = null; updateUI(); },
      }));
    }
    dom.routePill.replaceChildren(...pillNodes);
  }
}

// ===== Map Options Popover (Bottom-Right Lightweight Island) =====

function renderMapOptionsPopover() {
  if (!dom.mapOptionsPopover || !dom.mapOptionsBtn) return;
  dom.mapOptionsBtn.setAttribute("aria-expanded", String(state.mapOptionsOpen));
  dom.mapOptionsPopover.hidden = !state.mapOptionsOpen;
  if (!state.mapOptionsOpen) return;

  const land = isMapLandscape();
  const zoomPct = `${Math.round(state.scale * 100)}%`;

  const legendItems = state.mode === "find"
    ? [
      ["is-busy", "占用中"],
      ["is-large", "空大教室"],
      ["is-small", "空小教室"],
      ["is-live", "已选中"],
    ]
    : [
      ["is-busy", "占用中"],
      ["is-live", "正在上课"],
      ["is-today", "今日课室"],
      ["is-route", "换房动线"],
    ];

  dom.mapOptionsPopover.replaceChildren(
    htmlEl("div", { class: "map-opt-row" }, [
      htmlEl("span", { class: "map-opt-label", text: "视图方向" }),
      htmlEl("div", { class: "map-opt-group" }, [
        htmlEl("button", {
          type: "button",
          class: "map-opt-btn",
          "aria-pressed": String(land),
          text: "横版",
          onClick: () => setMapOrientation("landscape"),
        }),
        htmlEl("button", {
          type: "button",
          class: "map-opt-btn",
          "aria-pressed": String(!land),
          text: "竖版",
          onClick: () => setMapOrientation("portrait"),
        }),
      ]),
    ]),
    htmlEl("div", { class: "map-opt-row" }, [
      htmlEl("span", { class: "map-opt-label", text: "缩放" }),
      htmlEl("div", { class: "map-opt-group" }, [
        htmlEl("button", {
          type: "button",
          class: "map-opt-btn",
          "aria-label": "缩小地图",
          text: "−",
          onClick: () => { setMapTransform(state.scale / 1.25, state.tx, state.ty, true); renderMapOptionsPopover(); },
        }),
        htmlEl("button", {
          type: "button",
          class: "map-opt-btn",
          text: zoomPct,
          onClick: () => { setMapTransform(1, 0, 0, true); renderMapOptionsPopover(); },
        }),
        htmlEl("button", {
          type: "button",
          class: "map-opt-btn",
          "aria-label": "放大地图",
          text: "+",
          onClick: () => { setMapTransform(state.scale * 1.25, state.tx, state.ty, true); renderMapOptionsPopover(); },
        }),
      ]),
    ]),
    htmlEl("div", { class: "map-opt-legend" }, legendItems.map(([cls, label]) =>
      htmlEl("span", { class: "map-legend-item" }, [
        htmlEl("span", { class: `map-legend-swatch ${cls}` }),
        htmlEl("span", { text: label }),
      ])
    ))
  );
}

function setMapOrientation(orient) {
  if (state.mapOrientation === orient) return;
  state.mapOrientation = orient;
  state.userMapOrientation = orient;
  applyMapOrientation();
  renderMapOptionsPopover();
  requestAnimationFrame(() => {
    updateSvgBaseScale();
    setMapTransform(1, 0, 0, true);
  });
}

// ===== Online Lesson Floating Anchor =====

function renderOnlineIsland(itinerary, focusInfo) {
  const island = dom.onlineIsland;
  const leaderSvg = dom.onlineLeaderSvg;
  if (!island || !leaderSvg) return;

  if (state.mode === "find") {
    island.hidden = true;
    leaderSvg.innerHTML = "";
    return;
  }

  const onlineItems = itinerary.onlineItems.filter(
    (it) => !state.filterStudentId || it.lesson.studentIds.includes(state.filterStudentId)
  );
  if (!onlineItems.length) {
    island.hidden = true;
    leaderSvg.innerHTML = "";
    return;
  }

  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  let primary = onlineItems[0];
  if (state.selectedDate === todayYmd) {
    primary = onlineItems.find((it) => it.lesson.startMs <= nowMs && nowMs < it.lesson.endMs)
      || onlineItems.find((it) => it.lesson.startMs > nowMs)
      || onlineItems[0];
  }
  primary = onlineItems.find((it) => it.lesson.lessonUid === state.selectedLessonUid) || primary;
  const isActive = Boolean(
    (state.selectedLessonUid && onlineItems.some((it) => it.lesson.lessonUid === state.selectedLessonUid)) ||
    focusInfo.lesson?.mode === "online"
  );

  island.hidden = false;
  island.setAttribute("data-active", String(isActive));
  island.setAttribute("aria-label", `线上课，${onlineItems.length} 节，${primary.lesson.startTime}`);
  island.replaceChildren(htmlEl("span", { class: "online-island-pill" }, [
    htmlEl("span", { class: "online-island-seq", text: String(primary.seq) }),
    htmlEl("span", { text: `线上 ${primary.lesson.startTime}${onlineItems.length > 1 ? ` ×${onlineItems.length}` : ""}` }),
  ]));
  requestAnimationFrame(positionOnlineIsland);
}

function positionOnlineIsland() {
  const island = dom.onlineIsland;
  const leaderSvg = dom.onlineLeaderSvg;
  const stage = dom.mapStage;
  if (!island || island.hidden || !leaderSvg || !stage) return;

  const anchor = svgPointToStageCoords(homeDesk.pos[0], homeDesk.pos[1]);
  if (!anchor) return;
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return;

  const islandW = island.offsetWidth || 110;
  const islandH = island.offsetHeight || 40;
  const top = Math.max(58, Math.min(stageRect.height - islandH - 76, anchor.y - islandH / 2));
  const left = Math.max(12, Math.min(stageRect.width - islandW - 14, anchor.x + 24));

  island.style.left = `${left.toFixed(1)}px`;
  island.style.top = `${top.toFixed(1)}px`;

  leaderSvg.innerHTML = "";
  const pillY = top + islandH / 2;
  const pts = anchor.x < left
    ? [[anchor.x, anchor.y], [anchor.x, pillY], [left, pillY]]
    : [[anchor.x, anchor.y], [left + islandW / 2, top]];
  leaderSvg.appendChild(svgEl("polyline", {
    class: "online-leader-line",
    points: pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" "),
  }));
}

// ===== Map Coordinates, Zoom/Pan, Dynamic Label Sizing =====

function updateSvgBaseScale() {
  if (!dom.svg) return;
  const rect = dom.svg.getBoundingClientRect();
  const { w: vbW, h: vbH } = getMapViewBoxDims();
  if (rect.width > 0 && rect.height > 0) {
    const renderedScale = Math.min(rect.width / vbW, rect.height / vbH);
    if (renderedScale > 0) state.svgBaseScale = renderedScale / state.scale;
  }
}

function getEffectiveSvgScale() {
  return Math.max(0.22, state.svgBaseScale * state.scale);
}

function clampPan(scale, tx, ty) {
  if (!dom.mapViewport) return { tx, ty };
  const rect = dom.mapViewport.getBoundingClientRect();
  const maxX = Math.max(80, rect.width * (scale - 0.5) * 0.7);
  const maxY = Math.max(120, rect.height * (scale - 0.35) * 0.75);
  return {
    tx: Math.max(-maxX, Math.min(maxX, tx)),
    ty: Math.max(-maxY, Math.min(maxY, ty)),
  };
}

function setMapTransform(scale, tx, ty, animate = false) {
  const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  const clamped = clampPan(clampedScale, tx, ty);
  state.scale = clampedScale;
  state.tx = clamped.tx;
  state.ty = clamped.ty;

  if (dom.mapTransform) {
    dom.mapTransform.classList.toggle("is-animating", Boolean(animate) && !prefersReducedMotion());
    dom.mapTransform.style.transform = `translate3d(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px, 0) scale(${state.scale.toFixed(4)})`;
  }
  const transformed = state.scale > 1.02 || Math.abs(state.tx) > 4 || Math.abs(state.ty) > 4;
  if (dom.mapResetBtn) dom.mapResetBtn.setAttribute("data-transformed", String(transformed));
  if (dom.mapStage) dom.mapStage.setAttribute("data-zoomed", state.scale >= 1.35 ? "true" : "false");

  updateDynamicLabelSizes();
  positionOnlineIsland();
}

function focusRoomGentlyOnMap(roomId) {
  const room = getRoomById(roomId);
  if (!room || !dom.mapStage || !dom.mapViewport) return;
  if (desktopLayout.matches && isMapLandscape() && state.scale <= 1.05) {
    // Full landscape floorplan already shows all 63 rooms clearly; keep steady without jerky zoom!
    return;
  }
  const pt = svgPointToStageCoords(...room.labelPos);
  const vp = dom.mapViewport.getBoundingClientRect();
  const stage = dom.mapStage.getBoundingClientRect();
  if (!pt || vp.height <= 0) return;
  const cx = vp.left - stage.left + vp.width / 2;
  const cy = vp.top - stage.top + vp.height / 2;
  const rendered = new DOMMatrixReadOnly(getComputedStyle(dom.mapTransform).transform);
  const fromX = (pt.x - cx - rendered.m41) / (rendered.a || 1);
  const fromY = (pt.y - cy - rendered.m42) / (rendered.d || 1);
  const targetScale = Math.max(state.scale, desktopLayout.matches ? 1.2 : 1.15);
  setMapTransform(targetScale, -fromX * targetScale * 0.5, -fromY * targetScale * 0.5, true);
}

function updateDynamicLabelSizes() {
  if (!dom.svg) return;
  const land = isMapLandscape();
  const effScale = getEffectiveSvgScale();

  for (const el of dom.svg.querySelectorAll("[data-base-px]")) {
    const basePx = Number(el.getAttribute("data-base-px")) || 10.5;
    const maxUnitsAttr = land && el.dataset.maxLabelLandscape
      ? el.dataset.maxLabelLandscape
      : el.dataset.maxLabelUnits;
    const maxUnits = Number(maxUnitsAttr) || Infinity;
    const svgUnits = Math.min(basePx / effScale, maxUnits);
    el.setAttribute("font-size", svgUnits.toFixed(2));
    const tx = el.getAttribute("x");
    const ty = el.getAttribute("y");
    if (land && tx !== null && ty !== null) {
      el.setAttribute("transform", `rotate(90, ${tx}, ${ty})`);
    } else {
      el.removeAttribute("transform");
    }
  }
  for (const el of dom.svg.querySelectorAll("[data-badge-r]")) {
    const rPx = Number(el.getAttribute("data-badge-r")) || 7.5;
    el.setAttribute("r", (rPx / effScale).toFixed(2));
  }
  for (const el of dom.svg.querySelectorAll("[data-omo-cx]")) {
    const cx = Number(el.getAttribute("data-omo-cx"));
    const cy = Number(el.getAttribute("data-omo-cy"));
    const size = 5 / effScale;
    el.setAttribute("x", (cx - size / 2).toFixed(2));
    el.setAttribute("y", (cy - size / 2).toFixed(2));
    el.setAttribute("width", size.toFixed(2));
    el.setAttribute("height", size.toFixed(2));
  }
}

function svgPointToStageCoords(sx, sy) {
  if (!dom.svg || !dom.mapStage) return null;
  const svgRect = dom.svg.getBoundingClientRect();
  const stageRect = dom.mapStage.getBoundingClientRect();
  if (svgRect.width <= 0 || svgRect.height <= 0) return null;
  const land = isMapLandscape();
  const vbW = land ? 1800 : 1080;
  const vbH = land ? 1080 : 1800;
  const vx = land ? sy : sx;
  const vy = land ? 1080 - sx : sy;
  const scale = Math.min(svgRect.width / vbW, svgRect.height / vbH);
  const offsetX = svgRect.left + (svgRect.width - vbW * scale) / 2 - stageRect.left;
  const offsetY = svgRect.top + (svgRect.height - vbH * scale) / 2 - stageRect.top;
  return { x: offsetX + vx * scale, y: offsetY + vy * scale };
}

function bindMapGestures() {
  const stage = dom.mapStage;
  if (!stage) return;

  const pointers = new Map();
  let startTx = 0;
  let startTy = 0;
  let startScale = 1;
  let startMidX = 0;
  let startMidY = 0;
  let startDist = 0;
  let moved = false;

  stage.addEventListener("pointerdown", (ev) => {
    if (ev.target.closest("button, .map-island-wrap, .mobile-sheet, .route-pill")) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    moved = false;

    if (pointers.size === 1) {
      startTx = state.tx;
      startTy = state.ty;
      startMidX = ev.clientX;
      startMidY = ev.clientY;
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      startScale = state.scale;
      startTx = state.tx;
      startTy = state.ty;
      startMidX = (pts[0].x + pts[1].x) / 2;
      startMidY = (pts[0].y + pts[1].y) / 2;
      startDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
    }
  });

  stage.addEventListener("pointermove", (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (pointers.size === 1) {
      const dx = ev.clientX - startMidX;
      const dy = ev.clientY - startMidY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      if (moved) setMapTransform(state.scale, startTx + dx, startTy + dy, false);
    } else if (pointers.size === 2) {
      moved = true;
      const pts = [...pointers.values()];
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, startScale * (dist / startDist)));
      setMapTransform(nextScale, startTx + (midX - startMidX), startTy + (midY - startMidY), false);
    }
  });

  const endPtr = (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.delete(ev.pointerId);
    if (pointers.size === 1) {
      const [rem] = [...pointers.values()];
      startTx = state.tx;
      startTy = state.ty;
      startMidX = rem.x;
      startMidY = rem.y;
    }
  };

  stage.addEventListener("click", (ev) => {
    if (moved && ev.detail && ev.target.closest(".fp-hit-room")) ev.stopImmediatePropagation();
  }, true);
  stage.addEventListener("pointerup", endPtr);
  stage.addEventListener("pointercancel", endPtr);

  stage.addEventListener("wheel", (ev) => {
    if (ev.target.closest(".map-island-wrap, .mobile-sheet")) return;
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    setMapTransform(state.scale * factor, state.tx, state.ty, false);
  }, { passive: false });
}

// ===== Mobile Full-Screen Map Bottom Sheet (High-Damping Spring: m=1, k=420, c=34, overshoot <= 2px) =====

function getSafeBottom() {
  if (!dom.safeProbe) return 0;
  return parseFloat(getComputedStyle(dom.safeProbe).paddingBottom) || 0;
}

function computeMobileSheetMetrics() {
  const vh = window.innerHeight || 844;
  const safeBottom = getSafeBottom();
  const peekH = 92 + safeBottom; // Compact slim bar leaving ~80%+ map unobstructed!
  const expandedH = Math.min(Math.round(vh * 0.62), vh - 96);
  const shellH = Math.max(expandedH, peekH);
  return {
    peekH,
    expandedH,
    shellH,
    targetY: {
      expanded: 0,
      peek: shellH - peekH,
    },
    minY: 0,
    maxY: shellH - peekH + 12,
  };
}

function stopSheetSpring() {
  if (sheetSpring.rafId !== null) {
    cancelAnimationFrame(sheetSpring.rafId);
    sheetSpring.rafId = null;
  }
}

function setSheetTranslateY(y) {
  if (!dom.mobileSheet) return;
  dom.mobileSheet.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
}

function setMobileSheetState(nextState, velocity = 0) {
  state.mobileSheetState = nextState;
  renderMobileSheet();
  syncMobileSheetPosition(true, velocity);
}

function syncMobileSheetPosition(animate = false, initialVelocity = 0) {
  if (!dom.mobileSheet || desktopLayout.matches) return;
  const m = computeMobileSheetMetrics();
  dom.mobileSheet.style.height = `${m.shellH + 10}px`;
  const target = m.targetY[state.mobileSheetState] ?? m.targetY.peek;

  if (!sheetSpring.initialized || !animate || prefersReducedMotion()) {
    stopSheetSpring();
    sheetSpring.initialized = true;
    sheetSpring.x = target;
    sheetSpring.v = 0;
    sheetSpring.target = target;
    sheetSpring.startX = target;
    setSheetTranslateY(target);
    return;
  }

  sheetSpring.v = Math.max(-650, Math.min(650, initialVelocity));
  sheetSpring.target = target;
  sheetSpring.minY = m.minY;
  sheetSpring.maxY = m.maxY;
  sheetSpring.startX = sheetSpring.x;
  sheetSpring.elapsedMs = 0;
  sheetSpring.acc = 0;
  sheetSpring.lastTs = performance.now();

  if (Math.abs(sheetSpring.x - target) < 0.5 && Math.abs(sheetSpring.v) < 8) {
    stopSheetSpring();
    sheetSpring.x = target;
    sheetSpring.v = 0;
    setSheetTranslateY(target);
    return;
  }
  if (sheetSpring.rafId !== null) return;

  const K = 420;
  const C = 34;
  const DT = 1 / 240;

  const step = (ts) => {
    if (!dom.mobileSheet || !state.unlocked || !state.mobileMapOpen) {
      sheetSpring.rafId = null;
      return;
    }
    if (prefersReducedMotion()) {
      sheetSpring.rafId = null;
      sheetSpring.x = sheetSpring.target;
      sheetSpring.v = 0;
      setSheetTranslateY(sheetSpring.target);
      return;
    }
    const elapsed = Math.max(0, ts - sheetSpring.lastTs);
    sheetSpring.lastTs = ts;
    sheetSpring.elapsedMs += elapsed;
    sheetSpring.acc += Math.min(32, elapsed) / 1000;

    while (sheetSpring.acc >= DT) {
      sheetSpring.v += (-K * (sheetSpring.x - sheetSpring.target) - C * sheetSpring.v) * DT;
      sheetSpring.x += sheetSpring.v * DT;

      // Overshoot cap <= 2px
      if (sheetSpring.target < sheetSpring.startX) {
        const floorY = Math.max(sheetSpring.minY, sheetSpring.target - 2);
        if (sheetSpring.x < floorY) { sheetSpring.x = floorY; if (sheetSpring.v < 0) sheetSpring.v = 0; }
      } else if (sheetSpring.target > sheetSpring.startX) {
        const ceilY = Math.min(sheetSpring.maxY, sheetSpring.target + 2);
        if (sheetSpring.x > ceilY) { sheetSpring.x = ceilY; if (sheetSpring.v > 0) sheetSpring.v = 0; }
      }
      sheetSpring.x = Math.max(sheetSpring.minY, Math.min(sheetSpring.maxY, sheetSpring.x));
      sheetSpring.acc -= DT;
    }

    const settled = (Math.abs(sheetSpring.x - sheetSpring.target) < 0.5 && Math.abs(sheetSpring.v) < 8) || sheetSpring.elapsedMs >= 385;
    if (settled) {
      sheetSpring.rafId = null;
      sheetSpring.x = sheetSpring.target;
      sheetSpring.v = 0;
      setSheetTranslateY(sheetSpring.target);
      return;
    }
    setSheetTranslateY(sheetSpring.x);
    sheetSpring.rafId = requestAnimationFrame(step);
  };
  sheetSpring.rafId = requestAnimationFrame(step);
}

function bindMobileSheetGestures() {
  const header = dom.sheetHeader;
  const peekBar = dom.sheetPeekBar;
  if (!header || !peekBar) return;

  let startY = 0;
  let startX = 0;
  let delta = 0;
  let samples = [];
  let metrics = null;

  const onDown = (ev) => {
    if (desktopLayout.matches || ev.target.closest(".sheet-peek-action")) return;
    stopSheetSpring();
    sheetSpring.dragging = true;
    startY = ev.clientY;
    startX = sheetSpring.x;
    delta = 0;
    metrics = computeMobileSheetMetrics();
    samples = [{ y: ev.clientY, t: performance.now() }];
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
  };

  const onMove = (ev) => {
    if (!sheetSpring.dragging) return;
    delta = ev.clientY - startY;
    const now = performance.now();
    samples.push({ y: ev.clientY, t: now });
    while (samples.length > 6 && now - samples[0].t > 90) samples.shift();
    sheetSpring.x = Math.max(metrics.minY, Math.min(metrics.maxY, startX + delta));
    setSheetTranslateY(sheetSpring.x);
  };

  const onUp = () => {
    if (!sheetSpring.dragging) return;
    sheetSpring.dragging = false;
    let vel = 0;
    if (samples.length >= 2) {
      const last = samples.at(-1);
      const first = samples[0];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.001) vel = (last.y - first.y) / dt;
    }
    const up = delta < -28 || (delta < -10 && vel < -300);
    const down = delta > 28 || (delta > 10 && vel > 300);
    if (up) setMobileSheetState("expanded", vel);
    else if (down) setMobileSheetState("peek", vel);
    else syncMobileSheetPosition(true, vel);
  };

  for (const el of [header, peekBar]) {
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  }
}

function renderMobileSheet(fullItinerary = null, visibleDayLessons = null, focusInfo = null, nowMs = Date.now()) {
  if (!dom.mobileSheet || !state.schedule) return;
  dom.mobileSheet.dataset.state = state.mobileSheetState;
  const fullDay = getDayLessons(state.selectedDate, false);
  const visDay = visibleDayLessons || getDayLessons(state.selectedDate, true);
  const focus = focusInfo || getFocusLessonInfo(state.selectedDate, visDay, nowMs);
  const itin = fullItinerary || buildDayItinerary(fullDay, state.selectedLessonUid || focus.lesson?.lessonUid || null);
  const queryMin = getEffectiveFindMin(nowMs);

  let title = "苏悦 12F 平面图";
  let sub = `${formatDateShort(state.selectedDate)} · 点击任意教室查看详情`;
  let bodyContent = null;

  if (state.selectedRoomId && state.subView === "room") {
    const room = getRoomById(state.selectedRoomId);
    const av = getRoomAvailabilityAt(state.selectedRoomId, state.selectedDate, queryMin);
    title = room?.name ? `${room.id} · ${room.name}` : state.selectedRoomId;
    sub = formatRoomHeadlineStatus(av, queryMin);
    bodyContent = buildRoomDetailView(state.selectedRoomId, itin, nowMs, { compact: true });
  } else if (state.selectedLessonUid && itin.byUid.has(state.selectedLessonUid)) {
    const it = itin.byUid.get(state.selectedLessonUid);
    title = `${it.lesson.roomId || "线上课"} · ${it.lesson.startTime}–${it.lesson.endTime}`;
    sub = lessonTitle(it.lesson);
    bodyContent = buildLessonDetailView(itin, { compact: true });
  } else if (focus.lesson) {
    title = `${focus.kind === "current" ? "正在上课" : "下一节"} · ${focus.lesson.roomId || "线上课"}`;
    sub = `${focus.lesson.startTime}–${focus.lesson.endTime} · ${lessonTitle(focus.lesson)}`;
    const prevSel = state.selectedLessonUid;
    state.selectedLessonUid = focus.lesson.lessonUid;
    bodyContent = buildLessonDetailView(itin, { compact: true });
    state.selectedLessonUid = prevSel;
  } else if (hasOccupancyData()) {
    const { counts } = computeFindRoomData(queryMin);
    title = `${formatMinToHhmm(queryMin)} · ${counts.free} 间空教室`;
    sub = `空大 ${counts.freeLarge} · 空小 ${counts.freeSmall} · 占用 ${counts.busy}`;
    bodyContent = htmlEl("div", { class: "find-empty", text: "点击上方地图任意教室查看 08:00–22:00 占用详情" });
  }

  dom.sheetPeekBar.replaceChildren(
    htmlEl("div", { class: "sheet-peek-info" }, [
      htmlEl("span", { class: "sheet-peek-title", text: title }),
      htmlEl("span", { class: "sheet-peek-sub", text: sub }),
    ]),
    htmlEl("button", {
      type: "button",
      class: "sheet-peek-action",
      text: state.mobileSheetState === "peek" ? "详情" : "收起",
      onClick: () => setMobileSheetState(state.mobileSheetState === "peek" ? "expanded" : "peek"),
    })
  );

  dom.sheetBody.replaceChildren(bodyContent || htmlEl("div"));
}

// ===== Global Search Modal =====

function openSearch() {
  const input = htmlEl("input", {
    type: "search",
    class: "search-input",
    "aria-label": "搜索学生、课程或教室",
    placeholder: "输入学生姓名、学科或房号 (如 E7 / 剑桥)",
    autocomplete: "off",
  });
  const results = htmlEl("div", { class: "search-results", "aria-live": "polite" });
  const dialog = htmlEl("dialog", { class: "search-dialog", "aria-labelledby": "search-title" }, [
    htmlEl("div", { class: "search-heading" }, [
      htmlEl("h2", { id: "search-title", text: "搜索" }),
      htmlEl("button", {
        type: "button",
        class: "icon-btn",
        "aria-label": "关闭搜索",
        onClick: () => dialog.close(),
      }, [createIconSvg("close", 18)]),
    ]),
    htmlEl("div", { class: "search-input-wrap" }, [input]),
    results,
  ]);

  const clean = (v) => String(v ?? "").normalize("NFKC").trim().toLowerCase();
  const items = [
    ...state.schedule.students.map((st) => ({
      fields: [st.name, st.shortName],
      title: st.name,
      subtitle: "学生 · 点击筛选本周课程",
      select: () => selectStudentFilter(st.id),
    })),
    ...state.schedule.lessons.map((l) => ({
      fields: [l.courseShort, l.displayName, l.roomId],
      title: lessonTitle(l),
      subtitle: `${l.date} ${l.startTime}–${l.endTime} · ${l.roomId || "线上课"}`,
      select: () => {
        state.filterStudentId = null;
        selectDate(l.date, { closeMonth: true });
        openLessonDetail(l.lessonUid, { openMapOnMobile: !desktopLayout.matches });
      },
    })),
    ...rooms.map((r) => ({
      fields: [r.id, r.name],
      title: [r.id, r.name].filter(Boolean).join(" · "),
      subtitle: r.roomSize === "large" ? "大教室" : "小教室",
      select: () => openRoomDetail(r.id, { openMapOnMobile: !desktopLayout.matches }),
    })),
  ];

  input.addEventListener("input", () => {
    const q = clean(input.value);
    const matches = q ? items.filter(({ fields }) => fields.some((f) => clean(f).includes(q))) : [];
    if (!q) {
      results.replaceChildren();
    } else if (!matches.length) {
      results.replaceChildren(htmlEl("div", { class: "search-empty", text: "无搜索结果" }));
    } else {
      results.replaceChildren(...matches.slice(0, 24).map((item) => htmlEl("button", {
        type: "button",
        class: "search-result",
        onClick: () => { dialog.close(); item.select(); },
      }, [htmlEl("strong", { text: item.title }), htmlEl("span", { text: item.subtitle })])));
    }
  });

  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  appRoot.appendChild(dialog);
  dialog.showModal();
  input.focus();
}

// ===== Bootstrap =====

async function init() {
  lockSync = createLockSync(() => {
    if (state.unlocked || state.unlocking) lockApp(false);
  });

  desktopLayout.addEventListener("change", () => {
    if (!state.unlocked) return;
    if (!state.userMapOrientation) {
      state.mapOrientation = desktopLayout.matches ? "landscape" : "portrait";
      applyMapOrientation();
    }
    if (desktopLayout.matches) state.mobileMapOpen = false;
    updateUI();
    requestAnimationFrame(() => {
      updateSvgBaseScale();
      setMapTransform(1, 0, 0, false);
    });
  });

  if (window.matchMedia) {
    reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onRm = () => {
      if (prefersReducedMotion() && state.unlocked) {
        sheetSpring.dragging = false;
        stopSheetSpring();
        setMapTransform(state.scale, state.tx, state.ty, false);
        syncMobileSheetPosition(false);
      }
    };
    reducedMotionMql.addEventListener?.("change", onRm);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" && state.unlocked) {
      sheetSpring.dragging = false;
      stopSheetSpring();
      syncMobileSheetPosition(false);
      return;
    }
    if (document.visibilityState === "visible" && state.unlocked) {
      const nowBjt = getBjtParts().ymd;
      if (state.selectedDate !== nowBjt && !state.userSelectedDate && state.schedule.windowDays.some((d) => d.date === nowBjt)) {
        selectDate(nowBjt, { userSelected: false, closeMonth: false });
      }
      state.lastKnownBjtDate = nowBjt;
      updateUI();
      refreshCiphertextInBackground();
    }
  });

  window.addEventListener("focus", () => {
    if (state.unlocked) refreshCiphertextInBackground();
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted && state.unlocked) refreshCiphertextInBackground();
  });

  window.addEventListener("online", () => {
    state.isOffline = false;
    if (state.unlocked) refreshCiphertextInBackground();
  });

  window.addEventListener("offline", () => {
    state.isOffline = true;
    if (state.selectedStayPlan?.date === state.selectedDate) {
      state.refreshError = "刷新失败（设备离线），已保留当前课表与动线";
      showToast(state.refreshError, true, 4200);
    }
  });

  // Attempt auto-unlock with remembered CryptoKey
  const gen = ++state.unlockGeneration;
  let envelope = null;
  try {
    envelope = await loadStartupEnvelope();
    state.envelope = envelope;
  } catch {
    renderUnlockScreen("离线数据不可用");
    return;
  }

  if (gen !== state.unlockGeneration) return;
  const rememberedKey = await loadRememberedKey(envelope);
  if (gen !== state.unlockGeneration) return;

  if (rememberedKey) {
    try {
      const schedule = await decryptSchedule(envelope, rememberedKey);
      if (gen !== state.unlockGeneration) return;
      try { navigator.storage?.persist?.().catch(() => {}); } catch { /* ignore */ }
      applyUnlockedSchedule(schedule, envelope, rememberedKey, false);
      return;
    } catch (err) {
      if (err && err.name === "OperationError") {
        await clearRememberedKey();
      } else if (err && String(err.message || "").startsWith("invalid_")) {
        try {
          const reg = await navigator.serviceWorker?.getRegistration();
          if (reg) await reg.update();
        } catch { /* ignore */ }
        renderUnlockScreen("发现新版本，正在更新，请重开页面");
        return;
      }
    }
  }

  renderUnlockScreen();
}

init();
