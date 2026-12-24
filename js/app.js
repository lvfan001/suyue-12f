/* suyue-shell-v2.5.0 */
import {
  viewBox,
  shell,
  desks,
  homeDesk,
  landmarks,
  core,
  rooms,
  navGraph,
} from "./floorplan-data.js?v=2.5.0";
import {
  validateEnvelope,
  validateSchedule,
  deriveAesKey,
  decryptSchedule,
  loadRememberedKey,
  saveRememberedKey,
  clearRememberedKey,
  createLockSync,
} from "./crypto.js?v=2.5.0";
import {
  getRoomById,
  findShortestPath,
  simplifyCollinearPoints,
  buildDayItinerary,
  computeRouteArrows,
  computeSingleRoute,
  computeRoomStayPlans,
} from "./routing.js?v=2.5.0";
import { createPreferences } from "./preferences.js?v=2.5.0";
import { exportMonthPdf, revokeAllExportUrls } from "./pdf.js?v=2.5.0";
import { buildMilestones } from "./milestones.js?v=2.5.0";
import { renderTimeline, updateTimelineClock, clampTimelineZoom } from "./timeline.js?v=2.5.0";
import {
  normalizeAnalyticsDataset,
  buildScheduleFallbackAnalytics,
  createDemoAnalyticsDataset,
  renderAnalyticsView,
} from "./analytics.js?v=2.5.0";
import {
  DEFAULT_BRIDGE_PORT,
  defaultBridgeConfig,
  probeLocalBridge,
  fetchBridgeState,
  triggerBridgeOrcaRun,
  buildWorkbenchFromSources,
  createDemoWorkbenchDataset,
  buildOrcaRunPrompt,
  renderWorkbenchView,
  openTeacherSetupDialog,
} from "./workbench.js?v=2.5.0";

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
const largeRooms = rooms.filter(room => room.roomSize === "large");
const layerOptions = [
  ["favoritesOnly", "只看收藏教室"],
  ["showZones", "显示楼区字母（A–E）"],
  ["showAliases", "显示教室别名"],
  ["showDesks", "显示工位标记"],
  ["showRoutes", "显示走廊路线"],
];
const roomDirectory = [...rooms].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
const desktopLayout = window.matchMedia("(min-width: 1024px)");

const appRoot = document.getElementById("app");
const favorites = new Set();

const state = {
  unlocked: false,
  unlocking: false,
  guestMode: false,
  unlockGeneration: 0,
  envelope: null,
  aesKey: null,
  schedule: null,
  studentsById: new Map(),
  milestones: new Map(),
  timelineOpen: false,
  timelineMode: "week",
  timelineZoom: 1,
  activeStage: null, // null | "workbench" | "analytics"

  analyticsData: null,
  workbenchData: null,
  localFolderScan: null,
  bridgeConfig: defaultBridgeConfig(),
  bridgeInfo: { reachable: false, authenticated: false, orcaAgents: [] },
  analyticsUi: { selectedStudent: "__ALL__", classFilter: "ALL", activeTab: "roster", searchText: "" },
  workbenchUi: { preset: "daily_all", sectionTab: "all", selectedKeys: new Set(), teacherNote: "", running: false, refreshing: false, lastRunReceipt: "" },

  selectedDate: null,
  calendarMonth: null,
  monthOpen: false,
  userSelectedDate: false,
  lastKnownBjtDate: null,

  subView: null,    // null | "lesson" | "room" | "students" | "favorites"
  roomOpenedFrom: null,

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
  occupancyMinute: null,
  mapTab: "layers",
  preferenceStatus: "仅本机",
  favoritesOnly: false,
  showZones: true,
  showAliases: true,
  showDesks: true,
  showRoutes: true,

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
const preferences = createPreferences(
  rooms.map(room => room.id), layerOptions.map(([key]) => key),
  values => {
    favorites.clear();
    for (const room of rooms) if (values[room.id]) favorites.add(room.id);
    for (const [key] of layerOptions) state[key] = values[key] ?? (key !== "favoritesOnly");
    if (state.unlocked && dom.shellEl) updateUI();
  },
  status => {
    state.preferenceStatus = status;
    for (const node of appRoot.querySelectorAll(".preference-status")) node.textContent = status;
  },
);

function preferenceStatus() {
  return htmlEl("span", { class: "preference-status", role: "status", text: state.preferenceStatus });
}

let tickTimer = null;
let toastTimer = null;
let refreshFeedbackTimer = null;
let scheduleRefresh = null;
let stayPollTimer = null;
let orcaPollTimer = null;

const RAIL_ORDER_KEY = "suyue-12f-rail-order-v1";
const MOBILE_ORDER_KEY = "suyue-12f-mobile-order-v1";
const GUEST_STARS_KEY = "suyue-12f-guest-stars-v1";
const DEFAULT_RAIL_ORDER = ["schedule", "timeline", "workbench", "analytics", "favorites", "search"];
const DEFAULT_MOBILE_ORDER = ["schedule", "timeline", "map", "workbench", "analytics", "favorites"];

function loadNavOrder(storageKey, defaults) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved)) {
      const valid = saved.filter(id => defaults.includes(id));
      const missing = defaults.filter(id => !valid.includes(id));
      const merged = [...valid, ...missing];
      if (merged.length === defaults.length) return merged;
    }
  } catch { /* ignore */ }
  return [...defaults];
}

function saveNavOrder(storageKey, order) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(order));
  } catch { /* ignore */ }
}

function displayModeLabel(mode) {
  return mode === "online" ? "线上" : "线下";
}

function displayModeClass(mode) {
  return mode === "online" ? "online" : "offline";
}
let stayPlansSchedule = null;
const stayPlansByDate = new Map();
let mapResizeObserver = null;
let lockSync = null;
let reducedMotionMql = null;
let lastClockBoundaryKey = "";
let lastMapMinute = null;
let occupancySchedule = null;
let occupancyDate = null;
let occupancyRooms = new Map();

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
    svg.appendChild(svgEl("path", { d: "M20 9a8.5 8.5 0 1 0 .3 5 M20 3.5V9h-5.5" }));
  } else if (name === "timeline") {
    svg.appendChild(svgEl("rect", { x: 3, y: 5, width: 18, height: 16, rx: 3 }));
    svg.appendChild(svgEl("path", { d: "M7.5 3v4m9-4v4M3 10h18M9 14v3m6-3v3" }));
  } else if (name === "workbench") {
    svg.appendChild(svgEl("rect", { x: 3.5, y: 4.5, width: 17, height: 15, rx: 3 }));
    svg.appendChild(svgEl("path", { d: "m8 12 2.4 2.4L16 8.8" }));
  } else if (name === "analytics") {
    svg.appendChild(svgEl("path", { d: "M4 18.5h16" }));
    svg.appendChild(svgEl("path", { d: "m5.5 14.5 4-4 3.2 2.6 5.3-5.6" }));
    svg.appendChild(svgEl("circle", { cx: 18, cy: 7.5, r: 1.5, fill: "currentColor", stroke: "none" }));
  } else if (name === "play") {
    svg.appendChild(svgEl("polygon", { points: "7,5 19,12 7,19", fill: "currentColor", stroke: "none" }));
  } else if (name === "upload") {
    svg.appendChild(svgEl("path", { d: "M12 16V5" }));
    svg.appendChild(svgEl("path", { d: "m7.5 9.5 4.5-4.5 4.5 4.5" }));
    svg.appendChild(svgEl("path", { d: "M4 19h16" }));
  } else if (name === "user") {
    svg.appendChild(svgEl("circle", { cx: 12, cy: 8.5, r: 3.5 }));
    svg.appendChild(svgEl("path", { d: "M5.5 19.5a6.5 6.5 0 0 1 13 0" }));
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

function lessonStudentNames(lesson) {
  return lesson.studentIds.map(id => state.studentsById.get(id)?.name).filter(Boolean).join("、");
}

function milestoneText(lesson, id, detail = false) {
  const mark = state.milestones.get(lesson.lessonUid)?.get(id);
  if (!mark) return "";
  const labels = [...mark.labels];
  if (detail && mark.remaining && !labels.some(label => label.startsWith("剩余"))) {
    labels.push("剩余" + formatDurationLabel(mark.remaining));
  }
  return labels.join(" · ");
}

function lessonMarks(lesson) {
  const ids = state.filterStudentId ? [state.filterStudentId] : lesson.studentIds;
  return ids.map(id => {
    const text = milestoneText(lesson, id);
    if (text && ids.length > 1) return state.studentsById.get(id).name + " " + text;
    return text;
  }).filter(Boolean).join("　");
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

function getOccupancyMinute(nowMs = Date.now()) {
  if (Number.isFinite(state.occupancyMinute)) {
    return Math.max(0, Math.min(1439, state.occupancyMinute));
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
  if (occupancySchedule !== state.schedule || occupancyDate !== dateYmd) {
    occupancySchedule = state.schedule;
    occupancyDate = dateYmd;
    occupancyRooms = new Map();
  }
  if (occupancyRooms.has(roomId)) return occupancyRooms.get(roomId);
  const slots = (occ.slots[dateYmd]?.[roomId] || [])
    .map(([start, end, kind]) => [parseHhmmToMin(start), parseHhmmToMin(end), start, end, kind])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const busy = [];
  for (const [start, end] of slots) {
    const last = busy.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else busy.push([start, end]);
  }
  const result = { status: "free", labNote, slots, busy };
  occupancyRooms.set(roomId, result);
  return result;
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
  if (av.status === "disabled") return "系统停用 · 无占用数据";
  if (av.status === "busy") {
    return `占用至 ${av.busyUntilStr}`;
  }
  if (av.freeUntilStr) {
    const dur = av.nextStart - queryMin;
    return `空闲至 ${av.freeUntilStr}${dur > 0 ? ` · ${formatDurationLabel(dur)}` : ""}`;
  }
  return av.busy.length ? "后续空闲" : "全天空闲";
}

function formatRoomDetailStatus(av, queryMin) {
  if (!desktopLayout.matches) return `${formatMinToHhmm(queryMin)} · ${formatRoomHeadlineStatus(av, queryMin)}`;
  if (av.status === "unknown") return "该日期暂无教室占用数据";
  if (av.status === "disabled") return "系统停用 · 无占用数据";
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
  if (state.guestMode) {
    await handleRefreshBridge();
    return;
  }
  void preferences.sync();
  if (desktopLayout.matches && navigator.onLine) void probeAndSyncLocalBridge(false);
  if (state.refreshing) return;
  state.refreshing = true;
  updateNavigation();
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
    updateNavigation();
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
  if (!state.schedule || !state.selectedDate) return;
  const month = state.selectedDate.slice(0, 7);
  const schedule = state.schedule;
  const current = () => state.unlocked && state.schedule === schedule;
  try {
    await exportMonthPdf(schedule.lessons, month, getMonthGridDates(month), current);
    if (current()) showToast(`已生成 ${Number(month.slice(5))}月课表 PDF`);
  } catch {
    if (current()) showToast("未能生成 PDF，请重试", true);
  }
}

// ===== Auth Lifecycle =====

function applyUnlockedSchedule(schedule, envelope, aesKey, preserveSelection = false) {
  const panelScroll = preserveSelection ? dom.panelStage?.scrollTop : 0;
  if (envelope && "caches" in window) {
    caches.open(DATA_CACHE)
      .then((cache) => cache.put(
        new URL(DATA_URL, location.href),
        new Response(JSON.stringify(envelope), { headers: { "Content-Type": "application/json" } })
      ))
      .catch(() => {});
  }
  state.unlocking = false;
  state.unlocked = true;
  state.guestMode = !envelope && !aesKey;
  state.envelope = envelope;
  state.aesKey = aesKey;
  state.schedule = schedule;
  state.milestones = buildMilestones(schedule.lessons);
  state.studentsById = new Map(schedule.students.map((s) => [s.id, s]));

  if (schedule.localBridge?.token) {
    state.bridgeConfig = {
      port: schedule.localBridge.port || DEFAULT_BRIDGE_PORT,
      token: schedule.localBridge.token,
      botName: state.bridgeConfig?.botName || "白费劲",
    };
  }
  if (schedule.analytics) {
    state.analyticsData = normalizeAnalyticsDataset(schedule.analytics);
  } else if (!state.guestMode && (!state.analyticsData || state.analyticsData.isFallback)) {
    state.analyticsData = buildScheduleFallbackAnalytics(schedule, getBjtParts().ymd);
  }
  if (schedule.workbench) {
    state.workbenchData = schedule.workbench;
  }

  const todayYmd = getBjtParts().ymd;
  state.lastKnownBjtDate = todayYmd;

  const validDates = new Set(schedule.windowDays.map((d) => d.date));
  if (!preserveSelection || !validDates.has(state.selectedDate)) {
    state.calendarMonth = null;
    state.occupancyMinute = null;
    state.selectedDate = validDates.has(todayYmd) ? todayYmd : schedule.windowDays[0].date;
    state.userSelectedDate = false;
  }
  if (!preserveSelection || !state.calendarMonth ||
      state.calendarMonth < schedule.windowDays[0].date.slice(0, 7) ||
      state.calendarMonth > schedule.windowDays.at(-1).date.slice(0, 7)) {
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
  if (state.guestMode) {
    preferences.disconnect();
    state.preferenceStatus = "仅本机（教师模式）";
    try {
      const savedGuest = JSON.parse(localStorage.getItem(GUEST_STARS_KEY));
      favorites.clear();
      if (Array.isArray(savedGuest)) {
        for (const rid of savedGuest) if (getRoomById(rid)) favorites.add(rid);
      }
    } catch { /* ignore */ }
  } else {
    preferences.connect(schedule.preferenceSync);
  }
  if (desktopLayout.matches && navigator.onLine) void probeAndSyncLocalBridge(false);
  if (panelScroll && dom.panelStage) dom.panelStage.scrollTop = panelScroll;
}

function stopTimers() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  if (stayPollTimer) { clearInterval(stayPollTimer); stayPollTimer = null; }
  if (orcaPollTimer) { clearInterval(orcaPollTimer); orcaPollTimer = null; }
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
  // Update schedule clocks and advance live occupancy when its minute changes.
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

    patchLiveClockNodes(focus, nowMs);
  }, 30_000);
}

function patchLiveClockNodes(focus, nowMs) {
  if (state.activeStage) return;
  if (state.timelineOpen) {
    updateTimelineClock(dom.timeline, getBjtParts(nowMs));
    return;
  }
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
      el.textContent = isLive ? `${progress.pct}%` : `${valueText}${unitText}`;
    });
  }

  const queryMin = getOccupancyMinute(nowMs);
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

  if (queryMin !== lastMapMinute) repaintOccupancy(nowMs);

}

async function lockApp(broadcast = true, errorMessage = "") {
  const wasGuest = state.guestMode;
  preferences.disconnect();
  state.unlockGeneration += 1;
  state.unlocked = false;
  state.unlocking = false;
  state.guestMode = false;
  state.aesKey = null;
  state.schedule = null;
  state.studentsById = new Map();
  state.milestones.clear();
  state.timelineOpen = false;
  state.timelineMode = "week";
  state.timelineZoom = 1;
  state.activeStage = null;
  state.analyticsData = null;
  state.workbenchData = null;
  state.localFolderScan = null;
  state.bridgeConfig = defaultBridgeConfig();
  bridgeRequest = null;
  state.bridgeInfo = { reachable: false, authenticated: false, orcaAgents: [] };
  state.workbenchUi = { preset: "daily_all", sectionTab: "all", selectedKeys: new Set(), teacherNote: "", running: false, refreshing: false, lastRunReceipt: "" };
  state.analyticsUi = { selectedStudent: "__ALL__", classFilter: "ALL", activeTab: "roster", searchText: "" };
  state.selectedDate = null;
  state.calendarMonth = null;
  state.monthOpen = false;
  state.userSelectedDate = false;
  state.subView = null;
  state.roomOpenedFrom = null;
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
  state.occupancyMinute = null;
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
  lastMapMinute = null;
  occupancySchedule = null;
  occupancyDate = null;
  occupancyRooms.clear();
  stayPlansByDate.clear();
  stayPlansSchedule = null;

  stopTimers();
  revokeAllExportUrls();
  document.removeEventListener("pointerdown", handleGlobalPointerDown);
  dom = {};
  appRoot.replaceChildren();
  if (!wasGuest) {
    await clearRememberedKey();
    if (broadcast && lockSync) lockSync.broadcastLock();
  }
  renderUnlockScreen(errorMessage);
}

function buildEmptyGuestSchedule() {
  const nowParts = getBjtParts();
  const [y, m] = [nowParts.year, nowParts.month];
  const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
  const nextMonthEnd = new Date(Date.UTC(y, m + 1, 0));
  const windowDays = [];
  const wLabels = ["一", "二", "三", "四", "五", "六", "日"];
  for (let ms = prevMonthDate.getTime(); ms <= nextMonthEnd.getTime(); ms += 86400_000) {
    const dt = new Date(ms);
    const yy = String(dt.getUTCFullYear()).padStart(4, "0");
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    const isoDay = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
    windowDays.push({ date: `${yy}-${mm}-${dd}`, weekday: isoDay, label: wLabels[isoDay - 1] });
  }
  return {
    version: 1,
    generatedAt: `${nowParts.ymd}T${nowParts.hhmm}:00+08:00`,
    timezone: "Asia/Shanghai",
    windowDays,
    students: [],
    lessons: [],
  };
}

function importGuestSchedule(raw) {
  if (!state.guestMode || !raw) return;
  const { localBridge, preferenceSync, ...schedule } = raw;
  validateSchedule(schedule, schedule.generatedAt);
  state.schedule = schedule;
  state.milestones = buildMilestones(schedule.lessons);
  state.studentsById = new Map(schedule.students.map(s => [s.id, s]));
  if (!schedule.windowDays.some(day => day.date === state.selectedDate)) {
    state.selectedDate = schedule.windowDays[0].date;
  }
  state.calendarMonth = state.selectedDate.slice(0, 7);
  state.filterStudentId = null;
  state.workbenchData = schedule.workbench || null;
  state.analyticsData = normalizeAnalyticsDataset(schedule.analytics) || (state.analyticsData?.isDemo ? null : state.analyticsData);
  dom.timelineKey = "";
}

function enterGuestTeacherMode() {
  if (state.unlocking || state.unlocked) return;
  state.unlockGeneration++;
  state.bridgeConfig = defaultBridgeConfig();
  favorites.clear();
  for (const [key] of layerOptions) state[key] = key !== "favoritesOnly";
  const emptySchedule = buildEmptyGuestSchedule();
  state.activeStage = "workbench";
  applyUnlockedSchedule(emptySchedule, null, null, false);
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
      htmlEl("div", { class: "unlock-teacher-sep", "aria-hidden": "true" }, [
        htmlEl("span", { text: "多教师本地工作台" }),
      ]),
      htmlEl("button", {
        type: "button",
        class: "unlock-teacher-btn",
        onClick: () => enterGuestTeacherMode(),
      }, [createIconSvg("workbench", 16), htmlEl("span", { text: "其他教师接入自己的工作台" })]),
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
  const zonePositions = { A: [286, 860], B: [568, 1584], C: [694, 880], D: [926, 980], E: [490, 325] };
  for (const [zone, [x, y]] of Object.entries(zonePositions)) {
    gLandmarks.appendChild(svgEl("circle", { class: "fp-zone-disc", cx: x, cy: y, r: 18 }));
    gLandmarks.appendChild(svgEl("text", {
      class: "fp-zone-label", x, y, "data-base-px": "9",
    }, zone));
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

function bindNavLongPressReorder(container, storageKey, axis = "y", onOrderChanged = null) {
  let holdTimer = null;
  let dragging = null;
  let startX = 0;
  let startY = 0;
  let initialOrder = "";
  let suppressClick = false;

  const clearHold = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  container.addEventListener("click", (ev) => {
    if (suppressClick) {
      ev.preventDefault();
      ev.stopPropagation();
      suppressClick = false;
    }
  }, true);

  container.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    const btn = ev.target.closest("[data-nav-id]");
    if (!btn || !container.contains(btn)) return;
    startX = ev.clientX;
    startY = ev.clientY;
    const pointerId = ev.pointerId;
    clearHold();
    holdTimer = setTimeout(() => {
      holdTimer = null;
      dragging = btn;
      suppressClick = true;
      initialOrder = [...container.querySelectorAll("[data-nav-id]")].map(n => n.dataset.navId).join("|");
      btn.classList.add("is-dragging");
      container.closest(".app-rail, .mobile-nav")?.classList.add("is-reordering");
      try { container.setPointerCapture(pointerId); } catch { /* ignore */ }
      try { navigator.vibrate?.(12); } catch { /* ignore */ }
    }, 340);
  });

  container.addEventListener("pointermove", (ev) => {
    if (!dragging) {
      if (holdTimer && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 7) {
        clearHold();
      }
      return;
    }
    ev.preventDefault();
    const siblings = [...container.querySelectorAll("[data-nav-id]")].filter(n => n !== dragging);
    const coord = axis === "y" ? ev.clientY : ev.clientX;
    let insertBeforeNode = null;
    for (const sib of siblings) {
      const r = sib.getBoundingClientRect();
      const mid = axis === "y" ? r.top + r.height / 2 : r.left + r.width / 2;
      if (coord < mid) {
        insertBeforeNode = sib;
        break;
      }
    }
    if (insertBeforeNode) container.insertBefore(dragging, insertBeforeNode);
    else container.appendChild(dragging);
    onOrderChanged?.(false);
  });

  const finishDrag = () => {
    clearHold();
    if (!dragging) return;
    const btn = dragging;
    dragging = null;
    setTimeout(() => { suppressClick = false; }, 100);
    btn.classList.remove("is-dragging");
    container.closest(".app-rail, .mobile-nav")?.classList.remove("is-reordering");
    const nextOrder = [...container.querySelectorAll("[data-nav-id]")].map(n => n.dataset.navId);
    saveNavOrder(storageKey, nextOrder);
    onOrderChanged?.(nextOrder.join("|") !== initialOrder);
  };

  container.addEventListener("pointerup", finishDrag);
  container.addEventListener("pointercancel", finishDrag);

  container.addEventListener("keydown", (ev) => {
    if (!ev.altKey) return;
    const prevKeys = axis === "y" ? ["ArrowUp"] : ["ArrowLeft"];
    const nextKeys = axis === "y" ? ["ArrowDown"] : ["ArrowRight"];
    if (!prevKeys.includes(ev.key) && !nextKeys.includes(ev.key)) return;
    const btn = ev.target.closest("[data-nav-id]");
    if (!btn || !container.contains(btn)) return;
    ev.preventDefault();
    const items = [...container.querySelectorAll("[data-nav-id]")];
    const idx = items.indexOf(btn);
    if (prevKeys.includes(ev.key) && idx > 0) {
      container.insertBefore(btn, items[idx - 1]);
    } else if (nextKeys.includes(ev.key) && idx < items.length - 1) {
      container.insertBefore(items[idx + 1], btn);
    } else {
      return;
    }
    btn.focus();
    const nextOrder = [...container.querySelectorAll("[data-nav-id]")].map(n => n.dataset.navId);
    saveNavOrder(storageKey, nextOrder);
    onOrderChanged?.(true);
  });
}

function wrapRailIcon(node) {
  return htmlEl("span", { class: "rail-icon-core", "aria-hidden": "true" }, [node]);
}

function createDesktopRail() {
  const scheduleBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "schedule",
    "data-nav-id": "schedule",
    "data-tooltip": "当日课表（长按可调顺序）",
    "aria-label": "课表",
    title: "课表（长按拖动可调整顺序）",
    onClick: () => showSchedule(),
  }, [wrapRailIcon(createIconSvg("schedule", 18))]);

  const timelineBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "timeline",
    "data-nav-id": "timeline",
    "data-tooltip": "课表时间轴",
    "aria-label": "课表时间轴",
    title: "课表时间轴（日/周/月）",
    onClick: showTimeline,
  }, [wrapRailIcon(createIconSvg("timeline", 18))]);

  const workbenchBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "workbench",
    "data-nav-id": "workbench",
    "data-tooltip": "工作台任务",
    "aria-label": "工作台任务",
    title: "工作台任务与一键 Run",
    onClick: () => showWorkbench(),
  }, [wrapRailIcon(createIconSvg("workbench", 18))]);

  const analyticsBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "analytics",
    "data-nav-id": "analytics",
    "data-tooltip": "学生学情统计",
    "aria-label": "学生学情",
    title: "学生学情可视化统计",
    onClick: () => showAnalytics(),
  }, [wrapRailIcon(createIconSvg("analytics", 18))]);

  const favoritesBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "favorites",
    "data-nav-id": "favorites",
    "data-tooltip": "收藏教室",
    "aria-label": "收藏教室",
    title: "收藏教室",
    onClick: showFavorites,
  }, [wrapRailIcon(htmlEl("span", { class: "rail-star-glyph", text: "☆" }))]);

  const searchBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "search",
    "data-nav-id": "search",
    "data-tooltip": "全局搜索",
    "aria-label": "全局搜索",
    title: "搜索学生、课程或房号",
    onClick: () => openSearch(),
  }, [wrapRailIcon(createIconSvg("search", 18))]);

  const refreshBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "refresh",
    "data-tooltip": "刷新同步",
    "aria-label": "刷新课表与闲忙",
    title: "刷新课表与教室闲忙",
    onClick: () => manualRefresh(),
  }, [createIconSvg("refresh", 17)]);

  const exportBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "export",
    "data-tooltip": "下载月课表 PDF",
    "aria-label": "下载本月课表 PDF",
    title: "下载本月课表 PDF",
    onClick: () => handleExportMonth(),
  }, [createIconSvg("download", 17)]);

  const lockLabel = state.guestMode ? "退出教师模式" : "锁定";
  const lockBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn is-lock",
    "data-rail-id": "lock",
    "data-tooltip": lockLabel,
    "aria-label": "锁定应用",
    title: lockLabel,
    onClick: () => lockApp(true),
  }, [createIconSvg("lock", 17)]);

  const navMap = {
    schedule: scheduleBtn,
    timeline: timelineBtn,
    workbench: workbenchBtn,
    analytics: analyticsBtn,
    favorites: favoritesBtn,
    search: searchBtn,
  };
  const activePill = htmlEl("div", { class: "rail-active-pill", "aria-hidden": "true" });
  const orderedBtns = loadNavOrder(RAIL_ORDER_KEY, DEFAULT_RAIL_ORDER).map(id => navMap[id]).filter(Boolean);
  const navGroup = htmlEl("div", { class: "rail-group rail-nav-group" }, [activePill, ...orderedBtns]);

  bindNavLongPressReorder(navGroup, RAIL_ORDER_KEY, "y", (committed) => {
    syncRailActivePill();
    if (committed) showToast("已保存侧边栏顺序", false, 1600);
  });

  const rail = htmlEl("nav", { class: "app-rail", "aria-label": "主导航栏" }, [
    htmlEl("div", { class: "rail-brand", title: "苏悦 12F", "aria-hidden": "true" }, [
      createIconSvg("compass", 20),
    ]),
    htmlEl("div", { class: "rail-divider", "aria-hidden": "true" }),
    navGroup,
    htmlEl("div", { class: "rail-spacer", "aria-hidden": "true" }),
    htmlEl("div", { class: "rail-divider", "aria-hidden": "true" }),
    htmlEl("div", { class: "rail-group rail-util-group" }, [refreshBtn, exportBtn, lockBtn]),
  ]);

  return {
    rail,
    navGroup,
    activePill,
    buttons: {
      schedule: scheduleBtn,
      timeline: timelineBtn,
      workbench: workbenchBtn,
      analytics: analyticsBtn,
      favorites: favoritesBtn,
      search: searchBtn,
      refresh: refreshBtn,
    },
  };
}

function syncRailActivePill() {
  if (!dom.railNavGroup || !dom.railActivePill) return;
  const activeBtn = dom.railNavGroup.querySelector(".rail-btn.is-active");
  if (!activeBtn) {
    dom.railActivePill.style.setProperty("--pill-opacity", "0");
    return;
  }
  const items = [...dom.railNavGroup.querySelectorAll(".rail-btn")];
  const idx = items.indexOf(activeBtn);
  const offset = activeBtn.offsetTop > 0 ? activeBtn.offsetTop - 2 : Math.max(0, idx) * 50;
  dom.railActivePill.style.setProperty("--pill-opacity", "1");
  dom.railActivePill.style.setProperty("--pill-y", `${offset}px`);
}

function syncDesktopOnlyDom() {
  if (desktopLayout.matches && !dom.appRail) {
    const created = createDesktopRail();
    dom.appRail = created.rail;
    dom.railNavGroup = created.navGroup;
    dom.railActivePill = created.activePill;
    dom.railButtons = created.buttons;
    dom.shellEl.insertBefore(dom.appRail, dom.sidePanel);
  } else if (!desktopLayout.matches && dom.appRail) {
    dom.appRail.remove();
    dom.appRail = null;
    dom.railNavGroup = null;
    dom.railActivePill = null;
    dom.railButtons = null;
  }
}

function updateNavigation() {
  const stage = state.activeStage;
  const timeline = !stage && state.timelineOpen;
  const showMap = !stage && !timeline && !desktopLayout.matches && state.mobileMapOpen;
  const showStars = !stage && !timeline && state.subView === "favorites";
  const workbenchActive = stage === "workbench";
  const analyticsActive = stage === "analytics";
  const scheduleActive = !stage && !timeline && !showMap && !showStars;

  dom.shellEl.dataset.timeline = String(timeline);
  dom.shellEl.dataset.stage = stage || "";
  dom.timeline.hidden = !timeline;
  dom.workbenchStage.hidden = !workbenchActive;
  dom.analyticsStage.hidden = !analyticsActive;
  dom.workspaceStage.inert = Boolean(stage) || timeline || (!desktopLayout.matches && !showMap);
  dom.sidePanel.inert = Boolean(stage) || timeline || showMap;
  dom.mapResetBtn.textContent = desktopLayout.matches ? "复位" : "全图";

  dom.mobileMapBtn.setAttribute("aria-pressed", String(showMap));
  dom.mobileScheduleBtn.setAttribute("aria-pressed", String(scheduleActive));
  dom.mobileTimelineBtn.setAttribute("aria-pressed", String(timeline));
  dom.mobileWorkbenchBtn.setAttribute("aria-pressed", String(workbenchActive));
  dom.mobileAnalyticsBtn.setAttribute("aria-pressed", String(analyticsActive));
  dom.mobileFavoritesBtn.setAttribute("aria-pressed", String(!showMap && showStars));

  if (!dom.railButtons) return;
  const { refresh } = dom.railButtons;
  const activeStates = {
    schedule: scheduleActive,
    timeline,
    workbench: workbenchActive,
    analytics: analyticsActive,
    favorites: showStars,
  };
  for (const [name, active] of Object.entries(activeStates)) {
    dom.railButtons[name].classList.toggle("is-active", active);
    dom.railButtons[name].setAttribute("aria-pressed", String(active));
  }
  syncRailActivePill();
  refresh.classList.toggle("is-spinning", Boolean(state.refreshing));
  refresh.title = state.updateAvailable
    ? "发现新版本，点击刷新"
    : `刷新课表（更新于 ${formatUpdatedShort()}）`;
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

  // 5. Toast / Active Student Filter Bar
  const panelToastWrap = htmlEl("div", { class: "panel-toast-wrap" });
  const routeAlertWrap = htmlEl("div", { class: "route-alert-wrap" });

  // 6. Scrollable Content Stage
  const panelStage = htmlEl("div", { class: "panel-stage" });

  const sidePanel = htmlEl("aside", { class: "side-panel", "aria-label": "课表与教室导航" }, [
    topbar,
    monthPopover,
    weekStripWrap,
    routeAlertWrap,
    panelToastWrap,
    panelStage,
  ]);

  const mobileScheduleBtn = htmlEl("button", {
    type: "button", "data-nav-id": "schedule", onClick: showSchedule,
  }, [createIconSvg("schedule", 16), "课表"]);
  const mobileTimelineBtn = htmlEl("button", {
    type: "button", "data-nav-id": "timeline", "aria-label": "时间轴", onClick: showTimeline,
  }, [createIconSvg("timeline", 16), "时间轴"]);
  const mobileMapBtn = htmlEl("button", {
    type: "button", "data-nav-id": "map", "aria-label": "打开 12F 平面图", onClick: openMobileMap,
  }, [createIconSvg("map", 16), "地图"]);
  const mobileWorkbenchBtn = htmlEl("button", {
    type: "button", "data-nav-id": "workbench", "aria-label": "工作台任务", onClick: () => showWorkbench(),
  }, [createIconSvg("workbench", 16), "工作台"]);
  const mobileAnalyticsBtn = htmlEl("button", {
    type: "button", "data-nav-id": "analytics", "aria-label": "学生学情", onClick: () => showAnalytics(),
  }, [createIconSvg("analytics", 16), "学情"]);
  const mobileFavoritesBtn = htmlEl("button", {
    type: "button", "data-nav-id": "favorites", "aria-label": "收藏教室", onClick: showFavorites,
  }, [htmlEl("span", { class: "nav-star", "aria-hidden": "true", text: "☆" }), "收藏"]);
  const mobileBtnMap = {
    schedule: mobileScheduleBtn,
    timeline: mobileTimelineBtn,
    map: mobileMapBtn,
    workbench: mobileWorkbenchBtn,
    analytics: mobileAnalyticsBtn,
    favorites: mobileFavoritesBtn,
  };
  const orderedMobileBtns = loadNavOrder(MOBILE_ORDER_KEY, DEFAULT_MOBILE_ORDER).map(id => mobileBtnMap[id]).filter(Boolean);
  const mobileNav = htmlEl("nav", { class: "mobile-nav", "aria-label": "主导航栏" }, orderedMobileBtns);
  bindNavLongPressReorder(mobileNav, MOBILE_ORDER_KEY, "x", (committed) => {
    if (committed) showToast("已保存底部导航顺序", false, 1600);
  });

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
      if (desktopLayout.matches) setMapTransform(1, 0, 0, true);
      else openMobileMap();
    },
  });
  const mapOptionsBtn = htmlEl("button", {
    type: "button",
    class: "map-island-btn",
    text: "显示",
    "aria-expanded": "false",
    "data-action": "map-options-toggle",
    onClick: (ev) => {
      ev.stopPropagation();
      state.mapOptionsOpen = !state.mapOptionsOpen;
      renderMapOptionsPopover();
    },
  });
  const zoomButton = (label, text, factor) => htmlEl("button", {
    type: "button", class: "map-island-btn map-zoom-btn", "aria-label": label, text,
    onClick: () => setMapTransform(state.scale * factor, state.tx, state.ty, true),
  });
  const mapIslandWrap = htmlEl("div", { class: "map-island-wrap" }, [
    mapOptionsPopover,
    htmlEl("div", { class: "map-controls" }, [
      htmlEl("div", { class: "map-island" }, [
        zoomButton("缩小地图", "−", 0.8), mapResetBtn, zoomButton("放大地图", "+", 1.25),
      ]),
      htmlEl("div", { class: "map-island" }, [mapOptionsBtn]),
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
    buildMapLegend(),
    mobileSheet,
  ]);

  const occupancy = createOccupancyChart();
  const workspaceStage = htmlEl("div", { class: "workspace-stage" }, [mapStage, occupancy.card]);

  // Popover Menu (⋯)
  const moreMenu = htmlEl("div", { class: "more-menu", role: "menu", hidden: true });

  const timeline = htmlEl("main", { class: "timeline", hidden: true, "aria-label": "课表时间轴" });
  const workbenchStage = htmlEl("main", { class: "workbench-stage", hidden: true, "aria-label": "工作台任务" });
  const analyticsStage = htmlEl("main", { class: "analytics-stage", hidden: true, "aria-label": "学生学情统计" });
  const timelineToast = htmlEl("div", { class: "timeline-toast", role: "status" });
  const shellEl = htmlEl("div", {
    class: "app-shell",
    "data-mobile-map": String(state.mobileMapOpen),
  }, [sidePanel, mobileNav, workspaceStage, timeline, workbenchStage, analyticsStage, timelineToast, moreMenu]);

  appRoot.appendChild(shellEl);

  dom = {
    shellEl,
    appRail: null,
    railNavGroup: null,
    railActivePill: null,
    railButtons: null,
    sidePanel,
    monthTrigger,
    monthLabel,
    todayPill,
    studentFilterSlot,
    moreBtn,
    monthPopover,
    monthPopoverLabel,
    monthPrevBtn,
    monthNextBtn,
    monthGrid,
    weekStripWrap,
    weekStrip,
    panelToastWrap,
    routeAlertWrap,
    panelStage,
    mobileNav,
    mobileScheduleBtn,
    mobileTimelineBtn,
    mobileWorkbenchBtn,
    mobileAnalyticsBtn,
    timeline,
    workbenchStage,
    analyticsStage,
    timelineToast,
    mobileMapBtn,
    mobileFavoritesBtn,
    occupancy,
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
      if (!desktopLayout.matches && state.mobileMapOpen && !sheetSpring.dragging && !sheetSpring.rafId) {
        syncMobileSheetPosition(false);
      }
    });
    mapResizeObserver.observe(mapViewport);
    mapResizeObserver.observe(onlineIsland);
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
    }, [htmlEl("span", { text: "下载本月课表" }), htmlEl("span", { class: "more-menu-meta", text: "PDF" })]),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); openSetupModal(); },
    }, [htmlEl("span", { text: "工作台与数据源" }), htmlEl("span", { class: "more-menu-meta", text: "本地" })]),
    htmlEl("div", { class: "more-menu-sep" }),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item is-danger",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); lockApp(true); },
    }, [htmlEl("span", { text: state.guestMode ? "退出教师模式" : "锁定" })]),
  ];
  dom.moreMenu.replaceChildren(...menuItems.filter(Boolean));
}

// ===== Navigation & State Transitions =====

function showTimeline() {
  stopSheetSpring();
  state.activeStage = null;
  state.timelineOpen = true;
  state.mobileMapOpen = state.mapOptionsOpen = state.monthOpen = false;
  state.subView = state.roomOpenedFrom = null;
  state.selectedLessonUid = state.previewRouteUid = state.selectedRoomId = null;
  updateUI();
}

function showWorkbench(focusStudent = null) {
  stopSheetSpring();
  state.activeStage = "workbench";
  state.timelineOpen = false;
  state.mobileMapOpen = state.mapOptionsOpen = state.monthOpen = false;
  state.subView = state.roomOpenedFrom = null;
  if (desktopLayout.matches && !state.bridgeInfo.authenticated && state.bridgeConfig.token && navigator.onLine) void probeAndSyncLocalBridge(false);
  if (focusStudent) {
    state.workbenchUi.sectionTab = "students";
  }
  dom.workbenchKey = "";
  updateUI();
}

function showAnalytics(focusStudent = null) {
  stopSheetSpring();
  state.activeStage = "analytics";
  state.timelineOpen = false;
  state.mobileMapOpen = state.mapOptionsOpen = state.monthOpen = false;
  state.subView = state.roomOpenedFrom = null;
  if (focusStudent) {
    state.analyticsUi.classFilter = "ALL";
    state.analyticsUi.searchText = "";
    state.analyticsUi.selectedStudent = focusStudent;
  }
  dom.analyticsKey = "";
  updateUI();
}

let bridgeRequest;
function probeAndSyncLocalBridge(forceRefresh = false) {
  const cfg = state.bridgeConfig;
  if (bridgeRequest?.cfg === cfg && (!forceRefresh || bridgeRequest.forceRefresh)) return bridgeRequest.promise;
  const request = { cfg, forceRefresh };
  bridgeRequest = request;
  request.promise = readBridge(request).finally(() => {
    if (bridgeRequest === request) bridgeRequest = null;
  });
  return request.promise;
}

async function readBridge(request) {
  const { forceRefresh } = request;
  const cfg = state.bridgeConfig || defaultBridgeConfig();
  if (!state.unlocked || !cfg.token || !Number.isInteger(cfg.port) || cfg.port < 1024 || cfg.port > 65535) return false;
  const current = () => state.unlocked && state.bridgeConfig === cfg && bridgeRequest === request;
  const health = await probeLocalBridge(cfg.port, cfg.token);
  if (!current()) return false;
  if (!health.reachable) {
    state.bridgeInfo = { reachable: false, authenticated: false, botName: cfg.botName, orcaAgents: [] };
    if (state.activeStage) updateUI();
    return false;
  }
  if ((health.mode === "owner") === state.guestMode) return false;
  const resp = await fetchBridgeState(cfg.port, cfg.token, forceRefresh);
  if (!current()) return false;
  if (!resp.ok) {
    state.bridgeInfo = {
      reachable: true,
      authenticated: false,
      orcaInstalled: health.orcaInstalled,
      orcaBotReady: health.orcaBotReady,
      studentRootExists: health.studentRootExists,
      botName: cfg.botName,
      orcaAgents: [],
    };
    if (state.activeStage) updateUI();
    return false;
  }
  state.bridgeInfo = {
    reachable: true,
    authenticated: true,
    orcaInstalled: health.orcaInstalled,
    orcaBotReady: health.orcaBotReady,
    studentRootExists: health.studentRootExists,
    botName: cfg.botName || "白费劲",
    orcaAgents: Array.isArray(resp.orcaAgents) ? resp.orcaAgents : [],
  };
  if (Array.isArray(resp.folderNames) || resp.whiteboardByStudent) {
    state.localFolderScan = {
      folderNames: resp.folderNames || [],
      whiteboardByStudent: resp.whiteboardByStudent || {},
    };
  }
  try { importGuestSchedule(resp.schedule); } catch { return false; }
  if (resp.analytics) {
    const norm = normalizeAnalyticsDataset(resp.analytics, health.mode === "owner" ? null : resp.folderNames);
    if (norm) {
      norm.sourceLabel = "本机学情台账";
      if (state.guestMode) state.workbenchData = resp.schedule?.workbench || null;
      state.analyticsData = norm;
    }
  }
  if (resp.workbench) {
    state.workbenchData = resp.workbench;
  }
  dom.workbenchKey = "";
  dom.analyticsKey = "";
  if (state.unlocked && dom.shellEl) updateUI();
  return true;
}

async function handleRefreshBridge() {
  const ui = state.workbenchUi;
  state.workbenchUi.refreshing = true;
  dom.workbenchKey = "";
  if (state.activeStage === "workbench") updateUI();
  const ok = await probeAndSyncLocalBridge(true);
  if (ui !== state.workbenchUi) return;
  state.workbenchUi.refreshing = false;
  dom.workbenchKey = "";
  if (state.unlocked && dom.shellEl) updateUI();
  if (ok) showToast("已同步本机工作台与学情状态", false, 2200);
  else showToast("扫描未完成，已保留上次数据。请检查本机服务和工作台登录状态。", true, 3800);
}

function startOrcaStatusPolling() {
  if (orcaPollTimer) clearInterval(orcaPollTimer);
  let rounds = 0;
  orcaPollTimer = setInterval(async () => {
    rounds += 1;
    await probeAndSyncLocalBridge(false);
    const working = (state.bridgeInfo.orcaAgents || []).some(a => a.state === "working");
    if ((!working && rounds >= 3) || rounds >= 24) {
      clearInterval(orcaPollTimer);
      orcaPollTimer = null;
    }
  }, 5000);
}

async function handleRunOrca({ preset, teacherNote, copyOnly }) {
  const nowYmd = getBjtParts().ymd;
  const wb = getEffectiveWorkbench(nowYmd);
  const prompt = buildOrcaRunPrompt({
    preset,
    wb,
    selectedKeys: state.workbenchUi.selectedKeys,
    teacherNote,
    nowYmd,
  });

  if (!prompt) return showToast("请先勾选仍待处理的任务", true);
  if (!copyOnly && (!wb || wb.isDemo || state.workbenchUi.running)) return;
  if (copyOnly) {
    try {
      await navigator.clipboard.writeText(prompt);
      showToast("已复制发给白费劲的工作台指令", false, 2400);
    } catch {
      showToast("浏览器未授权剪贴板写入", true, 2400);
    }
    return;
  }

  if (!state.bridgeConfig?.token || !state.bridgeInfo.authenticated) {
    openSetupModal();
    return;
  }
  state.workbenchUi.running = true;
  dom.workbenchKey = "";
  updateUI();
  const cfg = state.bridgeConfig || defaultBridgeConfig();
  const res = await triggerBridgeOrcaRun({
    port: cfg.port,
    token: cfg.token,
    botName: cfg.botName || "白费劲",
    prompt,
    preset,
  });
  if (!state.unlocked || cfg !== state.bridgeConfig) return;
  state.workbenchUi.running = false;
  dom.workbenchKey = "";

  if (res.ok) {
    state.workbenchUi.lastRunReceipt = res.message || `已打开 Orca「${cfg.botName || "白费劲"}」并投递任务`;
    showToast(state.workbenchUi.lastRunReceipt, false, 3200);
    startOrcaStatusPolling();
    updateUI();
    return;
  }

  state.workbenchUi.lastRunReceipt = res.message || "未收到投递确认，请在 Orca 核对任务状态后再试。";
  showToast(state.workbenchUi.lastRunReceipt, false, 4200);
  updateUI();
}

function getEffectiveAnalytics(nowYmd) {
  if (state.analyticsData) return state.analyticsData;
  if (state.schedule?.students?.length) {
    return buildScheduleFallbackAnalytics(state.schedule, nowYmd);
  }
  return null;
}

function getEffectiveWorkbench(nowYmd) {
  return buildWorkbenchFromSources({
    workbench: state.workbenchData,
    analytics: getEffectiveAnalytics(nowYmd),
    schedule: state.schedule,
    nowYmd,
    localFolderScan: state.localFolderScan,
  });
}

function loadDemoDatasets() {
  const nowYmd = getBjtParts().ymd;
  state.analyticsData = createDemoAnalyticsDataset();
  state.workbenchData = createDemoWorkbenchDataset(nowYmd);
  dom.workbenchKey = "";
  dom.analyticsKey = "";
  updateUI();
  dom.workbenchStage.querySelector(".wb-scroll")?.scrollTo(0, 0);
}

function openSetupModal() {
  const nowYmd = getBjtParts().ymd;
  const generation = state.unlockGeneration;
  openTeacherSetupDialog({
    appRoot,
    el: htmlEl,
    icon: createIconSvg,
    bridgeConfig: state.bridgeConfig || defaultBridgeConfig(),
    bridgeInfo: state.bridgeInfo,
    localFolderScan: state.localFolderScan,
    guestMode: state.guestMode,
    nowYmd,
    onConnectBridge: async (nextCfg) => {
      if (!state.unlocked || state.unlockGeneration !== generation) return;
      if (!state.guestMode && state.schedule.localBridge) {
        nextCfg = { ...state.schedule.localBridge, botName: "白费劲" };
      }
      state.bridgeInfo = { reachable: false, authenticated: false, orcaAgents: [] };
      state.bridgeConfig = nextCfg;

      const ok = await probeAndSyncLocalBridge(false);
      if (ok) showToast("已连接本机工作台桥接服务", false, 2400);
      return ok;
    },
    onDirectoryLoaded: (scan) => {
      if (!state.unlocked || state.unlockGeneration !== generation) return;
      state.localFolderScan = {
        folderNames: scan.folderNames,
        whiteboardByStudent: scan.whiteboardByStudent,
      };
      importGuestSchedule(scan.schedule);
      if (scan.analytics) {
        scan.analytics.sourceLabel = `本地目录 (${scan.folderNames.length} 个学生文件夹)`;
        state.analyticsData = scan.analytics;
        state.workbenchData = null;
      } else if (scan.folderNames.length && state.analyticsData) {
        state.analyticsData = normalizeAnalyticsDataset(state.analyticsData, scan.folderNames);
        state.workbenchData = null;
      }
      dom.workbenchKey = "";
      dom.analyticsKey = "";
      showToast(`已读取本地目录（识别 ${scan.folderNames.length} 个学生子目录）`, false, 2600);
      updateUI();
    },
    onFileLoaded: ({ analytics, schedule, fileName }) => {
      if (!state.unlocked || state.unlockGeneration !== generation) return;
      importGuestSchedule(schedule);
      if (analytics) {
        analytics.sourceLabel = `本地文件 (${fileName})`;
        state.analyticsData = analytics;
        state.workbenchData = schedule?.workbench || null;
      }
      dom.workbenchKey = "";
      dom.analyticsKey = "";
      showToast(`已导入 ${fileName}`, false, 2400);
      updateUI();
    },
    onLoadDemo: loadDemoDatasets,
  });
}

function displayWorkbench(now) {
  const wb = getEffectiveWorkbench(now.ymd);
  const top = dom.workbenchStage.querySelector(".wb-scroll")?.scrollTop || 0;
  renderWorkbenchView(dom.workbenchStage, {
    el: htmlEl,
    icon: createIconSvg,
    wb,
    bridgeInfo: state.bridgeInfo,
    viewState: state.workbenchUi,
    nowYmd: now.ymd,
    onUpdateState: (patch) => {
      Object.assign(state.workbenchUi, patch);
      updateUI();
    },
    onRunOrca: handleRunOrca,
    onRefreshBridge: handleRefreshBridge,
    onOpenSetup: openSetupModal,
    onLoadDemo: loadDemoDatasets,
    onOpenStudentAnalytics: (studentName) => showAnalytics(studentName),
  });
  dom.workbenchStage.querySelector(".wb-scroll").scrollTop = top;
}

function displayAnalytics(now) {
  const dataset = getEffectiveAnalytics(now.ymd);
  const top = dom.analyticsStage.querySelector(".wb-scroll")?.scrollTop || 0;
  renderAnalyticsView(dom.analyticsStage, {
    el: htmlEl,
    icon: createIconSvg,
    dataset,
    viewState: state.analyticsUi,
    onUpdateState: (patch) => {
      Object.assign(state.analyticsUi, patch);
      updateUI();
    },
    onOpenSetup: openSetupModal,
    onLoadDemo: loadDemoDatasets,
    onJumpWorkbench: (student) => showWorkbench(student),
  });
  dom.analyticsStage.querySelector(".wb-scroll").scrollTop = top;
}

function displayTimeline(now) {
  const selected = state.selectedDate;
  const mode = state.timelineMode;
  const zoom = state.timelineZoom;
  const key = [selected, mode, zoom, state.filterStudentId, now.ymd, state.schedule.generatedAt].join("|");
  if (dom.timelineKey === key) {
    updateTimelineClock(dom.timeline, now);
    return;
  }
  dom.timelineKey = key;
  const ym = selected.slice(0, 7);
  const days = mode === "month" ? getMonthGridDates(ym) : mode === "week" ? getWeekDates(selected) : [selected];
  const first = state.schedule.windowDays[0].date;
  const last = state.schedule.windowDays.at(-1).date;
  renderTimeline(dom.timeline, {
    el: htmlEl, icon: createIconSvg, selected, mode, zoom, now, first, last, days,
    setZoom(nextZoom) {
      state.timelineZoom = clampTimelineZoom(nextZoom);
      dom.timelineKey = "";
      updateUI();
    },
    lessonsFor: date => getDayLessons(date, true),
    namesFor: lessonStudentNames, labelsFor: lessonMarks,
    filter: state.studentsById.get(state.filterStudentId)?.name,
    clearFilter: () => selectStudentFilter(null),
    download: handleExportMonth,
    navigate(date, nextMode, userSelected = true) {
      state.timelineMode = nextMode;
      selectDate(date, { userSelected });
    },
    step(delta) {
      let target;
      if (mode === "month") {
        const month = shiftMonthYm(ym, delta);
        const monthEnd = addDaysToYmd(shiftMonthYm(month, 1) + "-01", -1);
        target = month + selected.slice(7);
        if (target > monthEnd) target = monthEnd;
      } else {
        target = addDaysToYmd(selected, delta * (mode === "week" ? 7 : 1));
      }
      selectDate(target < first ? first : target > last ? last : target);
    },
    openLesson(lesson) {
      state.timelineOpen = false;
      selectDate(lesson.date);
      openLessonDetail(lesson.lessonUid);
    },
  });
}

function showSchedule() {
  state.activeStage = null;
  state.timelineOpen = false;
  state.mobileMapOpen = false;
  state.mapOptionsOpen = false;
  stopSheetSpring();
  state.monthOpen = false;
  state.subView = null;
  closeSubView();
}

function showFavorites() {
  state.activeStage = null;
  state.timelineOpen = false;
  stopSheetSpring();
  state.monthOpen = false;
  state.subView = "favorites";
  state.mobileMapOpen = false;
  state.mapOptionsOpen = false;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.selectedRoomId = null;
  updateUI();
}

function toggleFavorite(id) {
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  if (state.guestMode) {
    try { localStorage.setItem(GUEST_STARS_KEY, JSON.stringify([...favorites])); } catch { /* ignore */ }
  } else {
    preferences.set(id, favorites.has(id));
  }
  updateUI();
  const scope = state.mobileMapOpen ? dom.mobileSheet : dom.panelStage;
  (state.mapOptionsOpen ? dom.mapOptionsPopover : scope)
    ?.querySelector(`[data-favorite-room="${id}"]`)?.focus({ preventScroll: true });
}

function favoriteButton(room) {
  const starred = favorites.has(room.id);
  return htmlEl("button", {
    type: "button",
    class: "favorite-room-btn",
    "data-favorite-room": room.id,
    "aria-pressed": String(starred),
    "aria-label": `${starred ? "取消收藏" : "收藏"} ${room.id}`,
    text: starred ? "★" : "☆",
    onClick: () => toggleFavorite(room.id),
  });
}

function roomDirectoryRow(room, queryMin) {
  const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
  const status = { busy: "占用", free: "空闲", disabled: "停用", unknown: "暂无数据" }[av.status];
  return htmlEl("div", { class: "directory-row" }, [
    htmlEl("button", {
      type: "button", class: "directory-room",
      onClick: () => {
        state.mapOptionsOpen = false;
        openRoomDetail(room.id);
        if (state.mobileMapOpen) setMobileSheetState("expanded");
      },
    }, [
      htmlEl("strong", { text: room.id }),
      room.name ? htmlEl("span", { class: "directory-alias", text: room.name }) : null,
      htmlEl("span", { class: `directory-status is-${av.status}`, text: status }),
    ]),
    favoriteButton(room),
  ]);
}

function buildFavoritesView(nowMs) {
  const saved = roomDirectory.filter(room => favorites.has(room.id));
  const queryMin = getOccupancyMinute(nowMs);
  return htmlEl("section", { class: "stage-view favorites-view", "aria-label": "收藏教室" }, [
    htmlEl("div", { class: "favorites-heading" }, [
      htmlEl("h1", { text: "收藏教室" }), preferenceStatus(),
    ]),
    saved.length
      ? htmlEl("div", { class: "directory-list" }, saved.map(room => roomDirectoryRow(room, queryMin)))
      : htmlEl("p", { class: "empty-message", text: "在教室详情点 ☆ 收藏" }),
  ]);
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
  state.occupancyMinute = null;
  if (state.subView === "lesson") state.subView = null;
  if (state.subView !== "room") state.selectedRoomId = null;
  updateUI();
}

function jumpToToday() {
  selectDate(getBjtParts().ymd, { userSelected: false, closeMonth: true });
}

function openLessonDetail(lessonUid, { openMapOnMobile = false } = {}) {
  state.activeStage = null;
  state.timelineOpen = false;
  const lesson = state.schedule?.lessons.find((l) => l.lessonUid === lessonUid);
  if (!lesson) return;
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
  state.activeStage = null;
  state.timelineOpen = false;
  const room = getRoomById(roomId);
  if (!room) return;
  if (state.subView !== "room") {
    state.roomOpenedFrom = state.subView === "favorites" ? "favorites" : null;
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
  state.subView = state.subView === "room" ? state.roomOpenedFrom : null;
  state.roomOpenedFrom = null;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.selectedRoomId = null;
  updateUI();
}

function openMobileMap() {
  state.activeStage = null;
  state.timelineOpen = false;
  if (desktopLayout.matches) return;
  stopSheetSpring();
  state.mobileMapOpen = true;
  state.mobileSheetState = "peek";
  state.mapOptionsOpen = false;
  state.monthOpen = false;
  state.selectedRoomId = null;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  if (state.subView === "room") state.subView = state.roomOpenedFrom;
  if (state.subView === "lesson") state.subView = null;
  updateUI();
  setMapTransform(1, 0, 0);
  updateSvgBaseScale();
  updateDynamicLabelSizes();
}

function closeMobileMap() {
  state.mobileMapOpen = false;
  dom.shellEl.setAttribute("data-mobile-map", "false");
  state.mapOptionsOpen = false;
  renderMapOptionsPopover();
  updateNavigation();
  stopSheetSpring();
  dom.mobileMapBtn.focus({ preventScroll: true });
}

function selectStudentFilter(studentId) {
  state.activeStage = null;
  state.filterStudentId = studentId;
  state.subView = null;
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
      room.hasOmo = false;
    }
  }

  dom.shellEl.setAttribute("data-mobile-map", String(state.mobileMapOpen));

  syncDesktopOnlyDom();
  updateNavigation();
  if (state.activeStage === "workbench") {
    displayWorkbench(getBjtParts(nowMs));
    renderToastBar();
    return;
  }
  if (state.activeStage === "analytics") {
    displayAnalytics(getBjtParts(nowMs));
    renderToastBar();
    return;
  }
  if (state.timelineOpen) {
    displayTimeline(getBjtParts(nowMs));
    renderToastBar();
    return;
  }
  renderCalendarChrome(nowMs);
  renderTopbarStudentSlot();
  renderToastBar();
  renderStayAlert();
  renderPanelStage(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  renderMapDynamicLayers(fullItinerary, focusInfo, nowMs);
  renderOnlineIsland(fullItinerary, focusInfo);
  renderMapOptionsPopover();
  renderOccupancyChart(nowMs);
  if (!desktopLayout.matches) {
    renderMobileSheet(fullItinerary, nowMs);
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

  const first = state.schedule.windowDays[0].date;
  const last = state.schedule.windowDays.at(-1).date;
  dom.monthPrevBtn.disabled = activeMonth <= first.slice(0, 7);
  dom.monthNextBtn.disabled = activeMonth >= last.slice(0, 7);
  const makeDayBtn = (dateYmd, showWeekday, isOutside = false) => {
    const unavailable = dateYmd < first || dateYmd > last;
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
      disabled: unavailable,
      "data-today": String(isToday),
      "data-empty": String(counts.total === 0),
      "data-outside-month": String(isOutside),
      "aria-pressed": String(isSelected),
      "aria-current": isToday ? "date" : null,
      "aria-label": unavailable ? `${mm}月${dd}日，未同步` : `${mm}月${dd}日 周${wdNames[wdIdx]}，${counts.total}节课${isToday ? "，今天" : ""}`,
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

function renderTopbarStudentSlot() {
  if (!dom.studentFilterSlot) return;
  if (state.filterStudentId) {
    const st = state.studentsById.get(state.filterStudentId);
    const label = st?.name || "学生";
    const chip = htmlEl("div", { class: "topbar-student-chip is-active" }, [
      htmlEl("button", {
        type: "button",
        class: "topbar-student-name",
        "aria-label": `已筛选学生 ${label}，点击切换`,
        text: label,
        onClick: () => {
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
  dom.timelineToast.textContent = (state.timelineOpen || state.activeStage) ? state.toastMessage || "" : "";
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
  } else if (state.subView === "favorites") {
    content = buildFavoritesView(nowMs);
  } else {
    content = buildScheduleView(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  }

  dom.panelStage.replaceChildren(content);
  if (!state.subView) {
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
  const modeLabel = displayModeLabel(lesson.mode);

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
  const names = lessonStudentNames(lesson);
  const heroSubtitle = [names, nextSub].filter(Boolean).join(" · ");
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
            htmlEl("span", { class: glow === "terra" ? "hero-lesson-next is-terra tabular" : "hero-lesson-next tabular", text: glow === "terra" ? heroSubtitle : names }),
            htmlEl("span", { class: "hero-locate-cue" }, [
              createIconSvg("pin", 11),
              htmlEl("span", { text: lesson.roomId ? "定位" : "详情" }),
            ]),
          ]),
        ]),
        progress
          ? htmlEl("div", { class: "mobile-gauge-box", "aria-hidden": "true" }, [
            createCompactGaugeSvg(progress.ratio),
            htmlEl("span", { class: "mobile-gauge-pct tabular", "data-live-compact-pct": "true", text: isLive ? `${progress.pct}%` : progress.minutes >= 120 ? `${(progress.minutes / 60).toFixed(1)}h` : `${progress.minutes}分` }),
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
        htmlEl("span", { class: glow === "terra" ? "hero-lesson-next is-terra tabular" : "hero-lesson-next tabular", text: heroSubtitle }),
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

  const displayedPlan = selected || stayPlan.baseline;
  const switches = displayedPlan?.switches ?? 0;
  const summaryText = switches ? `换房 ${switches} 次` : "零换房";
  const summaryClass = switches ? "route-chain-badge is-tight" : "route-chain-badge";

  const options = stayPlan.baseline?.switches > 0
    ? stayPlan.plans.filter((plan) => plan.seq.join("|") !== stayPlan.baseline.seq.join("|")).slice(0, 3)
    : [];
  if (selected && !options.includes(selected)) options.push(selected);
  const canSwitch = !state.filterStudentId && (stayPlan.baseline?.switches > 0 || selected || state.stayExpanded);

  const headRight = [];
  if (!desktopLayout.matches) {
    headRight.push(htmlEl("button", {
      type: "button", class: "route-action-chip", text: "全图", onClick: openMobileMap,
    }));
  }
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
    }, ["比较"]));
  }

  const nodes = [];
  items.forEach((it, idx) => {
    if (idx > 0) {
      nodes.push(htmlEl("span", { class: "route-chain-sep", "aria-hidden": "true", text: "›" }));
    }
    const isLive = focusInfo.lesson?.lessonUid === it.lesson.lessonUid && ["current", "upcoming"].includes(focusInfo.kind);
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
    if (stayPlan.baseline) {
      const baseline = stayPlan.baseline;
      body.appendChild(htmlEl("button", {
        type: "button",
        class: `stay-plan-option stay-plan-baseline${selected ? "" : " is-active"}`,
        "aria-pressed": String(!selected),
        onClick: restoreStayRoute,
      }, [
        htmlEl("span", { class: "stay-plan-tag", text: `原教室安排 · 换房 ${baseline.switches} 次` }),
        htmlEl("span", { class: "stay-plan-chain", text: baseline.chain }),
      ]));
    }
    if (!options.length) body.appendChild(htmlEl("div", { class: "stay-summary-line", text: "暂无其他可用方案" }));
    for (const opt of options) {
      const isRec = opt === stayPlan.recommended;
      const active = selected === opt;
      const metrics = [`换${opt.switches}次`];
      if (opt.savingsPct > 0) metrics.push(`路程省${opt.savingsPct}%`);
      if (opt.unverifiedOmoRooms.length) metrics.push(`核设备：${opt.unverifiedOmoRooms.join("/")}`);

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
    const place = room?.id || "线上课";
    const names = lessonStudentNames(lesson);
    const marks = lessonMarks(lesson);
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
        text: h ? `间隔 ${h}h${m ? ` ${m}m` : ""}` : `间隔 ${m} 分`,
      }));
    }

    const modeLabel = displayModeLabel(lesson.mode);
    const modeClass = displayModeClass(lesson.mode);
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
      htmlEl("span", { class: "lesson-seq", text: String(item.seq), "aria-label": `第 ${item.seq} 节` }),
      htmlEl("div", { class: "lesson-main" }, [
        htmlEl("div", { class: "lesson-top-line" }, [
          htmlEl("span", { class: "lesson-title", text: lessonTitle(lesson) }),
        ]),
        htmlEl("div", { class: "lesson-sub-line" }, [
          htmlEl("span", { class: "lesson-room-label", text: place }),
          names ? htmlEl("span", { class: "lesson-students", text: names }) : null,
          room?.name ? htmlEl("span", { class: "lesson-alias", text: room.name }) : null,
        ]),
        marks ? htmlEl("span", { class: "lesson-marks", text: marks }) : null,
      ]),
      htmlEl("div", { class: "lesson-right" }, [
        htmlEl("span", { class: `mode-tag is-${modeClass}`, text: modeLabel }),
      ]),
    ]);

    list.appendChild(htmlEl("li", {
      class: prevVisible ? "lesson-item is-chained-prev" : "lesson-item",
    }, [row]));
  }
  return list;
}

function buildLessonDetailView(itinerary, { compact = false } = {}) {
  const item = state.selectedLessonUid ? itinerary.byUid.get(state.selectedLessonUid) : null;
  if (!item) {
    return htmlEl("div", { class: "detail-pane" }, [
      htmlEl("div", { class: "empty-message", text: "未选中课程" }),
    ]);
  }
  const { lesson } = item;
  const roomObj = lesson.roomId ? getRoomById(lesson.roomId) : null;
  const placeText = lesson.roomId
    ? (roomObj?.name ? `${lesson.roomId} · ${roomObj.name}` : lesson.roomId)
    : "线上课";
  const modeLabel = displayModeLabel(lesson.mode);
  const modeClass = displayModeClass(lesson.mode);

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
  if (!lesson.isGroup && lesson.studentIds.length === 1) {
    const sid = lesson.studentIds[0];
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("button", {
        type: "button",
        class: "detail-name-btn",
        "aria-label": `按学生 ${lesson.displayName} 筛选`,
        onClick: () => selectStudentFilter(sid),
      }, [htmlEl("span", { text: lesson.displayName })]),
    ]));
  } else {
    card.appendChild(htmlEl("div", { class: "detail-title-row" }, [
      htmlEl("div", { class: "detail-name-btn", text: lesson.displayName }),
    ]));
  }

  // Time + place + tags
  card.appendChild(htmlEl("div", { class: "detail-meta-strip" }, [
    htmlEl("span", { class: "detail-time-big", text: `${lesson.startTime}–${lesson.endTime}` }),
    htmlEl("span", { class: `mode-tag is-${modeClass}`, text: modeLabel }),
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
    card.appendChild(htmlEl("div", { class: "detail-members" }, lesson.studentIds.map((sid) => {
      const st = state.studentsById.get(sid);
      if (!st) return null;
      const mark = milestoneText(lesson, sid, true);
      return htmlEl("button", {
        type: "button",
        class: "detail-member-btn",
        onClick: () => selectStudentFilter(sid),
      }, [
        htmlEl("span", { text: st.name }),
        mark ? htmlEl("span", { class: "detail-member-hours", text: mark }) : null,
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
    const mark = milestoneText(lesson, lesson.studentIds[0], true);
    if (mark) extras.push(htmlEl("span", {
      class: "detail-hours-pill" + (mark.includes("末课") ? " is-final" : ""), text: mark,
    }));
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
  if (!room) return htmlEl("div", { class: "empty-message", text: "教室不存在" });

  const queryMin = getOccupancyMinute(nowMs);
  const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
  const { entries, mineIntervals, otherIntervals } = buildMergedRoomSchedule(room.id, state.selectedDate, av, fullItinerary);

  const pane = htmlEl("div", { class: "detail-pane room-detail", "data-room-detail": room.id });

  if (!compact) {
    const backLabel = state.roomOpenedFrom === "favorites" ? "‹ 返回收藏" : "‹ 返回课表";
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

  card.querySelector(".detail-title-row").appendChild(favoriteButton(room));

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
          const modeLabel = displayModeLabel(l.mode);
          const modeClass = displayModeClass(l.mode);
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
              htmlEl("span", { class: `mode-tag is-${modeClass}`, text: modeLabel }),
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
    const upcoming = state.schedule.lessons.find(l => l.date >= state.selectedDate &&
      (state.selectedDate !== state.lastKnownBjtDate || l.endMs > Date.now()) && l.studentIds.includes(st.id));
    const mark = upcoming && milestoneText(upcoming, st.id);
    ul.appendChild(htmlEl("li", {}, [
      htmlEl("button", {
        type: "button",
        class: "student-picker-btn",
        "aria-pressed": String(state.filterStudentId === st.id),
        onClick: () => selectStudentFilter(st.id),
      }, [
        htmlEl("span", { class: "student-picker-name" }, [
          htmlEl("span", { text: st.name }),
          mark ? htmlEl("span", { class: "lesson-marks", text: mark }) : null,
        ]),
        htmlEl("span", { class: "student-picker-count", text: `${counts.get(st.id) || 0} 节` }),
      ]),
    ]));
  }
  pane.appendChild(htmlEl("div", { class: "lesson-card-group" }, [ul]));
  return pane;
}

// ===== Dynamic Map Layers (63-Room Relief, Occupied Protagonist, Soft Empty, Routes) =====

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

  renderScheduleModeMap(gStates, gRoutes, gLabels, gHits, itinerary, focusInfo, nowMs);
  applyMapDisplay();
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

  const occAvailable = hasOccupancyData(state.selectedDate);
  const queryMin = getOccupancyMinute(nowMs);

  for (const room of rooms) {
    const [x, y, w, h] = room.rect;
    const summary = itinerary.roomSummaries.get(room.id);
    const matchesFilter = !filterActive || Boolean(summary?.items.some((it) => matchingUids.has(it.lesson.lessonUid)));
    const isMyScheduled = Boolean(summary) && matchesFilter;
    const isLive = room.id === liveRoomId && isMyScheduled && state.occupancyMinute === null;
    const av = occAvailable ? getRoomAvailabilityAt(room.id, state.selectedDate, queryMin) : null;

    let stateCls = null;
    let labelCls = room.roomSize === "large" ? "fp-room-label is-free-large" : "fp-room-label is-free-small";

    const isSelected = room.id === selectedRoomId;
    if (isSelected || isLive) {
      stateCls = "fp-room-live";
      labelCls = "fp-room-label is-live";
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
        "data-favorite": String(favorites.has(room.id)),
        x: x + 1.5, y: y + 1.5,
        width: Math.max(4, w - 3), height: Math.max(4, h - 3), rx: 6,
      }));
    }

    // Room ID label — always anchored cleanly at room.labelPos, never jumps!
    gLabels.appendChild(svgEl("text", {
      class: labelCls,
      "data-room-label": room.id,
      "data-favorite": String(favorites.has(room.id)),
      "data-max-label-units": w / (room.id.length * 0.74),
      "data-max-label-landscape": h / (room.id.length * 0.74),
      x: room.labelPos[0],
      y: room.labelPos[1],
      "data-base-px": desktopLayout.matches ? "10.5" : "9.5",
    }, room.id));

    if (isMyScheduled) {
      gStates.appendChild(svgEl("rect", {
        class: comparePlan ? "fp-route-room-outline is-compared" : "fp-route-room-outline",
        "data-room-id": room.id,
        "data-state": isLive ? "live" : "today",
        "data-favorite": String(favorites.has(room.id)),
        x: x + 1.5, y: y + 1.5, width: w - 3, height: h - 3, rx: 6,
      }));
    }

    if (room.name) {
      const land = isMapLandscape();
      const [lx, ly] = room.labelPos;
      gLabels.appendChild(svgEl("text", {
        class: `fp-room-alias ${labelCls}`,
        "data-favorite": String(favorites.has(room.id)),
        x: land ? lx - 15 : lx,
        y: land ? ly : ly + 15,
        "data-base-px": desktopLayout.matches ? "7.5" : "7",
      }, room.name));
    }
    if (favorites.has(room.id)) {
      gLabels.appendChild(svgEl("circle", {
        class: "fp-favorite-mark", cx: x + 8, cy: y + 8, r: 4,
      }));
    }

    // All 63 rooms are tappable on the map -> converges focus ring & opens room detail without modal!
    const hit = svgEl("rect", {
      class: "fp-hit-room",
      "data-room-id": room.id,
      "data-favorite": String(favorites.has(room.id)),
      "data-occupancy": av?.status || "unknown",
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
      if (state.mobileMapOpen) setMobileSheetState("expanded");
    });
    hit.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openRoomDetail(room.id, { fromMap: true });
        if (state.mobileMapOpen) setMobileSheetState("expanded");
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

  if (state.occupancyMinute !== null) {
    const selectedDayLessons = fullDayLessons.filter(lesson => {
      return !state.filterStudentId || lesson.studentIds.includes(state.filterStudentId);
    });
    const atTime = selectedDayLessons.find(lesson => parseHhmmToMin(lesson.endTime) > queryMin);
    defaultRouteUid = atTime?.lessonUid || null;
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

    const crossesHall = (leg.nodes.includes("286_1030") && leg.nodes.includes("694_1030"));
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

function getLargeRoomCounts(queryMin) {
  const counts = { busy: 0, free: 0, disabled: 0 };
  for (const room of largeRooms) {
    const info = getRoomOccupancyForDate(room.id, state.selectedDate);
    if (info.status === "disabled") counts.disabled++;
    if (info.status !== "free") continue;
    if (info.busy.some(([start, end]) => start <= queryMin && queryMin < end)) counts.busy++;
    else counts.free++;
  }
  return counts;
}

function createOccupancyChart() {
  const graph = svgEl("svg", {
    viewBox: "0 0 560 63", preserveAspectRatio: "none",
    "aria-hidden": "true", class: "occupancy-tiles",
  });
  const bands = [
    [8, "上午", "morning"], [12, "午间", "midday"],
    [16, "下午", "afternoon"], [19, "晚间", "evening"],
  ];
  const columns = [];
  for (let i = 0; i < AXIS_SPAN_MIN / 15; i++) {
    const minute = AXIS_START_MIN + i * 15;
    const group = svgEl("g", { class: `occupancy-column is-${bands.findLast(([hour]) => minute >= hour * 60)[2]}` });
    const tiles = [];
    for (let row = 0; row < 7; row++) {
      const tile = svgEl("rect", { x: i * 10 + 1, y: 55 - row * 9, width: 7.8, height: 6.8, rx: 1.3 });
      tiles.push(tile);
      group.appendChild(tile);
    }
    graph.appendChild(group);
    columns.push({ minute, group, tiles });
  }

  const clock = htmlEl("span");
  const needle = htmlEl("div", { class: "occupancy-needle", "aria-hidden": "true" }, [clock]);
  const scrubber = htmlEl("input", {
    type: "range", min: AXIS_START_MIN, max: AXIS_END_MIN, step: 1,
    class: "occupancy-input", "aria-label": "查看时段占用",
    onInput: (event) => selectOccupancyMinute(Number(event.currentTarget.value)),
  });
  const scrubArea = htmlEl("div", { class: "occupancy-graph" }, [graph, needle, scrubber]);
  const minuteFromPointer = event => {
    const bounds = scrubber.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    return AXIS_START_MIN + Math.round(fraction * AXIS_SPAN_MIN / 5) * 5;
  };
  scrubber.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    scrubber.focus({ preventScroll: true });
    scrubber.setPointerCapture(event.pointerId);
    selectOccupancyMinute(minuteFromPointer(event));
  });
  scrubber.addEventListener("pointermove", event => {
    if (scrubber.hasPointerCapture(event.pointerId)) selectOccupancyMinute(minuteFromPointer(event));
  });

  const stats = htmlEl("span", { class: "occupancy-stats" });
  const nowBtn = htmlEl("button", {
    type: "button", class: "occupancy-now", text: "回到现在",
    onClick: () => {
      state.previewRouteUid = null;
      jumpToToday();
    },
  });
  const card = htmlEl("section", { class: "occupancy-card", "aria-label": "分时占用" }, [
    htmlEl("div", { class: "occupancy-head" }, [
      htmlEl("h2", { text: "分时占用" }), stats,
      htmlEl("div", { class: "occupancy-bands" }, bands.map(([, label, key]) =>
        htmlEl("span", { class: `is-${key}`, text: label })
      )),
      nowBtn,
    ]),
    scrubArea,
    htmlEl("div", { class: "occupancy-axis tabular", "aria-hidden": "true" },
      [8, 10, 12, 14, 16, 18, 20, 22].map(hour => htmlEl("span", { text: `${hour.toString().padStart(2, "0")}:00` }))
    ),
  ]);
  return { card, clock, columns, lastDate: null, needle, nowBtn, scrubber, stats };
}

function selectOccupancyMinute(minute) {
  if (state.occupancyMinute === minute) return;
  state.occupancyMinute = minute;
  state.previewRouteUid = null;
  repaintOccupancy(Date.now());
}

function repaintOccupancy(nowMs) {
  const day = getDayLessons(state.selectedDate, false);
  const filtered = getDayLessons(state.selectedDate, true);
  const focus = getFocusLessonInfo(state.selectedDate, filtered, nowMs);
  const itinerary = buildDayItinerary(day, state.selectedLessonUid || focus.lesson?.lessonUid);
  renderMapDynamicLayers(itinerary, focus, nowMs);
  updateDynamicLabelSizes();
  renderOccupancyChart(nowMs);
  if (state.mapOptionsOpen && state.mapTab === "rooms") renderMapOptionsPopover();
  if (state.subView === "room" || state.subView === "favorites") {
    renderPanelStage(itinerary, filtered, focus, nowMs);
    if (state.mobileMapOpen) renderMobileSheet(itinerary, nowMs);
  }
}

function renderOccupancyChart(nowMs) {
  const chart = dom.occupancy;
  const available = hasOccupancyData();
  const queryMin = getOccupancyMinute(nowMs);
  const chartMin = Math.max(AXIS_START_MIN, Math.min(AXIS_END_MIN, queryMin));
  lastMapMinute = queryMin;
  const counts = getLargeRoomCounts(queryMin);
  const activeRooms = counts.free + counts.busy;
  chart.card.dataset.date = state.selectedDate;
  chart.scrubber.disabled = !available;
  const today = state.selectedDate === getBjtParts(nowMs).ymd;
  const dateLabel = today ? "" : `${state.selectedDate.slice(5).replace("-", "/")} · `;
  chart.stats.textContent = dateLabel + (activeRooms
    ? `大教室 · 占用 ${counts.busy}/${activeRooms} · 空 ${counts.free}`
    : "大教室暂无数据");
  chart.stats.title = available ? `启用大教室 ${activeRooms} 间，停用 ${counts.disabled} 间` : "";
  chart.nowBtn.setAttribute("aria-pressed", String(state.occupancyMinute === null && today));
  chart.scrubber.value = chartMin;
  chart.scrubber.setAttribute("aria-valuetext", `${formatDateShort(state.selectedDate)} ${formatMinToHhmm(queryMin)} · ${chart.stats.textContent}`);
  chart.needle.hidden = !available;
  const fraction = (chartMin - AXIS_START_MIN) / AXIS_SPAN_MIN;
  chart.needle.style.left = `${fraction * 100}%`;
  chart.needle.classList.toggle("at-start", fraction < 0.05);
  chart.needle.classList.toggle("at-end", fraction > 0.95);
  chart.clock.textContent = formatMinToHhmm(queryMin);

  const refreshTiles = chart.lastDate !== state.selectedDate;
  const activeColumn = Math.floor((Math.min(chartMin, AXIS_END_MIN - 1) - AXIS_START_MIN) / 15);
  for (const [index, column] of chart.columns.entries()) {
    column.group.classList.toggle("is-active", available && index === activeColumn);
    if (refreshTiles) {
      const busy = activeRooms ? getLargeRoomCounts(column.minute).busy : 0;
      const lit = busy ? Math.max(1, Math.round(7 * busy / activeRooms)) : 0;
      column.tiles.forEach((tile, row) => tile.classList.toggle("is-lit", row < lit));
    }
  }
  chart.lastDate = state.selectedDate;
}

function buildMapLegend() {
  const items = [
    ["is-busy", "占用"], ["is-large", "空大房"], ["is-small", "空小房"], ["is-live", "已选"],
  ];
  return htmlEl("div", { class: "map-legend", "aria-label": "平面图图例" }, items.map(([cls, label]) =>
    htmlEl("span", { class: "map-legend-item" }, [
      htmlEl("span", { class: `map-legend-swatch ${cls}`, "aria-hidden": "true" }), label,
    ])
  ));
}

function applyMapDisplay() {
  dom.mapStage.dataset.favoritesOnly = String(state.favoritesOnly);
  dom.mapStage.dataset.showZones = String(state.showZones);
  dom.mapStage.dataset.showAliases = String(state.showAliases);
  dom.mapStage.dataset.showDesks = String(state.showDesks);
  dom.mapStage.dataset.showRoutes = String(state.showRoutes);
}

function renderMapOptionsPopover() {
  if (!dom.mapOptionsPopover || !dom.mapOptionsBtn) return;
  dom.mapOptionsBtn.setAttribute("aria-expanded", String(state.mapOptionsOpen));
  dom.mapOptionsPopover.hidden = !state.mapOptionsOpen;
  if (!state.mapOptionsOpen) return;

  const land = isMapLandscape();
  const tabs = htmlEl("div", { class: "map-display-tabs", role: "group", "aria-label": "地图显示" },
    [["layers", "图层显示"], ["rooms", `全部 ${rooms.length} 房`]].map(([tab, label]) =>
      htmlEl("button", {
        type: "button", text: label, "aria-pressed": String(state.mapTab === tab),
        onClick: () => {
          state.mapTab = tab;
          renderMapOptionsPopover();
          dom.mapOptionsPopover.querySelector('[aria-pressed="true"]')?.focus();
        },
      })
    )
  );
  if (state.mapTab === "rooms") {
    const queryMin = getOccupancyMinute();
    const list = roomDirectory.map(room => roomDirectoryRow(room, queryMin));
    const scroll = dom.mapOptionsPopover.querySelector(".directory-list")?.scrollTop || 0;
    const directory = htmlEl("div", { class: "directory-list" }, list);
    dom.mapOptionsPopover.replaceChildren(tabs, directory);
    directory.scrollTop = scroll;
    return;
  }

  dom.mapOptionsPopover.replaceChildren(tabs, ...layerOptions.map(([key, label]) =>
    htmlEl("button", {
      type: "button", class: "map-layer-switch", role: "switch",
      "aria-checked": String(state[key]),
      onClick: event => {
        state[key] = !state[key];
        if (!state.guestMode) preferences.set(key, state[key]);
        event.currentTarget.setAttribute("aria-checked", String(state[key]));
        applyMapDisplay();
      },
    }, [label, htmlEl("span", { "aria-hidden": "true" })])
  ), htmlEl("div", { class: "map-opt-row" }, [
    htmlEl("span", { class: "map-opt-label", text: "视图方向" }),
    htmlEl("div", { class: "map-opt-group" }, [
      htmlEl("button", {
        type: "button", class: "map-opt-btn", "aria-pressed": String(land), text: "横版",
        onClick: () => setMapOrientation("landscape"),
      }),
      htmlEl("button", {
        type: "button", class: "map-opt-btn", "aria-pressed": String(!land), text: "竖版",
        onClick: () => setMapOrientation("portrait"),
      }),
    ]),
  ]), preferenceStatus());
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
  const padding = getComputedStyle(dom.mapViewport);
  const cx = vp.left - stage.left + vp.width / 2;
  const cy = vp.top - stage.top + (vp.height + parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom)) / 2;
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

function computeMobileSheetMetrics() {
  const vh = dom.mapStage.clientHeight;
  const peekH = dom.sheetHeader.offsetHeight + dom.sheetPeekBar.offsetHeight;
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
  if (!dom.mobileSheet || dom.mobileSheet.hidden || desktopLayout.matches) return;
  const m = computeMobileSheetMetrics();
  dom.mobileSheet.style.height = `${m.shellH}px`;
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

function renderMobileSheet(fullItinerary = null, nowMs = Date.now()) {
  if (!dom.mobileSheet || !state.schedule) return;
  // Full floor view needs no drawer until a room or lesson is chosen.
  dom.mobileSheet.hidden = !state.selectedLessonUid && !state.selectedRoomId;
  dom.mobileSheet.dataset.state = state.mobileSheetState;
  dom.workspaceStage.dataset.sheet = dom.mobileSheet.hidden ? "none" : state.mobileSheetState;
  dom.sheetBody.inert = state.mobileSheetState !== "expanded";
  if (dom.mobileSheet.hidden) {
    dom.sheetBody.replaceChildren();
    dom.sheetPeekBar.replaceChildren();
    return;
  }
  const itin = fullItinerary || buildDayItinerary(getDayLessons(state.selectedDate, false), state.selectedLessonUid);
  const queryMin = getOccupancyMinute(nowMs);

  let title = "苏悦 12F 平面图";
  let sub = formatDateShort(state.selectedDate);
  let bodyContent = null;

  if (state.selectedRoomId && state.subView === "room") {
    const room = getRoomById(state.selectedRoomId);
    const av = getRoomAvailabilityAt(state.selectedRoomId, state.selectedDate, queryMin);
    title = room?.name ? `${room.id} · ${room.name}` : state.selectedRoomId;
    sub = state.mobileSheetState === "expanded" ? formatDateShort(state.selectedDate) : formatRoomHeadlineStatus(av, queryMin);
    bodyContent = buildRoomDetailView(state.selectedRoomId, itin, nowMs, { compact: true });
  } else if (state.selectedLessonUid && itin.byUid.has(state.selectedLessonUid)) {
    const it = itin.byUid.get(state.selectedLessonUid);
    title = `${it.lesson.roomId || "线上课"} · ${it.lesson.startTime}–${it.lesson.endTime}`;
    sub = lessonTitle(it.lesson);
    bodyContent = buildLessonDetailView(itin, { compact: true });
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
