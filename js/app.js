/* suyue-shell-v14 */
import {
  viewBox,
  shell,
  desks,
  homeDesk,
  landmarks,
  core,
  rooms,
} from "./floorplan-data.js?v=14";
import {
  validateEnvelope,
  deriveAesKey,
  decryptSchedule,
  loadRememberedKey,
  saveRememberedKey,
  clearRememberedKey,
  createLockSync,
} from "./crypto.js?v=14";
import {
  getRoomById,
  buildDayItinerary,
  computeSingleRoute,
  computeRoomStayPlans,
} from "./routing.js?v=14";
import { exportScheduleIcs, revokeAllExportUrls } from "./ics.js?v=14";

const SVG_NS = "http://www.w3.org/2000/svg";
const DATA_URL = "./data/schedule.enc.json";
const BJT_OFFSET_MS = 8 * 3600_000;
const MIN_SCALE = 1;
const MAX_SCALE = 3.2;
const desktopLayout = window.matchMedia("(min-width: 1024px)");
const availabilityGroups = [["freeLarge", "空大"], ["freeSmall", "空小"], ["busy", "占用"], ["disabled", "停用"]];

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
  calendarMonth: null, // "YYYY-MM"
  calendarExpanded: false,
  lastSelectedDateIndex: null,
  userSelectedDate: false,
  lastKnownBjtDate: null,

  drawerState: "peek", // "peek" | "timeline" | "detail"
  drawerReturnState: "peek",
  hasCurrentAndNext: false,
  selectedLessonUid: null,
  previewRouteUid: null,
  lastSelectedRoomId: null,
  detailGroupUids: [], // lessons in the same room (or online) for horizontal switching
  expandedSignals: new Set(),

  filterStudentId: null,
  studentPickerOpen: false,
  moreMenuOpen: false,
  exportMessage: null,
  exportIsError: false,
  copyMessage: null,
  isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  usedCacheFallback: false,
  updateAvailable: false,
  refreshing: false,
  refreshFeedback: null, // null | "updated" | "latest" | "failed"

  // Classroom availability (Route A: de-identified VisionESchool occupancy)
  mapMode: "schedule", // "schedule" | "availability"
  availTimeMin: null, // null = follow current time on today, else minutes from 00:00
  availCategory: null,
  availDuration: 0,
  autoFocusMap: true,
  fitVisibleMap: false,
  availSelectedRoomId: null,
  stayPlanExpanded: false,

  // Map transform
  mapOrientation: desktopLayout.matches ? "landscape" : "portrait",
  userMapOrientation: null,
  scale: 1,
  tx: 0,
  ty: 0,
  savedPreExpandTransform: null,
  roomDetailViewport: null,
  svgBaseScale: 0.3,
};

function isMapLandscape() {
  return state.mapOrientation === "landscape";
}

function getMapViewBoxDims() {
  return isMapLandscape() ? { w: 1800, h: 1080 } : { w: 1080, h: 1800 };
}

function applyMapOrientation() {
  if (!domRefs.svg) return;
  const land = isMapLandscape();
  domRefs.svg.setAttribute("viewBox", land ? "0 0 1800 1080" : viewBox);
  const world = domRefs.svg.querySelector("#fp-world");
  if (world) {
    if (land) world.setAttribute("transform", "translate(0, 1080) rotate(-90)");
    else world.removeAttribute("transform");
  }
  if (domRefs.mapStage) {
    domRefs.mapStage.dataset.orientation = state.mapOrientation;
  }
  if (domRefs.orientBtn) {
    domRefs.orientBtn.setAttribute("aria-pressed", String(land));
    domRefs.orientBtn.setAttribute("aria-label", land ? "切换为竖版地图" : "切换为横版地图");
    domRefs.orientBtn.title = land ? "当前横版 · 点此切竖版" : "当前竖版 · 点此切横版";
    const lbl = domRefs.orientBtn.querySelector(".map-orient-label");
    if (lbl) lbl.textContent = land ? "横版" : "竖版";
  }
}

function toggleMapOrientation() {
  const next = isMapLandscape() ? "portrait" : "landscape";
  state.mapOrientation = next;
  state.userMapOrientation = next;
  state.savedPreExpandTransform = null;
  if (state.roomDetailViewport) state.roomDetailViewport.reserve = null;
  applyMapOrientation();
  updateUnlockedUI();
  requestAnimationFrame(() => {
    updateSvgBaseScale();
    setMapTransform(1, 0, 0, true);
  });
}

let tickTimer = null;
let exportFeedbackTimer = null;
let refreshFeedbackTimer = null;
let lastManualRefreshAt = 0;
let mapResizeObserver = null;
let lockSync = null;
let reducedMotionMql = null;
let drawerHandoffTimer = null;
let renderedDrawerKey = null;
let drawerReturnFocus = null;
let drawerReturnScroll = 0;
let dateFocusFrame = null;
const pulsedLessons = new Set();

const drawerSpring = {
  x: 0,
  v: 0,
  target: 0,
  startX: 0,
  rafId: null,
  lastTs: 0,
  elapsedMs: 0,
  acc: 0,
  initialized: false,
  dragging: false,
};

// ===== Beijing Time Helpers =====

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

function getMonthGridDates(monthYm) {
  const [y, m] = monthYm.split("-").map(Number);
  const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastDate = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(lastDate).padStart(2, "0")}`;
  const startMon = getMondayOfWeek(first);
  const lastUtc = new Date(Date.UTC(y, m - 1, lastDate));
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

function getWeekDates(ymd) {
  const startMon = getMondayOfWeek(ymd);
  const dates = [];
  for (let i = 0; i < 7; i++) dates.push(addDaysToYmd(startMon, i));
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

function clearRefreshFeedback() {
  if (refreshFeedbackTimer) {
    clearTimeout(refreshFeedbackTimer);
    refreshFeedbackTimer = null;
  }
  state.refreshFeedback = null;
}

function setRefreshFeedback(kind, ms = 2200) {
  clearRefreshFeedback();
  state.refreshFeedback = kind;
  if (state.unlocked) updateUnlockedUI();
  refreshFeedbackTimer = setTimeout(() => {
    refreshFeedbackTimer = null;
    state.refreshFeedback = null;
    if (state.unlocked) updateUnlockedUI();
  }, ms);
}

function formatFreshnessText() {
  if (state.updateAvailable) {
    return {
      offline: false,
      update: true,
      refreshing: false,
      failed: false,
      text: "有新版本 · 点此更新",
    };
  }
  if (state.refreshing) {
    return {
      offline: false,
      update: false,
      refreshing: true,
      failed: false,
      text: "正在刷新…",
    };
  }
  const ts = state.envelope?.updated_at || state.schedule?.generatedAt || "";
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  const shortTs = m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : "--";
  if (state.refreshFeedback === "failed") {
    return {
      offline: true,
      update: false,
      refreshing: false,
      failed: true,
      text: `刷新失败 · ${shortTs}`,
    };
  }
  if (state.refreshFeedback === "updated") {
    return {
      offline: false,
      update: false,
      refreshing: false,
      failed: false,
      text: `已更新 · ${shortTs}`,
    };
  }
  if (state.refreshFeedback === "latest") {
    return {
      offline: false,
      update: false,
      refreshing: false,
      failed: false,
      text: `已是最新 · ${shortTs}`,
    };
  }
  const offline = state.isOffline || state.usedCacheFallback;
  return {
    offline,
    update: false,
    refreshing: false,
    failed: false,
    text: offline ? `离线缓存 · ${shortTs}` : `更新于 ${shortTs}`,
  };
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
      // fall through to reload
    }
    location.reload();
    return;
  }
  if (state.refreshing) return;
  const now = Date.now();
  if (now - lastManualRefreshAt < 1200) return;
  lastManualRefreshAt = now;
  clearRefreshFeedback();
  state.refreshing = true;
  updateUnlockedUI();
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.update?.().catch(() => {});
  } catch {
    // ignore
  }
  let result = "error";
  try {
    result = await refreshCiphertextInBackground({ cacheBust: true });
  } finally {
    state.refreshing = false;
    if (!state.unlocked) return;
    if (result === "updated") {
      setRefreshFeedback("updated", 2000);
    } else if (result === "unchanged") {
      setRefreshFeedback("latest", 1800);
    } else if (result === "error") {
      setRefreshFeedback("failed", 2600);
    } else {
      updateUnlockedUI();
    }
  }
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

function formatDayAriaLabel(dateYmd, counts, isToday) {
  const [y, mm, dd] = dateYmd.split("-").map(Number);
  const wd = new Date(Date.UTC(y, mm - 1, dd)).getUTCDay();
  const labels = ["日", "一", "二", "三", "四", "五", "六"];
  const parts = [`${mm} 月 ${dd} 日`, `周${labels[wd]}`, `${counts.total} 节`];
  if (counts.offline > 0) parts.push(`线下 ${counts.offline}`);
  if (counts.online > 0) parts.push(`线上 ${counts.online}`);
  if (isToday) parts.push("今天");
  return parts.join("，");
}

function formatHours(h) {
  if (h === null || h === undefined) return "";
  return Number.isInteger(h) ? String(h) : String(Number(h.toFixed(1)));
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function bindPressFeedback(el) {
  if (!el) return el;
  const press = () => {
    if (!prefersReducedMotion() && !el.disabled) el.classList.add("is-pressed");
  };
  const release = () => {
    el.classList.remove("is-pressed");
  };
  el.addEventListener("pointerdown", press);
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  el.addEventListener("pointerleave", release);
  el.addEventListener("blur", release);
  return el;
}

// ===== SVG Element Helpers =====

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) {
      el.setAttribute(k, String(v));
    }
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

function createRingSvg(kind) {
  // 12px, 1.5px stroke: "final" = closed vermilion ring, "low" = 3/4 brown ring
  const svg = svgEl("svg", {
    class: "status-ring",
    viewBox: "0 0 12 12",
    "aria-hidden": "true",
  });
  if (kind === "final") {
    svg.appendChild(
      svgEl("circle", {
        cx: 6,
        cy: 6,
        r: 4.5,
        fill: "none",
        stroke: "var(--last)",
        "stroke-width": 1.5,
      })
    );
  } else {
    // 3/4 arc starting from top
    svg.appendChild(
      svgEl("path", {
        d: "M 6 1.5 A 4.5 4.5 0 1 1 1.5 6",
        fill: "none",
        stroke: "var(--transfer)",
        "stroke-width": 1.5,
        "stroke-linecap": "round",
      })
    );
  }
  return svg;
}

function createSignalGlyph(key) {
  // 6-8px solid circle, half circle, hollow square, diamond
  const svg = svgEl("svg", {
    width: 10,
    height: 10,
    viewBox: "0 0 10 10",
    "aria-hidden": "true",
  });
  if (key === "submitted") {
    svg.appendChild(svgEl("circle", { cx: 5, cy: 5, r: 3.5, fill: "var(--submitted)" }));
  } else if (key === "pendingMark") {
    svg.appendChild(
      svgEl("circle", {
        cx: 5,
        cy: 5,
        r: 3.5,
        fill: "none",
        stroke: "var(--pending-mark)",
        "stroke-width": 1.2,
      })
    );
    svg.appendChild(
      svgEl("path", {
        d: "M 5 1.5 A 3.5 3.5 0 0 0 5 8.5 Z",
        fill: "var(--pending-mark)",
      })
    );
  } else if (key === "pendingFeedback") {
    svg.appendChild(
      svgEl("rect", {
        x: 1.8,
        y: 1.8,
        width: 6.4,
        height: 6.4,
        rx: 1,
        fill: "none",
        stroke: "var(--pending-feedback)",
        "stroke-width": 1.4,
      })
    );
  } else if (key === "pendingMock") {
    svg.appendChild(
      svgEl("polygon", {
        points: "5,1 9,5 5,9 1,5",
        fill: "var(--mock)",
      })
    );
  }
  return svg;
}

function createIconSvg(name) {
  const svg = svgEl("svg", {
    width: 18,
    height: 18,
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
  } else if (name === "calendar") {
    svg.appendChild(svgEl("rect", { x: 3, y: 5, width: 18, height: 16, rx: 2 }));
    svg.appendChild(svgEl("line", { x1: 16, y1: 3, x2: 16, y2: 7 }));
    svg.appendChild(svgEl("line", { x1: 8, y1: 3, x2: 8, y2: 7 }));
    svg.appendChild(svgEl("line", { x1: 3, y1: 10, x2: 21, y2: 10 }));
  } else if (name === "search") {
    svg.appendChild(svgEl("circle", { cx: 10.5, cy: 10.5, r: 5.5 }));
    svg.appendChild(svgEl("path", { d: "m15 15 5 5" }));
  } else if (name === "more") {
    svg.appendChild(svgEl("circle", { cx: 5, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
    svg.appendChild(svgEl("circle", { cx: 19, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }));
  } else if (name === "close") {
    svg.appendChild(svgEl("line", { x1: 6, y1: 6, x2: 18, y2: 18 }));
    svg.appendChild(svgEl("line", { x1: 18, y1: 6, x2: 6, y2: 18 }));
  }
  return svg;
}

// ===== Data Fetching & Auth Flow =====

async function fetchEnvelope(cacheBust = false) {
  const url = cacheBust ? `${DATA_URL}?_t=${Date.now()}` : DATA_URL;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error("fetch_failed");
  }
  const obj = await res.json();
  validateEnvelope(obj);
  return obj;
}

function getLessonAlertLevel(lesson) {
  if (lesson.isFinalLesson) return "final";
  if (lesson.isGroup && Array.isArray(lesson.studentAlerts)) {
    if (lesson.studentAlerts.some((a) => a.isFinalLesson)) return "final";
    if (
      lesson.studentAlerts.some(
        (a) => a.hoursRemaining !== null && a.hoursRemaining <= 2
      )
    ) {
      return "low";
    }
    return null;
  }
  if (lesson.hoursRemaining !== null && lesson.hoursRemaining <= 2) return "low";
  return null;
}

function getTriggeredSignals(lesson) {
  const s = lesson.signals;
  const list = [];
  if (s.submitted === true) list.push({ key: "submitted", label: "已交卷" });
  if (s.pendingMark === true) list.push({ key: "pendingMark", label: "待批改" });
  if (s.pendingFeedback === true) list.push({ key: "pendingFeedback", label: "待反馈" });
  if (s.pendingMock === true) list.push({ key: "pendingMock", label: "待模考" });
  return list;
}

function lessonTitle(lesson) {
  return lesson.displayName.includes(lesson.courseShort)
    ? lesson.displayName
    : `${lesson.displayName} · ${lesson.courseShort}`;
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

function getFocusLessonInfo(date, lessons, nowMs = Date.now()) {
  if (!lessons || lessons.length === 0) {
    return { kind: "empty", lesson: null, nextLesson: null };
  }
  const todayYmd = getBjtParts(nowMs).ymd;
  if (date === todayYmd) {
    const currentIdx = lessons.findIndex((l) => l.startMs <= nowMs && nowMs < l.endMs);
    if (currentIdx !== -1) {
      return {
        kind: "current",
        lesson: lessons[currentIdx],
        nextLesson: lessons[currentIdx + 1] || null,
      };
    }
    const nextIdx = lessons.findIndex((l) => l.startMs > nowMs);
    if (nextIdx !== -1) {
      return {
        kind: "upcoming",
        lesson: lessons[nextIdx],
        nextLesson: null,
      };
    }
    return {
      kind: "ended",
      lesson: null,
      nextLesson: null,
    };
  }
  return {
    kind: "scheduled",
    lesson: lessons[0],
    nextLesson: null,
  };
}

function applyUnlockedSchedule(schedule, envelope, aesKey, preserveSelection = false) {
  // The first fetch can precede SW activation. Cache only authenticated data.
  if ("caches" in window) {
    caches.open("suyue-12f-data-v1")
      .then(cache => cache.put(new URL(DATA_URL, location.href), new Response(
        JSON.stringify(envelope), {headers: {"Content-Type": "application/json"}}
      ))).catch(() => {}); // Storage may be unavailable in private browsing.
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
    state.selectedDate = validDates.has(todayYmd)
      ? todayYmd
      : schedule.windowDays[0].date;
    state.userSelectedDate = false;
  }
  if (!preserveSelection || !state.calendarMonth) {
    state.calendarMonth = state.selectedDate.slice(0, 7);
  }

  if (state.filterStudentId && !state.studentsById.has(state.filterStudentId)) {
    state.filterStudentId = null;
  }

  if (
    state.selectedLessonUid &&
    !schedule.lessons.some((l) => l.lessonUid === state.selectedLessonUid)
  ) {
    state.selectedLessonUid = null;
    if (state.drawerState === "detail") {
      state.drawerState = "peek";
    }
  }

  startTimers();
  renderApp();
}

function stopTimers() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (exportFeedbackTimer) {
    clearTimeout(exportFeedbackTimer);
    exportFeedbackTimer = null;
  }
  if (refreshFeedbackTimer) {
    clearTimeout(refreshFeedbackTimer);
    refreshFeedbackTimer = null;
  }
  if (mapResizeObserver) {
    mapResizeObserver.disconnect();
    mapResizeObserver = null;
  }
  stopDrawerSpring();
  cancelAnimationFrame(dateFocusFrame);
  dateFocusFrame = null;
  if (drawerHandoffTimer) {
    clearTimeout(drawerHandoffTimer);
    drawerHandoffTimer = null;
  }
}

function startTimers() {
  stopTimers();
  tickTimer = setInterval(() => {
    if (!state.unlocked || document.visibilityState !== "visible") return;
    const nowBjt = getBjtParts().ymd;
    if (nowBjt !== state.lastKnownBjtDate) {
      if (!state.userSelectedDate && state.schedule.windowDays.some(d => d.date === nowBjt)) {
        state.selectedDate = nowBjt;
      }
      state.lastKnownBjtDate = nowBjt;
      refreshCiphertextInBackground();
    }
    updateUnlockedUI({ clockTick: true });
  }, 30_000);
}

async function refreshCiphertextInBackground({ cacheBust = false } = {}) {
  if (!state.unlocked || !state.aesKey) return "skipped";
  const gen = state.unlockGeneration;
  try {
    const freshEnv = await fetchEnvelope(cacheBust);
    if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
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
    applyUnlockedSchedule(schedule, freshEnv, state.aesKey, true);
    return "updated";
  } catch (err) {
    const msg = String(err && err.message ? err.message : "");
    // Distinguish schema/version mismatch (old cached SW vs new ciphertext) from real offline state
    if (msg.startsWith("invalid_")) {
      state.usedCacheFallback = false;
      state.updateAvailable = true;
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        reg?.update?.().catch(() => {});
      } catch {
        // ignore
      }
      if (state.unlocked) updateUnlockedUI();
      return "update_available";
    }
    state.usedCacheFallback = true;
    if (state.unlocked) updateUnlockedUI();
    return "error";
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
  state.calendarExpanded = false;
  state.lastSelectedDateIndex = null;
  state.userSelectedDate = false;
  state.drawerState = "peek";
  state.drawerReturnState = "peek";
  state.hasCurrentAndNext = false;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.lastSelectedRoomId = null;
  state.detailGroupUids = [];
  state.expandedSignals = new Set();
  renderedDrawerKey = null;
  drawerSpring.initialized = false;
  drawerSpring.dragging = false;
  state.filterStudentId = null;
  state.studentPickerOpen = false;
  state.moreMenuOpen = false;
  state.exportMessage = null;
  clearRefreshFeedback();
  state.refreshing = false;
  state.mapMode = "schedule";
  state.availSelectedRoomId = null;
  state.stayPlanExpanded = false;
  state.availCategory = null;
  state.availDuration = 0;
  state.availTimeMin = null;
  state.autoFocusMap = true;
  state.fitVisibleMap = false;
  state.mapOrientation = desktopLayout.matches ? "landscape" : "portrait";
  state.userMapOrientation = null;
  state.scale = 1;
  state.tx = 0;
  state.ty = 0;
  state.savedPreExpandTransform = null;
  state.roomDetailViewport = null;

  stopTimers();
  revokeAllExportUrls();
  document.removeEventListener("pointerdown", handleGlobalPointerDown);
  domRefs = {};
  appRoot.replaceChildren();
  pulsedLessons.clear();
  await clearRememberedKey();

  if (broadcast && lockSync) {
    lockSync.broadcastLock();
  }

  renderUnlockScreen(errorMessage);
}

// ===== Unlock Screen (§5) =====

function renderUnlockScreen(initialError = "") {
  appRoot.innerHTML = "";

  let passwordVisible = false;

  const input = htmlEl("input", {
    id: "passphrase-input",
    class: "unlock-input",
    type: "password",
    placeholder: "口令",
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
        toggleBtn.innerHTML = "";
        toggleBtn.appendChild(createIconSvg(passwordVisible ? "eye-off" : "eye"));
        input.focus();
      },
    },
    [createIconSvg("eye")]
  );

  const submitBtn = bindPressFeedback(
    htmlEl("button", {
      type: "submit",
      class: "unlock-submit",
      text: "解锁",
    })
  );

  const errorEl = htmlEl("p", {
    class: "unlock-error",
    role: "alert",
    "aria-live": "assertive",
    text: initialError,
  });

  const form = htmlEl(
    "form",
    {
      class: "unlock-form",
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
        submitBtn.textContent = "解锁中";
        errorEl.textContent = "";

        try {
          let envelope = state.envelope;
          if (!envelope) {
            try {
              envelope = await fetchEnvelope();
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
            if (err && err.name === "OperationError") {
              errorEl.textContent = "口令不正确";
            } else {
              errorEl.textContent = "数据校验失败";
            }
            input.focus();
            input.select();
            return;
          }

          if (gen !== state.unlockGeneration) return;

          // Clear passphrase from input before transitioning
          input.value = "";
          await saveRememberedKey(envelope, aesKey);
          try {
            navigator.storage?.persist?.().catch(() => {});
          } catch {
            // ignore
          }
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
      htmlEl("h1", { class: "unlock-title", text: "苏悦 12F" }),
      htmlEl("label", { class: "sr-only", for: "passphrase-input", text: "口令" }),
      htmlEl("div", { class: "unlock-field" }, [input, toggleBtn]),
      submitBtn,
      errorEl,
    ]
  );

  const screen = htmlEl("main", { class: "unlock-screen" }, [
    htmlEl("div", { class: "unlock-spacer-top" }),
    form,
    htmlEl("div", { class: "unlock-spacer-bottom" }),
  ]);

  appRoot.appendChild(screen);
  input.focus();
}

// ===== Static SVG Layer Construction (§2) =====

function buildRoomWallPath(room) {
  const [x, y, w, h] = room.rect;
  const x2 = x + w;
  const y2 = y + h;
  const { side, pos, width } = room.door;
  const half = width / 2;

  const segs = [];
  // North edge
  if (side === "N") {
    const g1 = Math.max(x, pos[0] - half);
    const g2 = Math.min(x2, pos[0] + half);
    if (g1 > x) segs.push(`M${x} ${y}H${g1}`);
    if (g2 < x2) segs.push(`M${g2} ${y}H${x2}`);
  } else {
    segs.push(`M${x} ${y}H${x2}`);
  }
  // East edge
  if (side === "E") {
    const g1 = Math.max(y, pos[1] - half);
    const g2 = Math.min(y2, pos[1] + half);
    if (g1 > y) segs.push(`M${x2} ${y}V${g1}`);
    if (g2 < y2) segs.push(`M${x2} ${g2}V${y2}`);
  } else {
    segs.push(`M${x2} ${y}V${y2}`);
  }
  // South edge
  if (side === "S") {
    const g1 = Math.max(x, pos[0] - half);
    const g2 = Math.min(x2, pos[0] + half);
    if (g1 > x) segs.push(`M${x} ${y2}H${g1}`);
    if (g2 < x2) segs.push(`M${g2} ${y2}H${x2}`);
  } else {
    segs.push(`M${x} ${y2}H${x2}`);
  }
  // West edge
  if (side === "W") {
    const g1 = Math.max(y, pos[1] - half);
    const g2 = Math.min(y2, pos[1] + half);
    if (g1 > y) segs.push(`M${x} ${y}V${g1}`);
    if (g2 < y2) segs.push(`M${x} ${g2}V${y2}`);
  } else {
    segs.push(`M${x} ${y}V${y2}`);
  }
  return segs.join(" ");
}

function buildOfficeEWallPath(item) {
  const [x, y, w, h] = item.rect;
  const x2 = x + w;
  const y2 = y + h;
  const openings = (item.openings || []).map((p) => p[1]).sort((a, b) => a - b);
  const half = 12;
  const segs = [
    `M${x} ${y}H${x2}V${y2}H${x}`,
  ];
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

  // 1. shell
  const gShell = svgEl("g", { id: "layer-shell", "data-layer": "shell" });
  gShell.appendChild(
    svgEl("polygon", {
      class: "fp-shell",
      points: shell.poly.map((p) => `${p[0]},${p[1]}`).join(" "),
    })
  );
  for (const linePts of shell.windows) {
    gShell.appendChild(
      svgEl("polyline", {
        class: "fp-window",
        points: linePts.map((p) => `${p[0]},${p[1]}`).join(" "),
      })
    );
  }
  world.appendChild(gShell);

  // 2. rooms (large vs small differentiation + unified architectural core)
  const gRooms = svgEl("g", { id: "layer-rooms", "data-layer": "rooms" });
  for (const r of rooms) {
    const [x, y, w, h] = r.rect;
    const sizeClass = r.roomSize === "large" ? "is-large" : "is-small";
    gRooms.appendChild(
      svgEl("rect", {
        class: `fp-room-fill ${sizeClass}`,
        "data-room-id": r.id,
        "data-room-size": r.roomSize || "small",
        x,
        y,
        width: w,
        height: h,
        rx: 2,
      })
    );
    gRooms.appendChild(
      svgEl("path", {
        class: `fp-room-wall ${sizeClass}`,
        d: buildRoomWallPath(r),
      })
    );
  }

  // Unified architectural core monoliths (T-shaped north core + south core)
  const coreById = new Map(core.map((c) => [c.id, c]));
  const landing = coreById.get("landing");
  const coreN = coreById.get("coreN");
  const coreS = coreById.get("coreS");
  if (coreN && landing) {
    const [nx, ny, nw, nh] = coreN.rect;
    const [lx, ly, lw] = landing.rect;
    const tPath = [
      `M${lx} ${ly}`,
      `H${lx + lw}`,
      `V${ny}`,
      `H${nx + nw}`,
      `V${ny + nh}`,
      `H${nx}`,
      `V${ny}`,
      `H${lx}`,
      "Z",
    ].join(" ");
    gRooms.appendChild(svgEl("path", { class: "fp-core", d: tPath }));
  } else if (coreN) {
    const [x, y, w, h] = coreN.rect;
    gRooms.appendChild(svgEl("rect", { class: "fp-core", x, y, width: w, height: h, rx: 3 }));
  }
  if (coreS) {
    const [x, y, w, h] = coreS.rect;
    gRooms.appendChild(svgEl("rect", { class: "fp-core", x, y, width: w, height: h, rx: 3 }));
  }

  // Refined architectural core details: stairs, restroom partition, and 4+3 recessed lift doors
  if (coreN) {
    const [nx, ny, nw, nh] = coreN.rect;
    // North stair flight
    const sx = nx + 114;
    const sy = ny + 36;
    const steps = Array.from({ length: 10 }, (_, i) => `M${sx + i * 16} ${sy}v60`).join(" ");
    gRooms.appendChild(
      svgEl("path", {
        class: "fp-core-detail",
        d: `M${sx} ${sy}h160v60h-160Z ${steps} M${sx + 10} ${sy + 30}h140`,
      })
    );
    // Subtle service lift & restroom zoning lines inside north core
    gRooms.appendChild(
      svgEl("path", {
        class: "fp-core-subdivide",
        d: `M${nx + 18} ${ny + 180}H${nx + nw - 18} M${nx + 182} ${ny + 180}V${ny + nh - 108}`,
      })
    );
    // 4 recessed passenger lift bays on south edge of north core (facing 电梯厅)
    const liftY = ny + nh;
    for (let i = 0; i < 4; i++) {
      const lx = nx + 18 + i * 82;
      gRooms.appendChild(
        svgEl("path", {
          class: "fp-core-detail",
          d: `M${lx} ${liftY - 2}v-68h68v68 M${lx + 14} ${liftY - 12}h40`,
        })
      );
    }
  }
  if (coreS) {
    const [sx0, sy0, sw0, sh0] = coreS.rect;
    // 3 recessed passenger lift bays on north edge of south core (facing 电梯厅)
    for (let i = 0; i < 3; i++) {
      const lx = sx0 + 100 + i * 82;
      gRooms.appendChild(
        svgEl("path", {
          class: "fp-core-detail",
          d: `M${lx} ${sy0 + 2}v68h68v-68 M${lx + 14} ${sy0 + 12}h40`,
        })
      );
    }
    // South stair flight
    const sx = sx0 + 98;
    const sy = sy0 + sh0 - 110;
    const steps = Array.from({ length: 10 }, (_, i) => `M${sx + i * 16} ${sy}v60`).join(" ");
    gRooms.appendChild(
      svgEl("path", {
        class: "fp-core-detail",
        d: `M${sx} ${sy}h160v60h-160Z ${steps} M${sx + 10} ${sy + 30}h140`,
      })
    );
    gRooms.appendChild(
      svgEl("path", {
        class: "fp-core-subdivide",
        d: `M${sx0 + 18} ${sy0 + 150}H${sx0 + sw0 - 18}`,
      })
    );
  }
  world.appendChild(gRooms);

  // 3. landmarks
  const gLandmarks = svgEl("g", { id: "layer-landmarks", "data-layer": "landmarks" });
  for (const lm of landmarks) {
    const [x, y, w, h] = lm.rect;
    if (lm.id === "hall") {
      gLandmarks.appendChild(
        svgEl("rect", { class: "fp-landmark-hall", x, y, width: w, height: h })
      );
      // Subtle architectural threshold ticks at east & west lift lobby portals
      gLandmarks.appendChild(
        svgEl("path", {
          class: "fp-hall-portal",
          d: `M${x} ${y + 18}v16 M${x} ${y + h - 34}v16 M${x + w} ${y + 18}v16 M${x + w} ${y + h - 34}v16`,
        })
      );
    } else if (lm.id === "officeE") {
      gLandmarks.appendChild(
        svgEl("rect", { class: "fp-landmark-office-e", x, y, width: w, height: h })
      );
      gLandmarks.appendChild(
        svgEl("path", { class: "fp-office-e-wall", d: buildOfficeEWallPath(lm) })
      );
      // Single clean --window inner line along east facade of officeE
      gLandmarks.appendChild(
        svgEl("line", {
          class: "fp-office-e-window-line",
          x1: x + w - 12,
          y1: y + 10,
          x2: x + w - 12,
          y2: y + h - 10,
        })
      );
    } else if (lm.id === "teaN" || lm.id === "teaC") {
      gLandmarks.appendChild(
        svgEl("rect", { class: "fp-landmark-lounge", x, y, width: w, height: h, rx: 3 })
      );
    } else if (lm.id === "front") {
      gLandmarks.appendChild(
        svgEl("rect", { class: "fp-landmark-front", x, y, width: w, height: h, rx: 10 })
      );
    } else {
      gLandmarks.appendChild(
        svgEl("rect", { class: "fp-landmark-muted", x, y, width: w, height: h, rx: 2 })
      );
    }
  }

  // Six equidistant desks in east office; replace homeDesk.pos with 8px pine square
  for (const [dx, dy] of desks) {
    const isHome = dx === homeDesk.pos[0] && dy === homeDesk.pos[1];
    if (isHome) {
      gLandmarks.appendChild(
        svgEl("rect", {
          class: "fp-home-desk",
          x: dx - 13,
          y: dy - 13,
          width: 26,
          height: 26,
          rx: 4,
          role: "img",
          "aria-label": homeDesk.ariaLabel,
        })
      );
    } else {
      gLandmarks.appendChild(
        svgEl("rect", {
          class: "fp-desk",
          x: dx - 13,
          y: dy - 6.5,
          width: 26,
          height: 13,
          rx: 3,
        })
      );
    }
  }

  // Overview landmark short labels (only 茶水 x2, 电梯厅, 卫生间; 前台 zoom-only)
  const landmarkLabelSpecs = [
    { x: 490, y: 74, text: "茶水", zoomOnly: false },
    { x: 812, y: 1056, text: "茶水", zoomOnly: false },
    { x: 490, y: 1030, text: "电梯厅", zoomOnly: false },
    { x: 577, y: 705, text: "卫生间", zoomOnly: false },
    { x: 160, y: 1079, text: "前台", zoomOnly: true },
  ];
  for (const spec of landmarkLabelSpecs) {
    gLandmarks.appendChild(
      svgEl(
        "text",
        {
          "data-landmark": spec.text,
          class: spec.zoomOnly
            ? "fp-landmark-label fp-landmark-zoom-only"
            : "fp-landmark-label",
          x: spec.x,
          y: spec.y,
          "data-base-px": "11",
        },
        spec.text
      )
    );
  }
  world.appendChild(gLandmarks);

  // 4-7. Dynamic layers
  world.appendChild(svgEl("g", { id: "layer-room-states", "data-layer": "room-states" }));
  world.appendChild(svgEl("g", { id: "layer-routes", "data-layer": "routes" }));
  world.appendChild(svgEl("g", { id: "layer-labels-and-markers", "data-layer": "labels-and-markers" }));
  world.appendChild(svgEl("g", { id: "layer-hit-areas", "data-layer": "hit-areas" }));

  return svg;
}

// ===== Main Unlocked Shell =====

let domRefs = {};

function renderApp() {
  appRoot.innerHTML = "";

  const prevMonthBtn = htmlEl("button", {
    type: "button",
    class: "cal-nav-btn",
    "aria-label": "上一天",
    text: "‹",
    onClick: () => {
      navigateCalendar(-1);
    },
  });
  const calMonthTitle = htmlEl("span", { class: "cal-month-title" });
  const nextMonthBtn = htmlEl("button", {
    type: "button",
    class: "cal-nav-btn",
    "aria-label": "下一天",
    text: "›",
    onClick: () => {
      navigateCalendar(1);
    },
  });
  const todayBtn = htmlEl("button", {
    type: "button",
    class: "cal-pill-btn",
    "aria-label": "回到今天",
    text: "今天",
    onClick: () => jumpToToday(),
  });
  const calToggleBtn = htmlEl("button", {
    type: "button",
    class: "cal-pill-btn",
    "aria-label": "展开月历",
    "aria-expanded": "false",
    text: "月历",
    onClick: () => {
      state.calendarExpanded = !state.calendarExpanded;
      if (state.calendarExpanded && state.selectedDate) {
        state.calendarMonth = state.selectedDate.slice(0, 7);
      }
      updateUnlockedUI();
      requestAnimationFrame(() => {
        updateSvgBaseScale();
        updateDynamicLabelSizes();
        syncDrawerPosition(false);
        positionOnlineIsland();
      });
    },
  });
  const searchBtn = htmlEl("button", {
    type: "button", class: "cal-icon-btn", "aria-label": "全局搜索",
    onClick: () => openSearch(),
  }, [createIconSvg("search")]);
  const actionsBtn = htmlEl("button", {
    type: "button", class: "cal-icon-btn", "aria-label": "更多",
    "aria-haspopup": "menu", "aria-expanded": "false", "data-action": "more-menu-toggle",
    onClick: (event) => toggleMoreMenu(event.currentTarget),
  }, [createIconSvg("more")]);
  const calHeader = htmlEl("div", { class: "cal-header" }, [
    htmlEl("div", { class: "cal-nav-group" }, [prevMonthBtn, calMonthTitle, nextMonthBtn]),
    htmlEl("div", { class: "cal-actions" }, [todayBtn, calToggleBtn, searchBtn, actionsBtn]),
  ]);
  const calWeekdays = htmlEl(
    "div",
    { class: "cal-weekdays", "aria-hidden": "true" },
    ["一", "二", "三", "四", "五", "六", "日"].map((label) =>
      htmlEl("span", { class: "cal-weekday-label", text: label })
    )
  );
  const dateBarGrid = htmlEl("div", { class: "date-bar-grid" });
  const calFreshness = htmlEl("button", {
    type: "button",
    class: "freshness-tag",
    "aria-label": "刷新课表与教室闲忙",
    title: "点击刷新课表与教室闲忙",
    onClick: () => manualRefresh(),
  });
  const calExportFeedback = htmlEl("span", { class: "cal-export-feedback", role: "status", hidden: true });
  const calMetaRow = htmlEl("div", { class: "cal-meta-row" }, [
    htmlEl("div", { class: "cal-legend-inline" }, [
      htmlEl("span", { class: "cal-legend-item" }, [
        htmlEl("span", { class: "day-capsule is-offline", text: "1" }),
        htmlEl("span", { text: "线下/OMO" }),
      ]),
      htmlEl("span", { class: "cal-legend-item" }, [
        htmlEl("span", { class: "day-capsule is-online", text: "1" }),
        htmlEl("span", { text: "线上" }),
      ]),
    ]),
    calExportFeedback, calFreshness,
  ]);
  const dateBar = htmlEl(
    "nav",
    {
      class: "date-bar",
      "data-expanded": String(state.calendarExpanded),
      "aria-label": "月度课表日期",
    },
    [calHeader, calWeekdays, dateBarGrid, calMetaRow]
  );

  const svg = createStaticFloorplanSvg();
  const mapTransform = htmlEl("div", { class: "map-transform" }, [svg]);
  const mapViewport = htmlEl("div", { class: "map-viewport" }, [mapTransform]);

  const mapLegend = htmlEl("div", { class: "map-legend", "aria-label": "教室图例" }, [
    htmlEl("span", { class: "map-legend-item" }, [
      htmlEl("span", { class: "map-legend-swatch is-large" }),
      htmlEl("span", { text: "大教室" }),
    ]),
    htmlEl("span", { class: "map-legend-item" }, [
      htmlEl("span", { class: "map-legend-swatch is-small" }),
      htmlEl("span", { text: "小教室" }),
    ]),
  ]);

  const routeStatusPill = htmlEl("div", {
    class: "route-status-pill",
    hidden: true,
    role: "status",
    "aria-live": "polite",
  });

  const resetBtn = htmlEl("button", {
    type: "button",
    class: "map-reset-btn",
    text: "全图",
    "aria-label": "全图",
    onClick: () => {
      state.autoFocusMap = false;
      state.fitVisibleMap = true;
      state.savedPreExpandTransform = null;
      if (state.roomDetailViewport) state.roomDetailViewport.reserve = null;
      syncDrawerPosition(false);
      setMapTransform(1, 0, 0, true);
    },
  });

  const onlineLeaderSvg = svgEl("svg", {
    class: "online-leader-svg",
    "aria-hidden": "true",
  });

  const onlineIsland = bindPressFeedback(
    htmlEl("button", {
      type: "button",
      class: "online-island",
      hidden: true,
      onClick: () => {
        openOnlineDetail();
      },
    })
  );

  const mapModeToggle = htmlEl(
    "div",
    {
      class: "map-mode-toggle",
      role: "tablist",
      "aria-label": "查看模式",
      onKeydown: (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const mode = event.key === "Home" ? "schedule" : event.key === "End" ? "availability"
          : state.mapMode === "schedule" ? "availability" : "schedule";
        setMapMode(mode);
        event.currentTarget.querySelector(`[data-mode="${mode}"]`).focus();
      },
    },
    [
      htmlEl("button", {
        type: "button",
        role: "tab",
        class: "map-mode-btn",
        "data-mode": "schedule",
        "aria-selected": "true",
        text: "我的课表",
        onClick: () => setMapMode("schedule"),
      }),
      htmlEl("button", {
        type: "button",
        role: "tab",
        class: "map-mode-btn",
        "data-mode": "availability",
        "aria-selected": "false",
        text: "教室闲忙",
        onClick: () => setMapMode("availability"),
      }),
    ]
  );

  const availBar = htmlEl("div", {
    class: "avail-bar",
    hidden: true,
    role: "toolbar",
    "aria-label": "闲忙时段选择",
  });

  const zoomButton = (label, text, factor) => htmlEl("button", {
    type: "button", class: "map-control-btn", "aria-label": label, text,
    onClick: () => {
      state.autoFocusMap = false;
      state.savedPreExpandTransform = null;
      setMapTransform(state.scale * factor, state.tx, state.ty, true);
    },
  });
  const orientIcon = svgEl("svg", {
    class: "map-orient-icon",
    viewBox: "0 0 16 16",
    width: "14",
    height: "14",
    "aria-hidden": "true",
  });
  orientIcon.append(
    svgEl("rect", { x: "2", y: "4", width: "12", height: "8", rx: "1.6", fill: "none", stroke: "currentColor", "stroke-width": "1.5" }),
    svgEl("path", { d: "M6 2.2h4M6 13.8h4", fill: "none", stroke: "currentColor", "stroke-width": "1.3", "stroke-linecap": "round" })
  );
  const orientBtn = htmlEl("button", {
    type: "button",
    class: "map-orient-btn",
    "aria-pressed": String(isMapLandscape()),
    "aria-label": isMapLandscape() ? "切换为竖版地图" : "切换为横版地图",
    title: isMapLandscape() ? "当前横版 · 点此切竖版" : "当前竖版 · 点此切横版",
    onClick: () => toggleMapOrientation(),
  }, [
    orientIcon,
    htmlEl("span", { class: "map-orient-label", text: isMapLandscape() ? "横版" : "竖版" }),
  ]);
  const mapControls = htmlEl("div", { class: "map-controls" }, [
    mapLegend,
    orientBtn,
    zoomButton("缩小地图", "−", 1 / 1.25),
    zoomButton("放大地图", "+", 1.25),
    resetBtn,
  ]);
  const mapStage = htmlEl("main", {
    class: "map-stage",
    "data-zoomed": "false",
    "data-orientation": state.mapOrientation,
  }, [
    mapViewport,
    mapControls,
    onlineLeaderSvg,
    onlineIsland,
    routeStatusPill,

  ]);

  const monthTimelineDate = htmlEl("span", { class: "month-timeline-date" });
  const monthExportBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "cal-pill-btn",
      "aria-label": "导出本月",
      onClick: () => handleExportMonth(),
    },
    [htmlEl("span", { text: "导出本月" })]
  );
  const monthTimelineBody = htmlEl("div", { class: "timeline-scroll" });
  const monthTimelinePane = htmlEl("section", { class: "month-timeline-pane", "aria-label": "选中日时间轴" }, [
    htmlEl("div", { class: "month-timeline-header" }, [
      monthTimelineDate,
      htmlEl("div", { class: "month-timeline-actions" }, [monthExportBtn]),
    ]),
    monthTimelineBody,
  ]);

  const grabberBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "drawer-grabber-btn",
      "aria-label": "展开时间轴",
      onClick: () => {
        if (state.drawerState === "peek") {
          setDrawerState("timeline");
        } else if (state.drawerState === "timeline") {
          setDrawerState("peek");
        } else if (state.drawerState === "detail") {
          closeDetail();
        }
      },
    },
    [htmlEl("span", { class: "drawer-grabber-bar", "aria-hidden": "true" })]
  );

  const closeDetailBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "drawer-close-btn",
      "aria-label": "关闭",
      hidden: true,
      onClick: () => closeDetail(),
    },
    [createIconSvg("close")]
  );

  const drawerHeader = htmlEl("div", { class: "drawer-header" }, [
    grabberBtn,
    closeDetailBtn,
  ]);
  const drawerContentStage = htmlEl("div", { class: "drawer-content-stage" });
  const drawerBody = htmlEl("div", { class: "drawer-body" }, [drawerContentStage]);
  const drawer = htmlEl(
    "section",
    {
      class: "drawer",
      "data-state": state.drawerState,
      "aria-label": "课表抽屉",
    },
    [drawerHeader, mapModeToggle, availBar, drawerBody]
  );

  const moreMenu = htmlEl(
    "div",
    {
      class: "more-menu",
      role: "menu",
      hidden: true,
    },
    [
      htmlEl("button", {
        type: "button", class: "more-menu-item", role: "menuitem", text: "学生筛选",
        onClick: () => {
          closeMoreMenu();
          state.calendarExpanded = false;
          state.mapMode = "schedule";
          setDrawerState("timeline");
          state.studentPickerOpen = true;
          updateUnlockedUI();
        },
      }),
      htmlEl("button", {
        type: "button", class: "more-menu-item", role: "menuitem", text: "导出本月",
        onClick: () => { closeMoreMenu(); handleExportMonth(); },
      }),
      htmlEl("button", {
        type: "button",
        class: "more-menu-item",
        role: "menuitem",
        text: "锁定",
        onClick: () => {
          state.moreMenuOpen = false;
          lockApp(true);
        },
      }),
    ]
  );

  const safeProbe = htmlEl("div", {
    class: "safe-probe",
    "aria-hidden": "true",
    style:
      "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:var(--safe-top);padding-bottom:var(--safe-bottom);",
  });

  const shellEl = htmlEl(
    "div",
    { class: "app-shell", "data-cal-expanded": String(state.calendarExpanded) },
    [safeProbe, dateBar, monthTimelinePane, mapStage, drawer, moreMenu]
  );

  appRoot.appendChild(shellEl);
  if (desktopLayout.matches && state.drawerState === "peek") state.drawerState = "timeline";

  domRefs = {
    safeProbe,
    shellEl,
    dateBar,
    calMonthTitle,
    prevMonthBtn,
    nextMonthBtn,
    calToggleBtn,
    calExportFeedback,
    calFreshness,
    todayBtn,
    dateBarGrid,
    dayButtons: [],
    dayDatesKey: "",
    monthTimelinePane,
    monthTimelineDate,
    monthTimelineBody,
    mapStage,
    mapViewport,
    mapTransform,
    mapLegend,
    mapModeToggle,
    availBar,
    routeStatusPill,
    svg,
    orientBtn,
    resetBtn,
    onlineLeaderSvg,
    onlineIsland,
    drawer,
    drawerHeader,
    grabberBtn,
    closeDetailBtn,
    drawerBody,
    drawerContentStage,
    moreMenu,
  };

  mapTransform.addEventListener("transitionend", positionOnlineIsland);
  bindMapGestures();
  bindDrawerGestures();

  if (typeof ResizeObserver !== "undefined") {
    mapResizeObserver = new ResizeObserver(() => {
      updateSvgBaseScale();
      updateDynamicLabelSizes();
      if (!drawerSpring.dragging && !drawerSpring.rafId) {
        syncDrawerPosition(false);
      }
      positionOnlineIsland();
    });
    mapResizeObserver.observe(mapViewport);
    mapResizeObserver.observe(onlineIsland);
    mapResizeObserver.observe(dateBarGrid);
  }

  // Close more menu on outside click
  document.addEventListener("pointerdown", handleGlobalPointerDown);

  renderedDrawerKey = null;
  drawerReturnFocus = null;
  drawerReturnScroll = 0;
  drawerSpring.initialized = false;
  updateUnlockedUI();
  syncDrawerPosition(false);
  requestAnimationFrame(() => {
    updateSvgBaseScale();
    updateDynamicLabelSizes();
    syncDrawerPosition(false);
    positionOnlineIsland();
    if (state.autoFocusMap && state.mapMode === "schedule" && !state.refreshing) focusDayOnMap();
    else setMapTransform(state.scale, state.tx, state.ty, false);
  });
}

function closeMoreMenu() {
  state.moreMenuOpen = false;
  domRefs.moreMenu.hidden = true;
  domRefs.shellEl.querySelectorAll('[data-action="more-menu-toggle"]').forEach((button) => {
    button.setAttribute("aria-expanded", "false");
  });
}

function toggleMoreMenu(button) {
  if (state.moreMenuOpen) {
    closeMoreMenu();
    return;
  }
  state.moreMenuOpen = true;
  domRefs.moreMenu.hidden = false;
  const rect = button.getBoundingClientRect();
  domRefs.moreMenu.style.top = `${rect.bottom + 4}px`;
  domRefs.moreMenu.style.right = `${Math.max(12, innerWidth - rect.right)}px`;
  button.setAttribute("aria-expanded", "true");
}

function handleGlobalPointerDown(ev) {
  if (state.moreMenuOpen && !domRefs.moreMenu.contains(ev.target) &&
      !ev.target.closest?.('[data-action="more-menu-toggle"]')) closeMoreMenu();
}

function navigateCalendar(direction) {
  if (state.calendarExpanded) {
    state.calendarMonth = shiftMonthYm(state.calendarMonth, direction);
    updateUnlockedUI();
  } else {
    selectDate(addDaysToYmd(state.selectedDate, direction));
  }
}

function selectDate(date, { focus = true, userSelected = true } = {}) {
  const adjacent = !state.calendarExpanded && domRefs.dayButtons.some((button) => button.dataset.date === date);
  state.selectedDate = date;
  state.calendarMonth = date.slice(0, 7);
  state.userSelectedDate = userSelected;
  state.availTimeMin = null;
  state.availSelectedRoomId = null;
  state.exportMessage = null;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.detailGroupUids = [];
  state.savedPreExpandTransform = null;
  state.roomDetailViewport = null;
  if (state.drawerState === "detail") state.drawerState = state.drawerReturnState;
  if (focus) {
    state.autoFocusMap = true;
    state.fitVisibleMap = false;
  }
  updateUnlockedUI();
  cancelAnimationFrame(dateFocusFrame);
  if (focus && !state.calendarExpanded && state.mapMode === "schedule") {
    dateFocusFrame = requestAnimationFrame(() => {
      dateFocusFrame = null;
      if (state.mapMode === "schedule" && state.drawerState !== "detail" && !state.calendarExpanded) {
        focusDayOnMap(null, null, adjacent && !prefersReducedMotion());
      }
    });
  }
}

function focusDayOnMap(lesson = null, room = null, animate = false) {
  if (!domRefs.mapStage || state.calendarExpanded && !desktopLayout.matches) return;
  const lessons = getDayLessons(state.selectedDate, true);
  const focus = getFocusLessonInfo(state.selectedDate, lessons);
  const target = lesson || focus.lesson || lessons[0];
  if (!target && !room) {
    setMapTransform(1, 0, 0, animate ? "date" : false);
    return;
  }
  // In landscape desktop mode, keep full-floor overview at scale 1 unless user explicitly searched a single room
  if (isMapLandscape() && desktopLayout.matches && !room && !lesson) {
    setMapTransform(1, 0, 0, false);
    return;
  }
  const point = (room || getRoomById(target?.roomId))?.labelPos || homeDesk.pos;
  const location = svgPointToStageCoords(...point);
  const viewport = domRefs.mapViewport.getBoundingClientRect();
  const stage = domRefs.mapStage.getBoundingClientRect();
  if (!location || !viewport.height) return;
  const scale = isMapLandscape() ? 1.15 : desktopLayout.matches ? 1.28 : 1.2;
  const centerX = viewport.left - stage.left + viewport.width / 2;
  const centerY = viewport.top - stage.top + viewport.height / 2;
  const rendered = new DOMMatrixReadOnly(getComputedStyle(domRefs.mapTransform).transform);
  const fromCenterX = (location.x - centerX - rendered.m41) / rendered.a;
  const fromCenterY = (location.y - centerY - rendered.m42) / rendered.d;
  setMapTransform(scale, -fromCenterX * scale * 0.56, -fromCenterY * scale * 0.56, animate ? "date" : false);
}

function openSearch() {
  const input = htmlEl("input", {
    type: "search", class: "search-input", "aria-label": "搜索学生、课程或教室",
    placeholder: "学生、课程或教室", autocomplete: "off",
  });
  const results = htmlEl("div", { class: "search-results", "aria-live": "polite" });
  const dialog = htmlEl("dialog", { class: "search-dialog", "aria-labelledby": "search-title" }, [
    htmlEl("div", { class: "search-heading" }, [
      htmlEl("h2", { id: "search-title", text: "搜索" }),
      htmlEl("button", { type: "button", class: "cal-icon-btn", "aria-label": "关闭搜索",
        onClick: () => dialog.close() }, [createIconSvg("close")]),
    ]), input, results,
  ]);
  const clean = (value) => String(value ?? "").normalize("NFKC").trim().toLowerCase();
  const items = [
    ...state.schedule.students.map((student) => ({
      fields: [student.name, student.shortName], title: student.name, subtitle: "学生",
      select: () => {
        state.mapMode = "schedule";
        state.calendarExpanded = false;
        setDrawerState("timeline");
        selectStudentFilter(student.id);
        focusDayOnMap();
      },
    })),
    ...state.schedule.lessons.map((lesson) => ({
      fields: [lesson.courseShort, lesson.displayName, lesson.roomId],
      title: lessonTitle(lesson),
      subtitle: `${lesson.date} ${lesson.startTime} · ${lesson.roomId || "线上"}`,
      select: () => {
        state.mapMode = "schedule";
        state.filterStudentId = null;
        state.calendarExpanded = false;
        selectDate(lesson.date, { focus: false });
        openLessonDetail(lesson.lessonUid);
        focusDayOnMap(lesson);
      },
    })),
    ...rooms.map((room) => ({
      fields: [room.id, room.name], title: [room.id, room.name].filter(Boolean).join(" · "), subtitle: "教室",
      select: () => {
        state.calendarExpanded = false;
        openAvailRoomDetail(room.id);
        focusDayOnMap(null, room);
      },
    })),
  ];
  input.addEventListener("input", () => {
    const query = clean(input.value);
    const matches = query ? items.filter(({ fields }) => fields.some((field) => clean(field).includes(query))) : [];
    results.replaceChildren(...matches.map((item) => htmlEl("button", {
      type: "button", class: "search-result",
      onClick: () => { dialog.close(); item.select(); },
    }, [htmlEl("strong", { text: item.title }), htmlEl("span", { text: item.subtitle })])));
    if (query && !matches.length) results.textContent = "无搜索结果";
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  appRoot.appendChild(dialog);
  dialog.showModal();
  input.focus();
}

// ===== Map Transform & Occlusion Avoidance =====

function updateSvgBaseScale() {
  if (!domRefs.svg) return;
  const rect = domRefs.svg.getBoundingClientRect();
  const { w: vbW, h: vbH } = getMapViewBoxDims();
  if (rect.width > 0 && rect.height > 0) {
    const scaleX = rect.width / vbW;
    const scaleY = rect.height / vbH;
    const renderedScale = Math.min(scaleX, scaleY);
    if (renderedScale > 0) {
      state.svgBaseScale = renderedScale / state.scale;
    }
  }
}

function getEffectiveSvgScale() {
  return Math.max(0.22, state.svgBaseScale * state.scale);
}

function clampPan(scale, tx, ty) {
  if (!domRefs.mapViewport) return { tx, ty };
  const rect = domRefs.mapViewport.getBoundingClientRect();
  const maxX = Math.max(60, rect.width * (scale - 0.5) * 0.65);
  const maxY = Math.max(120, rect.height * (scale - 0.35) * 0.75);
  return {
    tx: Math.max(-maxX, Math.min(maxX, tx)),
    ty: Math.max(-maxY, Math.min(maxY, ty)),
  };
}

function setMapTransform(scale, tx, ty, animate = false) {
  const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  const clamped = clampPan(clampedScale, tx, ty);
  const changed = state.scale !== clampedScale || state.tx !== clamped.tx || state.ty !== clamped.ty;
  state.scale = clampedScale;
  state.tx = clamped.tx;
  state.ty = clamped.ty;

  if (domRefs.mapTransform) {
    if (!animate || changed) {
      domRefs.mapTransform.dataset.motion = animate === "date" ? "date" : "viewport";
      domRefs.mapTransform.classList.toggle("is-animating", Boolean(animate) && !prefersReducedMotion());
    }
    domRefs.mapTransform.style.transform = `translate3d(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px, 0) scale(${state.scale.toFixed(4)})`;
  }

  const isZoomedOrPanned =
    state.scale > 1.02 || Math.abs(state.tx) > 4 || Math.abs(state.ty) > 4;
  if (domRefs.resetBtn) {
    domRefs.resetBtn.setAttribute("data-transformed", String(isZoomedOrPanned));
  }
  if (domRefs.mapStage) {
    domRefs.mapStage.setAttribute("data-zoomed", state.scale >= 1.35 ? "true" : "false");
  }

  updateDynamicLabelSizes();
  positionOnlineIsland();
}

function updateDynamicLabelSizes() {
  if (!domRefs.svg) return;
  const land = isMapLandscape();
  const effScale = getEffectiveSvgScale();
  const texts = domRefs.svg.querySelectorAll("[data-base-px]");
  for (const el of texts) {
    const basePx = Number(el.getAttribute("data-base-px")) || 11;
    // Keep rendered text size faithful (~11px for rooms, ~10px for badges)
    const maxUnitsAttr = land && el.dataset.maxLabelLandscape
      ? el.dataset.maxLabelLandscape
      : el.dataset.maxLabelUnits;
    const maxUnits = Number(maxUnitsAttr) || Infinity;
    const svgUnits = Math.min(basePx / effScale, maxUnits);
    el.setAttribute("font-size", svgUnits.toFixed(2));
    if (el.dataset.detailScale) {
      const fits = state.svgBaseScale * state.scale >= Number(el.dataset.detailScale);
      if (el.dataset.labeledX !== undefined) {
        el.setAttribute("x", fits ? el.dataset.labeledX : el.dataset.plainX);
        el.setAttribute("y", fits ? el.dataset.labeledY : el.dataset.plainY);
      } else {
        el.toggleAttribute("hidden", !fits);
      }
    }
    if (el.hasAttribute("data-fit-width")) {
      const maxWidth = Number(el.getAttribute("data-fit-width"));
      el.setAttribute("textLength", Math.min(maxWidth, 21 / effScale));
    }
    const tx = el.getAttribute("x");
    const ty = el.getAttribute("y");
    if (land && tx !== null && ty !== null) {
      el.setAttribute("transform", `rotate(90, ${tx}, ${ty})`);
    } else {
      el.removeAttribute("transform");
    }
  }
  // Keep badge circles ~15px diameter and OMO square ~5px
  const badges = domRefs.svg.querySelectorAll("[data-badge-r]");
  for (const el of badges) {
    const rPx = Number(el.getAttribute("data-badge-r")) || 7.5;
    el.setAttribute("r", (rPx / effScale).toFixed(2));
  }
  const omos = domRefs.svg.querySelectorAll("[data-omo-cx]");
  for (const el of omos) {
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
  if (!domRefs.svg || !domRefs.mapStage) return null;
  const svgRect = domRefs.svg.getBoundingClientRect();
  const stageRect = domRefs.mapStage.getBoundingClientRect();
  if (svgRect.width <= 0 || svgRect.height <= 0) return null;

  const land = isMapLandscape();
  const vbW = land ? 1800 : 1080;
  const vbH = land ? 1080 : 1800;
  const vx = land ? sy : sx;
  const vy = land ? 1080 - sx : sy;

  const scale = Math.min(svgRect.width / vbW, svgRect.height / vbH);
  const contentW = vbW * scale;
  const contentH = vbH * scale;
  const offsetX = svgRect.left + (svgRect.width - contentW) / 2 - stageRect.left;
  const offsetY = svgRect.top + (svgRect.height - contentH) / 2 - stageRect.top;

  return {
    x: offsetX + vx * scale,
    y: offsetY + vy * scale,
  };
}

function avoidDrawerOcclusionForRoom(roomId) {
  if (desktopLayout.matches || !roomId || !domRefs.drawer || !domRefs.mapStage) return;
  const room = getRoomById(roomId);
  if (!room) return;

  const [x, y, width, height] = room.rect;
  const first = svgPointToStageCoords(x, y);
  const last = svgPointToStageCoords(x + width, y + height);
  if (!first || !last) return;
  const stage = domRefs.mapStage.getBoundingClientRect();
  const controls = domRefs.mapStage.querySelector(".map-controls").getBoundingClientRect();
  const metrics = computeDrawerMetrics();
  const bottom = metrics.vh - metrics.detailH - stage.top;
  const margin = 18; // Keep the door and adjacent corridor in view.
  const correction = (a, b, min, max) => {
    const low = Math.min(a, b) - margin;
    const high = Math.max(a, b) + margin;
    if (high - low > max - min) return (min + max - low - high) / 2;
    return low < min ? min - low : high > max ? max - high : 0;
  };
  const dx = correction(first.x, last.x, 0, stage.width);
  const dy = correction(first.y, last.y, controls.bottom - stage.top, bottom);
  if (dx || dy) setMapTransform(state.scale, state.tx + dx, state.ty + dy, true);
}

function bindMapGestures() {
  const stage = domRefs.mapStage;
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
    if (ev.target.closest("button")) return;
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
      if (moved) {
        state.autoFocusMap = false;
        state.savedPreExpandTransform = null;
        setMapTransform(state.scale, startTx + dx, startTy + dy, false);
      }
    } else if (pointers.size === 2) {
      moved = true;
      state.autoFocusMap = false;
      state.savedPreExpandTransform = null;
      const pts = [...pointers.values()];
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, startScale * (dist / startDist)));
      const dx = midX - startMidX;
      const dy = midY - startMidY;
      setMapTransform(newScale, startTx + dx, startTy + dy, false);
    }
  });

  const endPointer = (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.delete(ev.pointerId);

    if (!moved && pointers.size === 0) {
      // Tap on empty map area while timeline is open -> collapse to peek
      const hitRoom = ev.target.closest(".fp-hit-room");
      if (!desktopLayout.matches && !hitRoom && state.drawerState === "timeline") {
        setDrawerState("peek");
      }
    }
    if (pointers.size === 1) {
      const [remaining] = [...pointers.values()];
      startTx = state.tx;
      startTy = state.ty;
      startMidX = remaining.x;
      startMidY = remaining.y;
    }
  };

  stage.addEventListener("click", (ev) => {
    if (moved && ev.detail && ev.target.closest(".fp-hit-room")) {
      ev.stopImmediatePropagation();
    }
  }, true);
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);

  // Desktop mouse wheel zoom
  stage.addEventListener(
    "wheel",
    (ev) => {
      if (ev.target.closest(".map-controls")) return;
      ev.preventDefault();
      state.autoFocusMap = false;
      state.savedPreExpandTransform = null;
      const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      setMapTransform(state.scale * factor, state.tx, state.ty, false);
    },
    { passive: false }
  );
}

// ===== Drawer Physics, State & Gestures (§3) =====

function getSafeInsets() {
  if (!domRefs.safeProbe) return { top: 0, bottom: 0 };
  const cs = getComputedStyle(domRefs.safeProbe);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}

function computeDrawerMetrics() {
  const vh = window.innerHeight || 844;
  const { top: safeTop, bottom: safeBottom } = getSafeInsets();
  const dateBarH = domRefs.dateBar ? domRefs.dateBar.getBoundingClientRect().height : 112;
  const maxDrawerH = Math.max(240, vh - dateBarH - 24);
  const chromeHeight = (domRefs.drawerHeader?.offsetHeight || 0) +
    (domRefs.mapModeToggle?.offsetHeight || 0) + (domRefs.availBar?.offsetHeight || 0);
  // The availability summary and stay hint occupy two rows before the list.
  // Leave enough space to operate the first room at narrow viewport heights.
  const peekContentMin = state.mapMode === "availability" && hasOccupancyData()
    ? 148 : state.hasCurrentAndNext ? 116 : 92;
  const peekMin = chromeHeight + peekContentMin + safeBottom;
  let peekH = Math.max(Math.round(vh * 0.21), peekMin);
  if (domRefs.drawerContentStage && state.drawerState === "peek") {
    const peekView = domRefs.drawerContentStage.querySelector(".peek-view");
    if (peekView) {
      const needed = Math.ceil(peekView.scrollHeight) + chromeHeight + safeBottom;
      if (needed > peekH) {
        peekH = Math.min(maxDrawerH, needed);
      }
    }
  }
  const detailH = Math.min(maxDrawerH, Math.max(Math.round(vh * 0.49), 315 + safeBottom));
  const timelineH = Math.min(maxDrawerH, Math.max(Math.round(vh * 0.49), 335 + safeBottom));
  const shellH = Math.max(timelineH, detailH, peekH);
  const targetY = {
    timeline: shellH - timelineH,
    detail: shellH - detailH,
    peek: shellH - peekH,
  };
  return {
    vh,
    safeTop,
    safeBottom,
    maxDrawerH,
    chromeHeight,
    peekH,
    detailH,
    timelineH,
    shellH,
    targetY,
    minY: Math.min(0, shellH - maxDrawerH),
    maxY: shellH - Math.min(peekH, 120 + safeBottom),
  };
}

function applyDrawerShellLayout(metrics) {
  const { drawer, drawerBody } = domRefs;
  if (!drawer || !drawerBody) return;
  drawer.style.height = `${metrics.shellH + 12}px`;
  const activeVisibleH =
    state.drawerState === "timeline"
      ? metrics.timelineH
      : state.drawerState === "detail"
        ? metrics.detailH
        : metrics.peekH;
  drawerBody.style.height = `${Math.max(88, activeVisibleH - metrics.chromeHeight - metrics.safeBottom)}px`;
  const detailReserve = state.drawerState === "detail" ? state.roomDetailViewport?.reserve : null;
  const reserve = detailReserve ?? `${state.fitVisibleMap ? activeVisibleH : metrics.peekH}px`;
  domRefs.mapStage.style.setProperty("--map-reserve", reserve);
}

function setDrawerTranslateY(y) {
  if (!domRefs.drawer) return;
  domRefs.drawer.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
}

function stopDrawerSpring() {
  if (drawerSpring.rafId !== null) {
    cancelAnimationFrame(drawerSpring.rafId);
    drawerSpring.rafId = null;
  }
}

function onDrawerSettled() {
  positionOnlineIsland();
}

function syncDrawerPosition(animate = false, initialVelocity = 0, preserveVelocity = false) {
  if (!domRefs.drawer) return;
  if (desktopLayout.matches) {
    stopDrawerSpring();
    drawerSpring.initialized = false;
    domRefs.drawer.style.removeProperty("height");
    domRefs.drawer.style.removeProperty("transform");
    domRefs.drawerBody.style.removeProperty("height");
    return;
  }
  const metrics = computeDrawerMetrics();
  applyDrawerShellLayout(metrics);
  const target = metrics.targetY[state.drawerState] ?? metrics.targetY.peek;

  if (!drawerSpring.initialized || !animate || prefersReducedMotion()) {
    stopDrawerSpring();
    domRefs.drawer.classList.remove("is-css-fallback");
    drawerSpring.initialized = true;
    drawerSpring.x = target;
    drawerSpring.v = 0;
    drawerSpring.target = target;
    drawerSpring.startX = target;
    setDrawerTranslateY(target);
    onDrawerSettled();
    return;
  }

  if (typeof domRefs.drawer.animate !== "function") {
    domRefs.drawer.classList.add("is-css-fallback");
    drawerSpring.x = target;
    drawerSpring.v = 0;
    drawerSpring.target = target;
    setDrawerTranslateY(target);
    return;
  }

  // Retarget seamlessly from current position and velocity
  const clampedV = Math.max(-650, Math.min(650, initialVelocity));
  const wasRunning = drawerSpring.rafId !== null;
  if (!preserveVelocity || !wasRunning) {
    drawerSpring.v = clampedV;
  }
  drawerSpring.target = target;
  drawerSpring.minY = metrics.minY;
  drawerSpring.maxY = metrics.maxY;
  drawerSpring.startX = drawerSpring.x;
  drawerSpring.elapsedMs = 0;
  drawerSpring.acc = 0;
  drawerSpring.lastTs = performance.now();

  if (Math.abs(drawerSpring.x - target) < 0.5 && Math.abs(drawerSpring.v) < 8) {
    stopDrawerSpring();
    drawerSpring.x = target;
    drawerSpring.v = 0;
    setDrawerTranslateY(target);
    onDrawerSettled();
    return;
  }

  if (drawerSpring.rafId !== null) return;

  const SPRING_K = 420;
  const SPRING_C = 34;
  const DT = 1 / 240;

  const step = (ts) => {
    if (!domRefs.drawer || !state.unlocked) {
      drawerSpring.rafId = null;
      return;
    }
    if (prefersReducedMotion()) {
      drawerSpring.rafId = null;
      drawerSpring.x = drawerSpring.target;
      drawerSpring.v = 0;
      setDrawerTranslateY(drawerSpring.target);
      onDrawerSettled();
      return;
    }

    const elapsed = Math.max(0, ts - drawerSpring.lastTs);
    const frameMs = Math.min(32, elapsed);
    drawerSpring.lastTs = ts;
    drawerSpring.elapsedMs += elapsed;
    drawerSpring.acc += frameMs / 1000;

    const { minY, maxY } = drawerSpring;

    while (drawerSpring.acc >= DT) {
      drawerSpring.v +=
        (-SPRING_K * (drawerSpring.x - drawerSpring.target) - SPRING_C * drawerSpring.v) * DT;
      drawerSpring.x += drawerSpring.v * DT;

      // Cap overshoot past target to at most 2px and clamp within screen bounds
      if (drawerSpring.target < drawerSpring.startX) {
        const floorY = Math.max(minY, drawerSpring.target - 2);
        if (drawerSpring.x < floorY) {
          drawerSpring.x = floorY;
          if (drawerSpring.v < 0) drawerSpring.v = 0;
        }
      } else if (drawerSpring.target > drawerSpring.startX) {
        const ceilY = Math.min(maxY, drawerSpring.target + 2);
        if (drawerSpring.x > ceilY) {
          drawerSpring.x = ceilY;
          if (drawerSpring.v > 0) drawerSpring.v = 0;
        }
      }
      drawerSpring.x = Math.max(minY, Math.min(maxY, drawerSpring.x));
      drawerSpring.acc -= DT;
    }

    const settled =
      (Math.abs(drawerSpring.x - drawerSpring.target) < 0.5 &&
        Math.abs(drawerSpring.v) < 8) ||
      // Leave two 60Hz frames to present the settled position within 420ms.
      drawerSpring.elapsedMs >= 385;

    if (settled) {
      drawerSpring.rafId = null;
      drawerSpring.x = drawerSpring.target;
      drawerSpring.v = 0;
      setDrawerTranslateY(drawerSpring.target);
      onDrawerSettled();
      return;
    }

    setDrawerTranslateY(drawerSpring.x);
    drawerSpring.rafId = requestAnimationFrame(step);
  };

  drawerSpring.rafId = requestAnimationFrame(step);
}

function setDrawerState(nextState, targetRoomId = null, options = {}) {
  const prevState = state.drawerState;
  const { velocity = 0, fromGesture = false } = options;
  if (prevState !== "detail" && nextState === "detail") {
    drawerReturnFocus = getDrawerFocusSelector(document.activeElement);
    drawerReturnScroll = domRefs.drawerContentStage.querySelector(".timeline-scroll, .avail-room-list")?.scrollTop || 0;
  }
  if (!desktopLayout.matches && prevState !== "detail" && nextState === "detail") {
    state.roomDetailViewport = {
      scale: state.scale,
      tx: state.tx,
      ty: state.ty,
      reserve: domRefs.mapStage.style.getPropertyValue("--map-reserve") || null,
      fitVisibleMap: state.fitVisibleMap,
    };
  }
  const restoreViewport = prevState === "detail" && nextState !== "detail" ? state.roomDetailViewport : null;
  if (restoreViewport) {
    state.roomDetailViewport = null;
    state.fitVisibleMap = restoreViewport.fitVisibleMap;
  }

  if (prevState === "peek" && nextState !== "peek") {
    if (!state.savedPreExpandTransform) {
      state.savedPreExpandTransform = {
        scale: state.scale,
        tx: state.tx,
        ty: state.ty,
      };
    }
  }

  state.drawerState = desktopLayout.matches && nextState === "peek" ? "timeline" : nextState;
  if (nextState !== "timeline") {
    state.studentPickerOpen = false;
    closeMoreMenu();
  }
  if (!restoreViewport && (nextState === "peek" || prevState === "detail") && state.savedPreExpandTransform) {
    const saved = state.savedPreExpandTransform;
    if (nextState === "peek") state.savedPreExpandTransform = null;
    setMapTransform(saved.scale, saved.tx, saved.ty, true);
  }

  updateUnlockedUI({ syncDrawer: false });
  syncDrawerPosition(true, fromGesture ? velocity : 0, !fromGesture);

  if (restoreViewport) {
    if (nextState === "peek") state.savedPreExpandTransform = null;
    setMapTransform(restoreViewport.scale, restoreViewport.tx, restoreViewport.ty, true);
  } else if (nextState === "detail" && targetRoomId) {
    avoidDrawerOcclusionForRoom(targetRoomId);
  }
}

function openLessonDetail(lessonUid, groupUids = null) {
  const lesson = state.schedule?.lessons.find((l) => l.lessonUid === lessonUid);
  if (!lesson) return;

  if (state.drawerState !== "detail") {
    state.drawerReturnState = state.drawerState;
  }
  state.selectedLessonUid = lessonUid;
  state.previewRouteUid = lessonUid;
  state.expandedSignals = new Set();

  if (groupUids && groupUids.length > 0) {
    state.detailGroupUids = groupUids;
  } else {
    const dayLessons = getDayLessons(state.selectedDate, true);
    if (lesson.roomId) {
      state.detailGroupUids = dayLessons
        .filter((l) => l.roomId === lesson.roomId)
        .map((l) => l.lessonUid);
    } else {
      state.detailGroupUids = dayLessons
        .filter((l) => l.mode === "online")
        .map((l) => l.lessonUid);
    }
  }

  setDrawerState("detail", lesson.roomId);
}

function openRoomDetail(roomId) {
  const dayLessons = getDayLessons(state.selectedDate, true).filter(
    (l) => l.roomId === roomId
  );
  if (dayLessons.length === 0) return;

  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  let chosen = dayLessons[0];
  if (state.selectedDate === todayYmd) {
    const current = dayLessons.find((l) => l.startMs <= nowMs && nowMs < l.endMs);
    const upcoming = dayLessons.find((l) => l.startMs > nowMs);
    chosen = current || upcoming || dayLessons[0];
  }

  openLessonDetail(
    chosen.lessonUid,
    dayLessons.map((l) => l.lessonUid)
  );
}

function openOnlineDetail() {
  const onlineLessons = getDayLessons(state.selectedDate, true).filter(
    (l) => l.mode === "online"
  );
  if (onlineLessons.length === 0) return;
  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  let chosen = onlineLessons[0];
  if (state.selectedDate === todayYmd) {
    const current = onlineLessons.find((l) => l.startMs <= nowMs && nowMs < l.endMs);
    const upcoming = onlineLessons.find((l) => l.startMs > nowMs);
    chosen = current || upcoming || onlineLessons[0];
  }
  openLessonDetail(
    chosen.lessonUid,
    onlineLessons.map((l) => l.lessonUid)
  );
}

function jumpToToday() {
  selectDate(getBjtParts().ymd, { userSelected: false });
  requestAnimationFrame(() => {
    const curBtn =
      domRefs.drawerBody?.querySelector('.timeline-row-btn[aria-current="true"]') ||
      domRefs.monthTimelineBody?.querySelector('.timeline-row-btn[aria-current="true"]');
    if (curBtn && typeof curBtn.scrollIntoView === "function") {
      curBtn.scrollIntoView({ block: "center", behavior: "auto" });
    }
  });
}

async function handleExportMonth() {
  if (!state.schedule) return;
  const monthYm = state.calendarMonth || (state.selectedDate ? state.selectedDate.slice(0, 7) : null);
  try {
    const gen = state.unlockGeneration;
    const result = await exportScheduleIcs(state.schedule, monthYm ? { month: monthYm } : {});
    if (!state.unlocked || gen !== state.unlockGeneration) return;
    if (result.aborted) return;
    showExportFeedback(`已生成 ${monthYm ? Number(monthYm.slice(5, 7)) + " 月" : ""}日历文件`, false);
  } catch {
    showExportFeedback("导出失败", true);
  }
}

function closeDetail(options = {}) {
  if (state.mapMode === "availability") {
    state.availSelectedRoomId = null;
    setDrawerState(state.drawerReturnState, null, options);
    return;
  }
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.detailGroupUids = [];
  state.expandedSignals = new Set();
  const returnTo = state.drawerReturnState || "peek";
  setDrawerState(returnTo, null, options);
}

// ===== Classroom Availability (Route A: de-identified occupancy) =====

function hasOccupancyData(date = state.selectedDate) {
  return Boolean(state.schedule?.classroomOccupancy?.activeRooms.length &&
    state.schedule.windowDays.some((day) => day.date === date));
}

function setMapMode(nextMode) {
  if (state.mapMode === nextMode && state.drawerState !== "detail") return;
  state.roomDetailViewport = null;
  state.mapMode = nextMode;
  state.selectedLessonUid = null;
  state.previewRouteUid = null;
  state.detailGroupUids = [];
  state.availSelectedRoomId = null;
  state.studentPickerOpen = false;
  state.exportMessage = null;
  const nextDrawerState = nextMode === "availability" && !desktopLayout.matches ? "peek" : "timeline";
  state.drawerReturnState = nextDrawerState;
  setMapTransform(1, 0, 0, false);
  setDrawerState(nextDrawerState);
  if (nextMode === "schedule" && state.autoFocusMap) focusDayOnMap();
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

function getEffectiveAvailMin(nowMs = Date.now()) {
  if (Number.isFinite(state.availTimeMin)) {
    return Math.max(0, Math.min(1439, state.availTimeMin));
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
  return {
    ...info, status: current ? "busy" : "free", nextStart,
    busyUntilStr: current ? formatMinToHhmm(current[1]) : null,
    freeUntilStr: !current && next ? formatMinToHhmm(nextStart) : null,
    freeMinutes: current ? 0 : (nextStart ?? 1440) - queryMin,
  };
}

function availabilityCategory(room, av) {
  return av.status === "free" ? (room.roomSize === "large" ? "freeLarge" : "freeSmall") : av.status;
}

function passesDuration(av) {
  return !state.availDuration || (av.status === "free" && av.freeMinutes >= state.availDuration);
}

function computeAvailabilitySummary(queryMin) {
  const summary = { freeLarge: [], freeSmall: [], busy: [], disabled: [] };
  for (const room of rooms) {
    const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
    if (av.status !== "unknown" && passesDuration(av)) {
      summary[availabilityCategory(room, av)].push({ room, av });
    }
  }
  return summary;
}

function openAvailRoomDetail(roomId) {
  if (state.mapMode !== "availability") setMapMode("availability");
  if (state.drawerState !== "detail") state.drawerReturnState = state.drawerState;
  state.availSelectedRoomId = roomId;
  setDrawerState("detail", roomId);
}

function stepAvailTime(deltaMin) {
  state.availTimeMin = Math.max(0, Math.min(1439, getEffectiveAvailMin() + deltaMin));
  updateUnlockedUI();
}

function updateMapModeChrome() {
  domRefs.mapModeToggle.dataset.mode = state.mapMode;
  domRefs.mapModeToggle.querySelectorAll(".map-mode-btn").forEach((btn) => {
    const active = btn.dataset.mode === state.mapMode;
    btn.setAttribute("aria-selected", String(active));
    btn.tabIndex = active ? 0 : -1;
    btn.classList.toggle("is-active", active);
  });
  domRefs.mapStage.dataset.mapMode = state.mapMode;
  const items = state.mapMode === "availability"
    ? [["is-free-large", "空大"], ["is-free-small", "空小"], ["is-busy", "占用"], ["is-disabled", "停用"]]
    : [["is-large", "大教室"], ["is-small", "小教室"], ["is-live", "进行中"], ["is-online", "工位"]];
  domRefs.mapLegend.replaceChildren(...items.map(([cls, label]) =>
    htmlEl("span", { class: "map-legend-item" }, [
      htmlEl("span", { class: `map-legend-swatch ${cls}` }), label,
    ])
  ));
  const bar = domRefs.availBar;
  const visible = state.mapMode === "availability" && hasOccupancyData();
  bar.hidden = !visible;
  if (!visible) return;
  const queryMin = getEffectiveAvailMin();
  const time = bar.querySelector("input");
  if (time) {
    if (document.activeElement !== time) time.value = formatMinToHhmm(queryMin);
    bar.querySelector("select").value = String(state.availDuration);
    return;
  }
  const timeInput = htmlEl("input", { type: "time", value: formatMinToHhmm(queryMin),
    "aria-label": "查询时刻",
    onChange: (ev) => {
      if (!ev.target.value) return;
      state.availTimeMin = parseHhmmToMin(ev.target.value);
      updateUnlockedUI();
    },
  });
  const duration = htmlEl("select", { "aria-label": "连续空闲时长",
    onChange: (ev) => {
      state.availDuration = Number(ev.target.value);
      if (state.availDuration && ["busy", "disabled"].includes(state.availCategory)) state.availCategory = null;
      updateUnlockedUI();
    },
  }, [[0, "不限时长"], [30, "30分钟"], [60, "1小时"], [90, "1.5小时"], [120, "2小时"], [180, "3小时"]]
    .map(([value, text]) => htmlEl("option", { value: String(value), text })));
  duration.value = String(state.availDuration);
  const step = (text, label, delta) => htmlEl("button", {
    type: "button", text, "aria-label": label, onClick: () => stepAvailTime(delta),
  });
  bar.replaceChildren(step("−", "提前一小时", -60), timeInput, step("+", "推后一小时", 60),
    htmlEl("button", { type: "button", text: "现在", onClick: () => {
      state.availTimeMin = null;
      timeInput.value = formatMinToHhmm(getEffectiveAvailMin());
      updateUnlockedUI();
    } }), duration);
}

function drawSelectedRoom(layer, room) {
  const [x, y, width, height] = room.rect;
  for (const className of ["fp-room-selected-underlay", "fp-room-selected-stroke"]) {
    layer.appendChild(svgEl("rect", { class: className, x, y, width, height, rx: 3 }));
  }
}

function roomLabelPair(room, detailScale, labeledX, labeledY) {
  return {
    "data-detail-scale": detailScale,
    "data-plain-x": room.labelPos[0],
    "data-plain-y": room.labelPos[1],
    "data-labeled-x": labeledX,
    "data-labeled-y": labeledY,
  };
}

function renderAvailabilityMapLayers(itinerary, nowMs) {
  const gStates = domRefs.svg.querySelector("#layer-room-states");
  const gRoutes = domRefs.svg.querySelector("#layer-routes");
  const gLabels = domRefs.svg.querySelector("#layer-labels-and-markers");
  const gHits = domRefs.svg.querySelector("#layer-hit-areas");

  gStates.innerHTML = "";
  gRoutes.innerHTML = "";
  gLabels.innerHTML = "";
  gHits.innerHTML = "";

  if (domRefs.routeStatusPill) {
    domRefs.routeStatusPill.hidden = true;
    domRefs.routeStatusPill.innerHTML = "";
  }
  const hallElAvail = domRefs.svg.querySelector('[data-landmark="电梯厅"]');
  if (hallElAvail) {
    hallElAvail.setAttribute("x", 490);
    hallElAvail.setAttribute("y", 1030);
  }

  const queryMin = getEffectiveAvailMin(nowMs);
  const filterActive = Boolean(state.availCategory || state.availDuration);
  for (const room of rooms) {
    const [x, y, w, h] = room.rect;
    const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
    const isSelected = state.availSelectedRoomId === room.id;
    const matches = (!state.availCategory || availabilityCategory(room, av) === state.availCategory) && passesDuration(av);
    const isMatch = filterActive && matches && av.status !== "unknown";
    const hasMyLesson = itinerary.roomSummaries.has(room.id);

    let cls = "fp-room-avail-free-small";
    if (av.status === "unknown") cls = "fp-room-avail-unknown";
    else if (av.status === "disabled") cls = "fp-room-avail-disabled";
    else if (av.status === "busy") cls = "fp-room-avail-busy";
    else if (room.roomSize === "large") cls = "fp-room-avail-free-large";

    gStates.appendChild(
      svgEl("rect", {
        class: cls,
        "data-avail-state": av.status,
        "data-room-id": room.id,
        x,
        y,
        width: w,
        height: h,
        rx: 2,
      })
    );

    if (isSelected) {
      drawSelectedRoom(gStates, room);
    } else if (isMatch) {
      const bounds = { x, y, width: w, height: h, rx: 2 };
      if (av.status === "busy") gStates.appendChild(svgEl("rect", { ...bounds, class: "fp-room-avail-match-underlay" }));
      gStates.appendChild(svgEl("rect", { ...bounds, class: "fp-room-avail-match" }));
    }

    const isOnDark = av.status === "busy";
    const labelCls = isOnDark
      ? "fp-room-label is-on-dark"
      : av.status === "disabled"
        ? "fp-room-label is-avail-disabled"
        : av.status === "unknown"
          ? "fp-room-label is-avail-unknown"
          : "fp-room-label is-active";

    const land = isMapLandscape();
    const screenW = land ? h : w;
    const screenH = land ? w : h;
    const showSub =
      screenH >= 74 &&
      screenW >= 82 &&
      ((isOnDark && av.busyUntilStr) || av.labNote);
    const labelX = room.labelPos[0] + (showSub && land ? 14 : 0);
    const labelY = room.labelPos[1] - (showSub && !land ? 16 : 0);
    const detailScale = Math.max(36 / screenW, 22 / screenH);

    gLabels.appendChild(
      svgEl(
        "text",
        {
          class: labelCls,
          "data-room-label": room.id,
          "data-size": room.roomSize,
          "data-max-label-units": w / (room.id.length * 0.74),
          "data-max-label-landscape": h / (room.id.length * 0.74),
          x: labelX,
          y: labelY,
          "data-base-px": "10.5",
          ...(showSub ? roomLabelPair(room, detailScale, labelX, labelY) : {}),
        },
        room.id
      )
    );

    if (showSub) {
      const subText = isOnDark && av.busyUntilStr
        ? `至${av.busyUntilStr}`
        : av.labNote
          ? "实验"
          : "";
      if (subText) {
        gLabels.appendChild(
          svgEl(
            "text",
            {
              class: isOnDark ? "fp-avail-sub is-on-dark" : "fp-avail-sub",
              x: room.labelPos[0] - (land ? 18 : 0),
              y: room.labelPos[1] + (land ? 0 : 20),
              "data-base-px": screenW < 112 ? "6.5" : "7.5",
              "data-detail-scale": detailScale,
            },
            subText
          )
        );
      }
    }

    // Quiet dot marking rooms where owner personally has a class today
    if (hasMyLesson) {
      gLabels.appendChild(
        svgEl("circle", {
          class: isOnDark ? "fp-avail-mine-dot is-on-dark" : "fp-avail-mine-dot",
          cx: x + w - 16,
          cy: y + 16,
          r: 7,
        })
      );
    }

    // All 63 rooms are tappable in availability mode
    const statusLabel =
      av.status === "unknown" ? "暂无数据" : av.status === "disabled"
        ? "停用，未开放排课"
        : av.status === "busy"
          ? `占用至 ${av.busyUntilStr}`
          : av.freeUntilStr
            ? `空闲至 ${av.freeUntilStr}`
            : "全天空闲";
    const hit = svgEl("rect", {
      class: "fp-hit-room",
      "data-room-id": room.id,
      x,
      y,
      width: w,
      height: h,
      tabindex: "0",
      role: "button",
      "aria-label": `${room.id}，${room.roomSize === "large" ? "大教室" : "小教室"}，${statusLabel}`,
    });
    hit.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openAvailRoomDetail(room.id);
    });
    hit.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openAvailRoomDetail(room.id);
      }
    });
    gHits.appendChild(hit);
  }
}

function availabilityStatusText(av) {
  if (av.status === "unknown") return "暂无占用数据";
  if (av.status === "disabled") return "停用 · 未开放排课";
  if (av.status === "busy") return `占用至 ${av.busyUntilStr}`;
  return av.freeUntilStr ? `空闲至 ${av.freeUntilStr}` : "当日后续无占用";
}

function renderStayPlanCard(inTimeline = false) {
  if (!state.schedule || !state.selectedDate) return null;
  const plan = computeRoomStayPlans(state.schedule, state.selectedDate);
  if (!plan.ok || !plan.physLessons || plan.physLessons.length < 2) return null;
  const rec = plan.recommended;
  if (!rec) return null;

  const isOptimal = plan.status === "already_optimal";
  const summaryMeta = isOptimal
    ? "原排课已零换房"
    : `换${rec.switches}次${rec.savingsPct > 0 ? ` · 省${rec.savingsPct}%` : ""}${rec.unverifiedOmoRooms.length ? " · 核OMO" : ""}`;

  const card = htmlEl("section", {
    class: inTimeline ? "stay-plan-card in-timeline" : "stay-plan-card",
    "aria-label": "当日留堂最优方案",
  });
  const toggleBtn = htmlEl("button", {
    type: "button",
    class: "stay-plan-head",
    "aria-expanded": String(state.stayPlanExpanded),
    onClick: () => {
      state.stayPlanExpanded = !state.stayPlanExpanded;
      updateUnlockedUI();
    },
  }, [
    htmlEl("span", { class: "stay-plan-badge", text: "留堂最优" }),
    htmlEl("strong", { class: "stay-plan-chain", text: rec.chain }),
    htmlEl("span", { class: "stay-plan-meta", text: summaryMeta }),
    htmlEl("span", { class: "stay-plan-chevron", "aria-hidden": "true", text: state.stayPlanExpanded ? "▴" : "▾" }),
  ]);
  card.appendChild(toggleBtn);

  if (state.stayPlanExpanded) {
    const body = htmlEl("div", { class: "stay-plan-body" });
    const list = plan.plans.length ? plan.plans : [plan.baseline];
    for (const item of list.slice(0, 4)) {
      const isRec = item.seq.join("|") === rec.seq.join("|");
      const metaParts = [`换${item.switches}次`];
      if (item.savingsPct > 0) metaParts.push(`省${item.savingsPct}%`);
      if (item.unverifiedOmoRooms.length) metaParts.push(`⚠️${item.unverifiedOmoRooms.join("/")}核OMO`);
      const chips = htmlEl("div", { class: "stay-plan-chips" }, item.uniqueRooms.map((rid) =>
        htmlEl("button", {
          type: "button",
          class: "stay-plan-room-btn",
          text: rid,
          "aria-label": `查看 ${rid} 教室占用`,
          onClick: (ev) => {
            ev.stopPropagation();
            openAvailRoomDetail(rid);
          },
        })
      ));
      body.appendChild(htmlEl("div", { class: isRec ? "stay-plan-row is-rec" : "stay-plan-row" }, [
        htmlEl("div", { class: "stay-plan-row-main" }, [
          htmlEl("span", { class: "stay-plan-tag", text: `${isRec ? "★ " : ""}${item.tag}` }),
          htmlEl("strong", { class: "stay-plan-seq", text: item.chain }),
          htmlEl("span", { class: "stay-plan-row-meta", text: metaParts.join(" · ") }),
        ]),
        chips,
      ]));
    }
    if (rec.releaseRooms.length) {
      body.appendChild(htmlEl("div", {
        class: "stay-plan-foot",
        text: `可释放原房：${rec.releaseRooms.join("、")}`,
      }));
    }
    card.appendChild(body);
  }
  return card;
}

function renderAvailPeekView(nowMs) {
  const wrap = htmlEl("div", { class: "avail-peek" });
  if (!hasOccupancyData()) {
    wrap.appendChild(htmlEl("p", { class: "timeline-empty", text: "暂无占用数据" }));
    return wrap;
  }
  const stayCard = renderStayPlanCard();
  const summary = computeAvailabilitySummary(getEffectiveAvailMin(nowMs));
  const stats = htmlEl("div", { class: "avail-stats", role: "group", "aria-label": "教室状态筛选" });
  for (const [key, label] of availabilityGroups) {
    stats.appendChild(htmlEl("button", { type: "button", class: `avail-stat is-${key}`,
      "data-focus-key": `availability-${key}`,
      "aria-pressed": String(state.availCategory === key),
      onClick: (event) => {
        state.availCategory = state.availCategory === key ? null : key;
        updateUnlockedUI();
        if (event.detail === 0) domRefs.drawerBody.querySelector(`.avail-stat.is-${key}`)?.focus();
      },
    }, [htmlEl("span", { text: label }), htmlEl("strong", { text: String(summary[key].length) })]));
  }
  const filtered = state.availCategory ? summary[state.availCategory] : Object.values(summary).flat();
  const list = htmlEl("div", { class: "avail-room-list timeline-scroll" });
  for (const { room, av } of filtered) {
    list.appendChild(htmlEl("button", { type: "button", class: "avail-room-row",
      "data-room-id": room.id, onClick: () => openAvailRoomDetail(room.id),
    }, [
      htmlEl("strong", { text: room.id }),
      htmlEl("span", { text: room.name || (room.roomSize === "large" ? "大教室" : "小教室") }),
      htmlEl("span", { class: "avail-row-state", text: availabilityStatusText(av) }),
    ]));
  }
  if (!filtered.length) list.appendChild(htmlEl("p", { class: "timeline-empty", text: "没有符合条件的教室" }));
  if (stayCard) wrap.append(stayCard, stats, list);
  else wrap.append(stats, list);
  return wrap;
}

function renderAvailDetailView(container, itinerary, nowMs) {
  const room = getRoomById(state.availSelectedRoomId);
  if (!room) {
    container.appendChild(renderAvailPeekView(nowMs));
    return;
  }
  const queryMin = getEffectiveAvailMin(nowMs);
  const av = getRoomAvailabilityAt(room.id, state.selectedDate, queryMin);
  const wrap = htmlEl("div", { class: "detail-view avail-detail" });

  const badges = [
    htmlEl("span", {
      class: "avail-meta-badge",
      text: room.roomSize === "large" ? "大教室" : "小教室",
    }),
  ];
  if (av.labNote) {
    badges.push(htmlEl("span", { class: "avail-meta-badge is-lab", text: av.labNote }));
  }

  const statusText = availabilityStatusText(av);
  const statusCls = `avail-status-line is-${av.status}`;

  wrap.appendChild(
    htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", {
        type: "button",
        class: "detail-back-btn",
        text: "‹ 返回教室闲忙",
        onClick: () => closeDetail(),
      }),
    ])
  );

  wrap.appendChild(
    htmlEl("div", { class: "avail-detail-head" }, [
      htmlEl("div", { class: "avail-detail-title-row" }, [
        htmlEl("span", { class: "avail-detail-room", text: room.id }),
        room.name ? htmlEl("span", { class: "avail-room-alias", text: room.name }) : null,
        ...badges,
      ]),
      htmlEl("div", { class: statusCls, text: statusText }),
    ])
  );

  if (av.status === "free" || av.status === "busy") {
    const startBound = 0;
    const endBound = 1440;
    const span = endBound - startBound;
    const bar = htmlEl("div", { class: "avail-daybar", "aria-label": "00:00–24:00 占用时间轴" });
    for (const [sMin, eMin] of av.busy) {
      const sStr = formatMinToHhmm(sMin);
      const eStr = formatMinToHhmm(eMin);
      const cs = Math.max(startBound, sMin);
      const ce = Math.min(endBound, eMin);
      if (ce <= cs) continue;
      const left = ((cs - startBound) / span) * 100;
      const width = ((ce - cs) / span) * 100;
      bar.appendChild(
        htmlEl("span", {
          class: "avail-daybar-busy",
          title: `${sStr}–${eStr}`,
          style: `left:${left.toFixed(2)}%;width:${width.toFixed(2)}%`,
        })
      );
    }
    if (queryMin >= startBound && queryMin <= endBound) {
      const pinLeft = ((queryMin - startBound) / span) * 100;
      bar.appendChild(
        htmlEl("span", {
          class: "avail-daybar-now",
          style: `left:${pinLeft.toFixed(2)}%`,
        })
      );
    }
    wrap.appendChild(bar);
    wrap.appendChild(
      htmlEl("div", { class: "avail-daybar-ticks" }, [
        ...["00:00", "06:00", "12:00", "18:00", "24:00"].map((text) => htmlEl("span", { text })),
      ])
    );

    wrap.appendChild(htmlEl("p", { class: "avail-next",
      text: av.nextStart === null ? "当日后续无占用" : `下次占用 ${formatMinToHhmm(av.nextStart)}`,
    }));
    // Compact slot list
    if (av.slots.length > 0) {
      const list = htmlEl("div", { class: "avail-slot-list" });
      for (const [, , sStr, eStr, kind] of av.slots) {
        list.appendChild(
          htmlEl("div", { class: "avail-slot-item" }, [
            htmlEl("span", { class: "avail-slot-time", text: `${sStr}–${eStr}` }),
            htmlEl("span", { class: "avail-slot-kind", text: kind === 1 ? "预约/占房" : "排课占用" }),
          ])
        );
      }
      wrap.appendChild(list);
    } else {
      wrap.appendChild(htmlEl("div", { class: "avail-empty-hint", text: "当天无排课或占房记录" }));
    }
  }

  // Show owner's own lessons in this room if any
  const mine = itinerary.roomSummaries.get(room.id);
  if (mine && mine.items.length > 0) {
    const mineBox = htmlEl("div", { class: "avail-mine-box" });
    mineBox.appendChild(htmlEl("span", { class: "avail-mine-label", text: "我今日此房课程：" }));
    mineBox.appendChild(
      htmlEl("span", {
        text: mine.items.map((it) => `${it.lesson.startTime}–${it.lesson.endTime} ${it.lesson.displayName}`).join(" · "),
      })
    );
    wrap.appendChild(mineBox);
  }

  wrap.classList.add("detail-scroll");
  container.appendChild(wrap);
}

function bindDrawerGestures() {
  const header = domRefs.drawerHeader;
  const drawer = domRefs.drawer;
  if (!header || !drawer) return;
  drawer.addEventListener("transitionend", (event) => {
    if (event.target === drawer && event.propertyName === "transform") onDrawerSettled();
  });

  let startClientY = 0;
  let startTranslateY = 0;
  let currentDelta = 0;
  let samples = [];
  let activePointerId = null;
  let dragMetrics = null;
  let dragFrame = null;

  const computeReleaseVelocity = () => {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    let first = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      first = samples[i];
      if (last.t - first.t >= 40) break;
    }
    const dtSec = (last.t - first.t) / 1000;
    if (dtSec <= 0.001) return 0;
    const v = (last.y - first.y) / dtSec;
    return Math.max(-650, Math.min(650, v));
  };

  const beginDrag = (clientY) => {
    stopDrawerSpring();
    if (drawer.classList.contains("is-css-fallback")) {
      drawerSpring.x = new DOMMatrixReadOnly(getComputedStyle(drawer).transform).m42;
      drawer.classList.remove("is-css-fallback");
    }
    drawerSpring.dragging = true;
    startClientY = clientY;
    startTranslateY = drawerSpring.x;
    dragMetrics = computeDrawerMetrics();
    currentDelta = 0;
    samples = [{ y: clientY, t: performance.now() }];
  };

  const moveDrag = (clientY) => {
    if (!drawerSpring.dragging) return;
    currentDelta = clientY - startClientY;
    const now = performance.now();
    samples.push({ y: clientY, t: now });
    while (samples.length > 6 && now - samples[0].t > 90) {
      samples.shift();
    }
    if (prefersReducedMotion() || dragFrame !== null) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = null;
      if (!drawerSpring.dragging) return;
      drawerSpring.x = Math.max(dragMetrics.minY, Math.min(dragMetrics.maxY, startTranslateY + currentDelta));
      setDrawerTranslateY(drawerSpring.x);
    });
  };

  const cancelDrag = () => {
    if (!drawerSpring.dragging) return;
    drawerSpring.dragging = false;
    activePointerId = null;
    syncDrawerPosition(true, 0, false);
  };

  const endDrag = () => {
    if (!drawerSpring.dragging) return;
    drawerSpring.dragging = false;
    activePointerId = null;
    const velocity = computeReleaseVelocity();

    const swipedUp = currentDelta < -28 || (currentDelta < -10 && velocity < -320);
    const swipedDown = currentDelta > 28 || (currentDelta > 10 && velocity > 320);

    if (Math.abs(currentDelta) >= 12) {
      // A completed drag can synthesize a click on the handle.
      const suppress = (ev) => ev.stopImmediatePropagation();
      header.addEventListener("click", suppress, { capture: true, once: true });
      setTimeout(() => header.removeEventListener("click", suppress, true), 100);
    }

    if (swipedUp && state.drawerState === "peek") {
      setDrawerState("timeline", null, { velocity, fromGesture: true });
      return;
    }
    if (swipedDown) {
      if (state.drawerState === "detail") {
        closeDetail({ velocity, fromGesture: true });
        return;
      }
      if (state.drawerState === "timeline") {
        setDrawerState("peek", null, { velocity, fromGesture: true });
        return;
      }
    }

    if (Math.abs(currentDelta) > 2) {
      syncDrawerPosition(true, velocity, false);
    }
  };

  header.addEventListener("pointerdown", (ev) => {
    if (desktopLayout.matches || ev.button !== 0 || ev.target.closest(".drawer-close-btn")) return;
    activePointerId = ev.pointerId;
    const capture = ev.target.closest(".drawer-grabber-btn") || header;
    capture.setPointerCapture(ev.pointerId);
    beginDrag(ev.clientY);
  });
  header.addEventListener("pointermove", (ev) => {
    if (drawerSpring.dragging && (activePointerId === null || ev.pointerId === activePointerId)) {
      moveDrag(ev.clientY);
    }
  });
  header.addEventListener("pointerup", (ev) => {
    if (activePointerId === null || ev.pointerId === activePointerId) endDrag();
  });
  header.addEventListener("pointercancel", cancelDrag);

  // Pull-down from top of internal list to collapse drawer
  let listStartY = 0;
  let listPulling = false;
  drawer.addEventListener(
    "touchstart",
    (ev) => {
      if (desktopLayout.matches || state.drawerState === "peek") return;
      const scrollEl = domRefs.drawerBody?.querySelector(
        ".timeline-scroll, .detail-scroll, .student-picker"
      );
      if (!scrollEl || !scrollEl.contains(ev.target)) return;
      if (scrollEl.scrollTop <= 0 && ev.touches.length === 1) {
        listStartY = ev.touches[0].clientY;
        listPulling = true;
      } else {
        listPulling = false;
      }
    },
    { passive: true }
  );

  drawer.addEventListener(
    "touchmove",
    (ev) => {
      if (!listPulling || ev.touches.length !== 1) return;
      const dy = ev.touches[0].clientY - listStartY;
      if (dy > 12) {
        if (!drawerSpring.dragging) beginDrag(listStartY);
        moveDrag(ev.touches[0].clientY);
      } else if (dy < -4) {
        listPulling = false;
      }
    },
    { passive: true }
  );

  drawer.addEventListener("touchend", () => {
    listPulling = false;
    if (drawerSpring.dragging) endDrag();
  });

  drawer.addEventListener("touchcancel", () => {
    listPulling = false;
    if (drawerSpring.dragging) cancelDrag();
  });
}

// ===== Rendering: Date Bar, Map Dynamic Layers, Online Island, Drawer =====

function updateUnlockedUI({ syncDrawer = true, clockTick = false } = {}) {
  if (!state.unlocked || !state.schedule) return;
  const nowMs = Date.now();
  const fullDayLessons = getDayLessons(state.selectedDate, false);
  const visibleDayLessons = getDayLessons(state.selectedDate, true);
  const focusInfo = getFocusLessonInfo(state.selectedDate, visibleDayLessons, nowMs);
  state.hasCurrentAndNext = Boolean(
    focusInfo.kind === "current" && focusInfo.nextLesson
  );
  const priorityUid =
    state.selectedLessonUid ||
    (focusInfo.lesson ? focusInfo.lesson.lessonUid : null);
  const itinerary = buildDayItinerary(fullDayLessons, priorityUid);
  if (state.filterStudentId) {
    for (const room of itinerary.roomSummaries.values()) {
      const matches = room.items.filter(it => it.lesson.studentIds.includes(state.filterStudentId));
      if (!matches.length) continue;
      const item = matches.find(it => it.lesson.lessonUid === priorityUid) || matches[0];
      room.displaySeq = item.seq;
      room.displayCount = 1;
      room.hasOmo = matches.some(it => it.lesson.mode === "omo");
    }
  }

  renderDateBar(nowMs);
  updateMapModeChrome(nowMs);
  renderMonthTimelinePane(itinerary, visibleDayLessons, focusInfo);
  renderMapDynamicLayers(itinerary, focusInfo, nowMs);
  renderOnlineIsland(itinerary, focusInfo);
  renderDrawer(itinerary, visibleDayLessons, focusInfo, nowMs, clockTick);
  updateDynamicLabelSizes();
  if (syncDrawer && drawerSpring.initialized && !drawerSpring.dragging && !drawerSpring.rafId) {
    syncDrawerPosition(false);
  }
}

function renderDateBar(nowMs) {
  const grid = domRefs.dateBarGrid;
  if (!grid || !state.schedule) return;

  const todayYmd = getBjtParts(nowMs).ymd;
  const activeMonth = state.calendarMonth || (state.selectedDate || todayYmd).slice(0, 7);
  state.calendarMonth = activeMonth;

  if (domRefs.shellEl) {
    domRefs.shellEl.setAttribute("data-cal-expanded", String(state.calendarExpanded));
  }
  if (domRefs.dateBar) {
    domRefs.dateBar.setAttribute("data-expanded", String(state.calendarExpanded));
  }
  if (domRefs.calMonthTitle) {
    domRefs.calMonthTitle.textContent = formatMonthTitle(activeMonth);
  }
  if (domRefs.calToggleBtn) {
    domRefs.calToggleBtn.textContent = state.calendarExpanded ? "平面图" : "月历";
    domRefs.calToggleBtn.setAttribute(
      "aria-label",
      state.calendarExpanded ? "收起月历回到平面图" : "展开月历"
    );
    domRefs.calToggleBtn.setAttribute("aria-expanded", String(state.calendarExpanded));
    domRefs.calToggleBtn.classList.toggle("is-active", state.calendarExpanded);
  }
  domRefs.prevMonthBtn.setAttribute("aria-label", state.calendarExpanded ? "上个月" : "上一天");
  domRefs.nextMonthBtn.setAttribute("aria-label", state.calendarExpanded ? "下个月" : "下一天");
  const freshness = formatFreshnessText();
  const exportStatus = domRefs.calExportFeedback;
  if (exportStatus) {
    exportStatus.hidden = !state.exportMessage || (!state.calendarExpanded && state.mapMode === "schedule" && state.drawerState === "timeline");
    exportStatus.textContent = state.exportMessage || "";
  }
  if (domRefs.calFreshness) {
    domRefs.calFreshness.textContent = freshness.text;
    domRefs.calFreshness.className = freshness.update
      ? "freshness-tag is-update"
      : freshness.offline
        ? "freshness-tag is-offline"
        : freshness.refreshing
          ? "freshness-tag is-refreshing"
          : "freshness-tag";
    domRefs.calFreshness.setAttribute("aria-busy", String(Boolean(freshness.refreshing)));
    domRefs.calFreshness.setAttribute("aria-disabled", String(Boolean(freshness.refreshing)));
  }
  const dates = state.calendarExpanded
    ? getMonthGridDates(activeMonth)
    : getWeekDates(state.selectedDate || todayYmd);
  const datesKey = `${state.calendarExpanded ? "M" : "W"}:${activeMonth}:${dates.join(",")}`;
  const existingWeek = domRefs.dayDatesKey === datesKey && !state.calendarExpanded;
  const previousDate = grid.querySelector('[aria-pressed="true"]')?.dataset.date;

  if (domRefs.dayDatesKey !== datesKey || !domRefs.dayButtons?.length) {
    for (const oldBtn of domRefs.dayButtons || []) {
      oldBtn.remove();
    }
    domRefs.dayButtons = [];
    domRefs.dayDatesKey = datesKey;

    for (const dateYmd of dates) {
      const numEl = htmlEl("span", {
        class: "day-num",
        text: String(Number(dateYmd.slice(8, 10))),
      });
      const numWrap = htmlEl("span", { class: "day-num-wrap" }, [
        numEl,
        htmlEl("span", { class: "day-today-dot", "aria-hidden": "true" }),
      ]);
      const capsulesEl = htmlEl("span", { class: "day-capsules", "aria-hidden": "true" });
      const btn = htmlEl(
        "button",
        {
          type: "button",
          class: "day-btn",
          "data-date": dateYmd,
          onClick: () => selectDate(dateYmd),
        },
        [htmlEl("span", { class: "day-weekday", text: ["日", "一", "二", "三", "四", "五", "六"][new Date(`${dateYmd}T00:00:00Z`).getUTCDay()] }),
          numWrap, capsulesEl]
      );
      btn._capsulesEl = capsulesEl;
      domRefs.dayButtons.push(btn);
      grid.appendChild(btn);
    }
  }

  dates.forEach((dateYmd, idx) => {
    const btn = domRefs.dayButtons[idx];
    if (!btn) return;
    const counts = getDayModeCounts(dateYmd, true);
    const isSelected = dateYmd === state.selectedDate;
    const isToday = dateYmd === todayYmd;
    const isOutside = state.calendarExpanded && !dateYmd.startsWith(`${activeMonth}-`);

    btn.setAttribute("aria-pressed", String(isSelected));
    if (!isSelected) delete btn.dataset.selectMotion;
    else if (existingWeek && previousDate && previousDate !== dateYmd) btn.dataset.selectMotion = "true";
    if (isToday) btn.setAttribute("aria-current", "date");
    else btn.removeAttribute("aria-current");
    btn.setAttribute("aria-label", formatDayAriaLabel(dateYmd, counts, isToday));
    btn.setAttribute("data-today", String(isToday));
    btn.setAttribute("data-empty", String(counts.total === 0));
    btn.setAttribute("data-outside-month", String(isOutside));

    const capWrap = btn._capsulesEl;
    capWrap.innerHTML = "";
    if (counts.offline > 0) {
      capWrap.appendChild(
        htmlEl("span", { class: "day-capsule is-offline", text: String(counts.offline) })
      );
    }
    if (counts.online > 0) {
      capWrap.appendChild(
        htmlEl("span", { class: "day-capsule is-online", text: String(counts.online) })
      );
    }
  });
}

function renderMonthTimelinePane(itinerary, visibleDayLessons, focusInfo) {
  if (!state.calendarExpanded || !domRefs.monthTimelineBody) return;
  const dateStr = state.selectedDate || getBjtParts().ymd;
  const [, mm, dd] = dateStr.split("-").map(Number);
  const wdIdx = new Date(Date.UTC(Number(dateStr.slice(0, 4)), mm - 1, dd)).getUTCDay();
  const wdLabels = ["日", "一", "二", "三", "四", "五", "六"];
  const inSyncedWindow = state.schedule.windowDays.some((d) => d.date === dateStr);

  if (domRefs.monthTimelineDate) {
    domRefs.monthTimelineDate.textContent = `${mm}月${dd}日 周${wdLabels[wdIdx]}`;
  }

  const body = domRefs.monthTimelineBody;
  body.innerHTML = "";

  if (!inSyncedWindow && visibleDayLessons.length === 0) {
    body.appendChild(htmlEl("div", { class: "timeline-empty", text: "当天无课（超出已同步范围）" }));
    return;
  }
  if (visibleDayLessons.length === 0) {
    body.appendChild(htmlEl("div", { class: "timeline-empty", text: "当天无课" }));
    return;
  }

  const list = buildTimelineListElement(itinerary, visibleDayLessons, focusInfo, (lessonUid) => {
    state.selectedLessonUid = lessonUid;
    state.previewRouteUid = lessonUid;
    state.calendarExpanded = false;
    openLessonDetail(lessonUid);
    requestAnimationFrame(() => {
      updateSvgBaseScale();
      updateDynamicLabelSizes();
      syncDrawerPosition(false);
      positionOnlineIsland();
    });
  });
  body.appendChild(list);
}

function renderMapDynamicLayers(itinerary, focusInfo, nowMs) {
  if (state.mapMode === "availability") {
    renderAvailabilityMapLayers(itinerary, nowMs);
    return;
  }
  const gStates = domRefs.svg.querySelector("#layer-room-states");
  const gRoutes = domRefs.svg.querySelector("#layer-routes");
  const gLabels = domRefs.svg.querySelector("#layer-labels-and-markers");
  const gHits = domRefs.svg.querySelector("#layer-hit-areas");

  gStates.innerHTML = "";
  gRoutes.innerHTML = "";
  gLabels.innerHTML = "";
  gHits.innerHTML = "";

  const filterActive = Boolean(state.filterStudentId);
  const matchingUids = new Set(
    getDayLessons(state.selectedDate, true).map((l) => l.lessonUid)
  );
  const fullDayLessons = itinerary.lessons.map((it) => it.lesson);

  const todayYmd = getBjtParts(nowMs).ymd;
  const isToday = state.selectedDate === todayYmd;

  // Live/ongoing room ONLY when viewing today and lesson is currently in progress
  const liveLesson =
    isToday && focusInfo.kind === "current" && focusInfo.lesson
      ? focusInfo.lesson
      : null;
  const liveRoomId = liveLesson && liveLesson.roomId ? liveLesson.roomId : null;

  const selectedLesson = state.selectedLessonUid
    ? itinerary.byUid.get(state.selectedLessonUid)?.lesson || null
    : null;
  const selectedRoomId =
    selectedLesson && selectedLesson.roomId ? selectedLesson.roomId : null;

  // Default single "next route" target:
  // - Manual preview (previewRouteUid) overrides temporarily until cleared/closed
  // - On today with live lesson + next lesson -> nextLesson
  // - On today before first/next lesson -> focusInfo.lesson (upcoming)
  // - On other dates -> first lesson of that day
  const isPreview = Boolean(
    state.previewRouteUid && itinerary.byUid.has(state.previewRouteUid)
  );
  let defaultRouteUid = null;
  if (isToday) {
    if (focusInfo.kind === "current" && focusInfo.nextLesson) {
      defaultRouteUid = focusInfo.nextLesson.lessonUid;
    } else if (focusInfo.kind === "upcoming" && focusInfo.lesson) {
      defaultRouteUid = focusInfo.lesson.lessonUid;
    }
  } else if (fullDayLessons.length > 0) {
    defaultRouteUid = fullDayLessons[0].lessonUid;
  }

  const routeTargetUid = isPreview ? state.previewRouteUid : defaultRouteUid;
  const showPreviewBanner = isPreview && routeTargetUid !== defaultRouteUid;
  const singleRoute = computeSingleRoute(fullDayLessons, routeTargetUid);

  // Move 电梯厅 label slightly away when route crosses hall or starts from lobby origin
  const crossesHall =
    singleRoute.kind === "route" &&
    ((singleRoute.leg.nodes.includes("286_1030") && singleRoute.leg.nodes.includes("694_1030")) ||
      singleRoute.originKind === "lobby");
  const hallEl = domRefs.svg.querySelector('[data-landmark="电梯厅"]');
  if (hallEl) {
    if (isMapLandscape()) {
      hallEl.setAttribute("x", crossesHall ? 442 : 490);
      hallEl.setAttribute("y", 1030);
    } else {
      hallEl.setAttribute("x", 490);
      hallEl.setAttribute("y", crossesHall ? 998 : 1030);
    }
  }

  state.lastSelectedRoomId = selectedRoomId;

  for (const [roomId, summary] of itinerary.roomSummaries) {
    const room = getRoomById(roomId);
    if (!room) continue;
    const [x, y, width, height] = room.rect;
    const matches = !filterActive || summary.items.some((it) => matchingUids.has(it.lesson.lessonUid));
    if (!matches) continue;
    const live = roomId === liveRoomId;
    const selected = roomId === selectedRoomId;
    const className = live ? "fp-room-live" : `fp-room-active is-${room.roomSize}`;
    gStates.appendChild(svgEl("rect", {
      class: className, "data-room-id": roomId,
      "data-state": live ? (selected ? "live-selected" : "live") : (selected ? "selected" : "active"),
      x, y, width, height, rx: 2,
    }));
    if (!live && matches) gStates.appendChild(svgEl("circle", {
      class: "fp-today-corner", cx: x + width - 9, cy: y + 9, r: 5,
    }));
    if (selected) drawSelectedRoom(gStates, room);
  }

  // Draw the current route over a white underlay.
  if (singleRoute.kind === "route" && singleRoute.leg) {
    const leg = singleRoute.leg;
    const points = leg.points.map((p) => `${p[0]},${p[1]}`).join(" ");
    gRoutes.appendChild(svgEl("polyline", { class: "fp-route-underlay", points }));
    gRoutes.appendChild(
      svgEl("polyline", {
        class: "fp-route-next",
        "data-route-kind": showPreviewBanner ? "preview" : "next",
        points,
      })
    );
    for (const a of leg.arrows) {
      gRoutes.appendChild(
        svgEl("path", {
          class: "fp-route-chevron",
          d: "M-10,-8 L5,0 L-10,8",
          transform: `translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${a.angle.toFixed(1)})`,
        })
      );
    }
    // Origin: hollow circle (static 电梯厅 landmark above serves as label when originKind === "lobby")
    const [ox, oy] = leg.originPoint;
    gRoutes.appendChild(
      svgEl("circle", {
        class: "fp-route-origin",
        cx: ox,
        cy: oy,
        r: 14,
      })
    );
    // Destination: solid circle + concise room ID pill
    const [dx, dy] = leg.destPoint;
    gRoutes.appendChild(
      svgEl("circle", {
        class: "fp-route-dest",
        cx: dx,
        cy: dy,
        r: 15,
      })
    );
  }

  // Update route status pill above drawer
  const pill = domRefs.routeStatusPill;
  if (pill) {
    if (singleRoute.kind === "none") {
      pill.hidden = true;
      pill.innerHTML = "";
    } else {
      pill.hidden = false;
      pill.classList.toggle("is-preview", showPreviewBanner);
      pill.innerHTML = "";
      const prefix = showPreviewBanner ? "预览 · " : "";
      pill.appendChild(htmlEl("span", { class: "route-status-dot", "aria-hidden": "true" }));
      if (singleRoute.kind === "online") {
        pill.appendChild(htmlEl("span", { text: `${prefix}线上课` }));
      } else if (singleRoute.kind === "same-room") {
        pill.appendChild(htmlEl("span", { text: `${prefix}${singleRoute.toRoomId || singleRoute.targetLesson.roomId} · 原教室上课` }));
      } else if (singleRoute.kind === "route") {
        pill.appendChild(htmlEl("span", { text: `${prefix}${singleRoute.label}` }));
      }
      if (showPreviewBanner) {
        pill.appendChild(
          htmlEl("button", {
            type: "button",
            class: "route-back-btn",
            text: "回到下一节",
            onClick: (ev) => {
              ev.stopPropagation();
              state.previewRouteUid = null;
              state.selectedLessonUid = null;
              if (state.drawerState === "detail") {
                setDrawerState(state.drawerReturnState || "peek");
              } else {
                updateUnlockedUI();
              }
            },
          })
        );
      }
    }
  }

  // 6. labels-and-markers (ALL 63 room IDs always visible; white text on dark fills)
  for (const room of rooms) {
    const summary = itinerary.roomSummaries.get(room.id);
    const [, , rw, rh] = room.rect;
    const matchesFilter =
      !summary ||
      !filterActive ||
      summary.items.some((it) => matchingUids.has(it.lesson.lessonUid));
    const isLive = room.id === liveRoomId && Boolean(summary) && matchesFilter;
    const isOnDark = isLive;

    let labelClass = "fp-room-label";
    if (isOnDark) {
      labelClass = "fp-room-label is-on-dark";
    } else if (summary && matchesFilter) {
      labelClass = "fp-room-label is-active";
    }

    const land = isMapLandscape();
    const labelX = room.labelPos[0] + (isLive && land ? rw * 0.16 : 0);
    const labelY = room.labelPos[1] - (isLive && !land ? rh * 0.18 : 0);
    const detailScale = Math.max(26 / (land ? rh : rw), 22 / (land ? rw : rh));
    gLabels.appendChild(svgEl("text", {
      class: labelClass,
      "data-room-label": room.id,
      "data-size": room.roomSize,
      "data-max-label-units": rw / (room.id.length * 0.74),
      "data-max-label-landscape": rh / (room.id.length * 0.74),
      x: labelX,
      y: labelY,
      "data-base-px": "11",
      ...(isLive ? roomLabelPair(room, detailScale, labelX, labelY) : {}),
    }, room.id));

    if (isLive) {
      gLabels.appendChild(svgEl("text", {
        class: "fp-live-text",
        x: room.labelPos[0] - (land ? rw * 0.22 : 0),
        y: room.labelPos[1] + (land ? 0 : rh * 0.24),
        "data-base-px": "8",
        "data-detail-scale": detailScale,
        "data-max-label-units": Math.min(rh * 0.36, rw * 0.25),
        "data-max-label-landscape": Math.min(rw * 0.36, rh * 0.25),
      }, "进行中"));
    }

    if (!summary || !matchesFilter) continue;

    // OMO 5px square dot (inverts to white on dark room)
    if (summary.items.some((it) => matchingUids.has(it.lesson.lessonUid) && it.lesson.mode === "omo")) {
      gLabels.appendChild(
        svgEl("rect", {
          class: isOnDark ? "fp-omo-dot is-on-dark" : "fp-omo-dot",
          "data-omo-cx": room.omoPos[0],
          "data-omo-cy": room.omoPos[1],
          x: room.omoPos[0] - 8,
          y: room.omoPos[1] - 8,
          width: 16,
          height: 16,
          rx: 2,
        })
      );
    }

    // Sequence badge (1 per active room) — skip if live pill sits right there to keep clean
    const [bx, by] = room.badgePos;
    gLabels.appendChild(
      svgEl("circle", {
        class: isOnDark ? "fp-badge-circle is-on-dark" : "fp-badge-circle",
        cx: bx,
        cy: by,
        r: 24,
        "data-badge-r": "7.5",
      })
    );
    gLabels.appendChild(
      svgEl(
        "text",
        {
          class: isOnDark ? "fp-badge-text is-on-dark" : "fp-badge-text",
          x: bx,
          y: by,
          "data-base-px": "10",
        },
        String(summary.displaySeq)
      )
    );

    if (summary.displayCount > 1) {
      const mx = land ? bx : (room.zone === "D" ? bx + 34 : room.door.side === "W" ? bx - 78 : bx + 32);
      const my = land ? by + 34 : by;
      gLabels.appendChild(
        svgEl(
          "text",
          {
            class: isOnDark ? "fp-badge-multi is-on-dark" : "fp-badge-multi",
            x: mx,
            y: my,
            "data-base-px": "10",
          },
          `×${summary.displayCount}`
        )
      );
    }
  }

  for (const room of rooms) {
    const roomId = room.id;
    const summary = itinerary.roomSummaries.get(roomId);
    const [x, y, w, h] = room.rect;
    const visibleItems = summary?.items.filter((it) => matchingUids.has(it.lesson.lessonUid)) || [];
    const selectRoom = () => visibleItems.length ? openRoomDetail(roomId) : openAvailRoomDetail(roomId);
    const ariaParts = [roomId, visibleItems.length ? `${visibleItems.length} 节` : "查看教室占用"];
    if (roomId === liveRoomId) ariaParts.push("进行中");
    if (summary?.hasOmo && visibleItems.length) ariaParts.push("OMO，需开连线设备");

    const hit = svgEl("rect", {
      class: "fp-hit-room",
      x,
      y,
      width: w,
      height: h,
      role: "button",
      tabindex: "0",
      "aria-label": ariaParts.join("，"),
      "data-room-id": roomId,
    });
    hit.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectRoom();
    });
    hit.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        selectRoom();
      }
    });
    gHits.appendChild(hit);
  }
}

function renderOnlineIsland(itinerary, focusInfo) {
  const island = domRefs.onlineIsland;
  const leaderSvg = domRefs.onlineLeaderSvg;
  if (!island || !leaderSvg) return;

  if (state.mapMode === "availability") {
    island.hidden = true;
    leaderSvg.innerHTML = "";
    return;
  }

  const onlineItems = itinerary.onlineItems.filter(it => !state.filterStudentId || it.lesson.studentIds.includes(state.filterStudentId));
  if (!onlineItems || onlineItems.length === 0) {
    island.hidden = true;
    leaderSvg.innerHTML = "";
    return;
  }

  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  let primary = onlineItems[0];
  if (state.selectedDate === todayYmd) {
    const cur = onlineItems.find(
      (it) => it.lesson.startMs <= nowMs && nowMs < it.lesson.endMs
    );
    const next = onlineItems.find((it) => it.lesson.startMs > nowMs);
    primary = cur || next || onlineItems[0];
  }

  primary = onlineItems.find((it) => it.lesson.lessonUid === state.selectedLessonUid) || primary;
  const filterActive = Boolean(state.filterStudentId);
  const matchesFilter =
    !filterActive ||
    onlineItems.some((it) => it.lesson.studentIds.includes(state.filterStudentId));

  const isSelected =
    state.selectedLessonUid &&
    onlineItems.some((it) => it.lesson.lessonUid === state.selectedLessonUid);
  const isFocused =
    focusInfo.lesson && focusInfo.lesson.mode === "online";

  island.hidden = false;
  island.setAttribute("data-active", String(Boolean(isSelected || isFocused)));
  island.setAttribute("data-dimmed", String(!matchesFilter));
  island.setAttribute(
    "aria-label",
    `线上，${onlineItems.length} 节，${primary.lesson.startTime}`
  );

  island.innerHTML = "";
  const pillChildren = [
    htmlEl("span", { class: "online-island-seq", text: String(primary.seq) }),
    htmlEl("span", { text: "线上" }),
    htmlEl("span", {
      class: "online-island-time",
      text: primary.lesson.startTime,
    }),
  ];
  if (onlineItems.length > 1) {
    pillChildren.push(
      htmlEl("span", {
        class: "online-island-count",
        text: `×${onlineItems.length}`,
      })
    );
  }
  island.appendChild(htmlEl("span", { class: "online-island-pill" }, pillChildren));

  requestAnimationFrame(positionOnlineIsland);
}

function positionOnlineIsland() {
  const island = domRefs.onlineIsland;
  const leaderSvg = domRefs.onlineLeaderSvg;
  const stage = domRefs.mapStage;
  const drawer = domRefs.drawer;
  if (!island || island.hidden || !leaderSvg || !stage) return;

  const anchor = svgPointToStageCoords(homeDesk.pos[0], homeDesk.pos[1]);
  if (!anchor) return;

  // Default center sits cleanly between row 1 and row 2 on the east side (~y=202 on 390x844)
  const midRowSvgY = (desks[0][1] + desks[1][1]) / 2;
  const midDeskPt = svgPointToStageCoords(desks[3][0], midRowSvgY);
  const stageRect = stage.getBoundingClientRect();
  const drawerTop = drawer && !desktopLayout.matches
    ? drawer.getBoundingClientRect().top - stageRect.top
    : stageRect.height;

  const islandW = island.offsetWidth || 104;
  const islandH = island.offsetHeight || 44;

  const rightPadding = 10;
  const minTop = (domRefs.mapStage.querySelector(".map-controls")?.offsetHeight ?? 48) + 5;
  const maxTop = Math.max(minTop, drawerTop - islandH - 8);

  const desiredCenterY = midDeskPt ? midDeskPt.y : anchor.y + 21;
  let top = isMapLandscape()
    ? Math.max(minTop + 4, anchor.y - islandH / 2)
    : desiredCenterY - islandH / 2;
  let left = isMapLandscape()
    ? Math.min(stageRect.width - islandW - rightPadding, Math.max(12, anchor.x + 26))
    : Math.max(8, stageRect.width - islandW - rightPadding);

  // If zoomed or drawer covers default anchor spot, dock cleanly within visible map area
  if (top < minTop || top > maxTop || !midDeskPt || midDeskPt.x < 0 || midDeskPt.x > stageRect.width) {
    top = Math.max(minTop, Math.min(maxTop, top));
    left = isMapLandscape()
      ? Math.max(12, Math.min(stageRect.width - islandW - rightPadding, left))
      : Math.max(8, stageRect.width - islandW - rightPadding);
  }

  island.style.left = `${left.toFixed(1)}px`;
  island.style.top = `${top.toFixed(1)}px`;

  // Draw 1px --leader orthogonal polyline connecting homeDesk to island edge
  leaderSvg.innerHTML = "";
  const pillCenterY = top + islandH / 2;
  const pillTop = top + 7;
  const pillBottom = top + islandH - 7;
  let pts;
  if (anchor.x < left) {
    pts = [
      [anchor.x, anchor.y],
      [anchor.x, pillCenterY],
      [left, pillCenterY],
    ];
  } else if (anchor.x > left + islandW) {
    pts = [
      [anchor.x, anchor.y],
      [anchor.x, pillCenterY],
      [left + islandW, pillCenterY],
    ];
  } else {
    const edgeY = anchor.y <= pillCenterY ? pillTop : pillBottom;
    pts = [
      [anchor.x, anchor.y],
      [anchor.x, edgeY],
    ];
  }
  leaderSvg.appendChild(
    svgEl("polyline", {
      class: "online-leader-line",
      points: pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" "),
    })
  );
}

// ===== Drawer Rendering (§3 & §4) =====

function mountDrawerContent(targetStage, itinerary, visibleDayLessons, focusInfo, nowMs) {
  targetStage.innerHTML = "";
  if (state.mapMode === "availability") {
    if (state.drawerState === "detail" && state.availSelectedRoomId) {
      renderAvailDetailView(targetStage, itinerary, nowMs);
    } else {
      targetStage.appendChild(renderAvailPeekView(nowMs));
    }
    return;
  }
  if (state.drawerState === "peek" && !desktopLayout.matches) {
    targetStage.appendChild(renderPeekView(focusInfo, nowMs));
  } else if (state.drawerState !== "detail") {
    renderTimelineView(targetStage, itinerary, visibleDayLessons, focusInfo);
  } else if (state.drawerState === "detail") {
    renderDetailView(targetStage, itinerary);
  }
}

function getDrawerFocusSelector(element) {
  if (!element?.matches("button, [role='button']")) return null;
  const type = element.matches(".fp-hit-room") ? ".fp-hit-room" : "button";
  for (const attr of ["data-focus-key", "data-room-id", "aria-label"]) {
    const value = element.getAttribute(attr);
    if (value) return `${type}[${attr}="${CSS.escape(value)}"]`;
  }
  return null;
}

function renderDrawer(itinerary, visibleDayLessons, focusInfo, nowMs, clockTick) {
  const { drawer, grabberBtn, closeDetailBtn, drawerContentStage } = domRefs;
  if (!drawer || !drawerContentStage) return;

  const nextState = state.drawerState;
  const itemId = nextState === "detail" ? state.availSelectedRoomId ?? state.selectedLessonUid
    : nextState === "peek" ? focusInfo.lesson?.lessonUid : null;
  const nextKey = [state.mapMode, state.selectedDate, nextState, itemId];
  const prevKey = renderedDrawerKey;
  const changed = prevKey && nextKey.some((value, i) => value !== prevKey[i]);
  const animate = changed && !prefersReducedMotion();
  if (clockTick && !changed && state.mapMode === "schedule" && nextState === "peek" && !drawerHandoffTimer) {
    const peek = drawerContentStage.querySelector(".peek-view");
    const countdown = peek?.querySelector(".peek-countdown");
    const text = formatCountdown(focusInfo, nowMs);
    if (peek?.dataset.focusKind === focusInfo.kind &&
      peek.dataset.nextUid === (focusInfo.nextLesson?.lessonUid || "") && (countdown || !text)) {
      if (countdown) countdown.textContent = text;
      return;
    }
  }

  drawer.setAttribute("data-state", nextState);
  drawer.setAttribute("data-has-next", String(state.hasCurrentAndNext));
  closeDetailBtn.hidden = nextState !== "detail";

  if (nextState === "peek") {
    grabberBtn.setAttribute("aria-label", "展开时间轴");
    grabberBtn.setAttribute("aria-expanded", "false");
  } else if (nextState === "timeline") {
    grabberBtn.setAttribute("aria-label", "收起时间轴");
    grabberBtn.setAttribute("aria-expanded", "true");
  } else {
    grabberBtn.setAttribute("aria-label", "收起详情");
    grabberBtn.setAttribute("aria-expanded", "true");
  }

  clearTimeout(drawerHandoffTimer);
  drawerHandoffTimer = null;
  const sameDayMode = prevKey?.[0] === nextKey[0] && prevKey?.[1] === nextKey[1];
  const returning = sameDayMode && prevKey[2] === "detail" && nextState !== "detail";
  const scrollSelector = ".timeline-scroll, .detail-scroll, .avail-room-list";
  const oldScroll = drawerContentStage.querySelector(scrollSelector);
  const scrollTop = returning ? drawerReturnScroll : !changed ? oldScroll?.scrollTop : 0;
  const active = document.activeElement;
  const focusSelector = drawerContentStage.contains(active) ? getDrawerFocusSelector(active) : null;
  const stableFocus = desktopLayout.matches
    ? domRefs.mapModeToggle.querySelector('[aria-selected="true"]') : grabberBtn;
  const focusDetail = changed && nextState === "detail" &&
    (prevKey[2] !== "detail" || Boolean(focusSelector));

  const commit = () => {
    drawerHandoffTimer = null;
    drawerContentStage.classList.remove("is-fading-out");
    drawerContentStage.inert = false;
    renderedDrawerKey = nextKey;
    mountDrawerContent(drawerContentStage, itinerary, visibleDayLessons, focusInfo, nowMs);
    if (scrollTop) {
      const scroll = drawerContentStage.querySelector(scrollSelector);
      if (scroll) scroll.scrollTop = scrollTop;
    }
    if (animate) {
      if (drawerContentStage.animate) {
        drawerContentStage.animate(
          [{ opacity: .65, transform: "translateY(3px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 140, easing: "cubic-bezier(.20,.80,.25,1)" }
        );
      } else {
        drawerContentStage.firstElementChild?.classList.add("is-drawer-entering");
      }
    }
    if (document.activeElement === stableFocus || document.activeElement === document.body) {
      const restored = returning && drawerReturnFocus ? domRefs.shellEl.querySelector(drawerReturnFocus) : null;
      const retained = focusSelector ? drawerContentStage.querySelector(focusSelector) : null;
      const detail = focusDetail ? drawerContentStage.querySelector(".detail-back-btn") : null;
      (restored || retained || detail || ((returning || focusSelector) && stableFocus))?.focus?.({ preventScroll: true });
    }
    if (animate && !drawerSpring.dragging && !drawerSpring.rafId && !drawer.classList.contains("is-css-fallback")) {
      syncDrawerPosition(false);
    }
  };
  if (!animate) {
    commit();
    return;
  }

  if (focusSelector) stableFocus.focus({ preventScroll: true });
  drawerContentStage.getAnimations?.().forEach((animation) => animation.cancel());
  drawerContentStage.inert = true;
  drawerContentStage.classList.add("is-fading-out");
  drawerHandoffTimer = setTimeout(commit, 70);
}

function formatCountdown(focusInfo, nowMs) {
  if (focusInfo.kind === "current") {
    const remMs = focusInfo.lesson.endMs - nowMs;
    const mins = Math.max(1, Math.ceil(remMs / 60_000));
    return `剩余 ${mins} 分 · ${focusInfo.lesson.endTime} 结束`;
  }
  if (focusInfo.kind === "upcoming") {
    const diffMs = focusInfo.lesson.startMs - nowMs;
    const mins = Math.ceil(diffMs / 60_000);
    if (mins <= 59) {
      return `${Math.max(1, mins)} 分后`;
    }
    return "";
  }
  return "";
}

function renderPeekView(focusInfo, nowMs) {
  const wrap = htmlEl("div", {
    class: "peek-view",
    "data-focus-kind": focusInfo.kind,
    "data-next-uid": focusInfo.nextLesson?.lessonUid || "",
  });

  if (focusInfo.kind === "empty") {
    wrap.appendChild(htmlEl("div", { class: "peek-empty", text: "当天无课" }));
    return wrap;
  }
  if (focusInfo.kind === "ended") {
    wrap.appendChild(htmlEl("div", { class: "peek-empty", text: "今日已结束" }));
    return wrap;
  }

  const lesson = focusInfo.lesson;
  const isLive = focusInfo.kind === "current";
  const statusText = isLive
    ? "进行中"
    : focusInfo.kind === "upcoming"
      ? "下一节"
      : "首节";
  const rightTime = formatCountdown(focusInfo, nowMs);
  const place = lesson.roomId || "线上课";
  const hasNext = isLive && Boolean(focusInfo.nextLesson);

  const statusNode = htmlEl("span", { class: "peek-status" }, isLive
    ? [htmlEl("span", { class: "peek-status-dot", "aria-hidden": "true" }), statusText]
    : [statusText]
  );
  const metaChildren = [statusNode];
  if (rightTime) {
    metaChildren.push(htmlEl("span", { class: "peek-countdown", text: rightTime }));
  }

  const mainBtn = bindPressFeedback(
    htmlEl(
      "button",
      {
        type: "button",
        class: hasNext
          ? isLive ? "peek-main-btn is-compact" : "peek-main-btn is-compact is-selected-tone"
          : isLive ? "peek-main-btn" : "peek-main-btn is-selected-tone",
        "aria-label": `${statusText}，${lesson.startTime}，${lesson.displayName}，${place}`,
        "data-focus-key": `peek-${lesson.lessonUid}`,
        onClick: () => openLessonDetail(lesson.lessonUid),
      },
      [
        htmlEl("div", { class: "peek-meta-row" }, metaChildren),
        htmlEl("div", { class: "peek-focus-row" }, [
          htmlEl("span", { class: "peek-time", text: lesson.startTime }),
          htmlEl("span", { class: "peek-name", text: lesson.displayName }),
          htmlEl("span", { class: "peek-room", text: place }),
        ]),
      ]
    )
  );
  wrap.appendChild(mainBtn);

  if (hasNext) {
    const nxt = focusInfo.nextLesson;
    const nxtPlace = nxt.roomId || "线上课";
    const nextBtn = htmlEl(
      "button",
      {
        type: "button",
        class: "peek-next-btn",
        "aria-label": `下一节 ${nxt.startTime} ${nxtPlace}`,
        "data-focus-key": `peek-next-${nxt.lessonUid}`,
        onClick: () => openLessonDetail(nxt.lessonUid),
      },
      [
        htmlEl("span", { class: "peek-next-label", text: "下一节" }),
        htmlEl("span", { class: "peek-next-time", text: nxt.startTime }),
        htmlEl("span", { class: "peek-next-room", text: nxtPlace }),
      ]
    );
    wrap.appendChild(nextBtn);
  }

  return wrap;
}

function buildTimelineListElement(itinerary, visibleDayLessons, focusInfo, onRowClick) {
  const list = htmlEl("ul", { class: "timeline-list" });
  const visibleUidSet = new Set(visibleDayLessons.map((l) => l.lessonUid));
  const breaks = new Map();
  let busyEnd = null;
  for (const { lesson } of itinerary.lessons) {
    if (busyEnd !== null && lesson.startMs > busyEnd) {
      breaks.set(lesson.lessonUid, (lesson.startMs - busyEnd) / 60_000);
    }
    busyEnd = Math.max(busyEnd ?? lesson.endMs, lesson.endMs);
  }

  for (const lesson of visibleDayLessons) {
    const item = itinerary.byUid.get(lesson.lessonUid);
    if (!item) continue;

    const room = getRoomById(lesson.roomId);
    const place = room ? [room.id, room.name].filter(Boolean).join(" ") : "线上课";
    const alertLevel = getLessonAlertLevel(lesson);
    const isCurrent =
      focusInfo.kind === "current" &&
      focusInfo.lesson?.lessonUid === lesson.lessonUid;
    const isSelected = state.selectedLessonUid === lesson.lessonUid;

    const prevVisible =
      item.chainedWithPrev &&
      itinerary.lessons[item.seq - 2] &&
      visibleUidSet.has(itinerary.lessons[item.seq - 2].lesson.lessonUid);
    const nextVisible =
      item.chainedWithNext &&
      itinerary.lessons[item.seq] &&
      visibleUidSet.has(itinerary.lessons[item.seq].lesson.lessonUid);

    const liClasses = ["timeline-item"];
    if (prevVisible) liClasses.push("is-chained-prev");
    if (nextVisible) liClasses.push("is-chained-next");

    const topChildren = [
      htmlEl("span", { class: "timeline-seq", text: String(item.seq) }),
      htmlEl("span", { class: "timeline-name", text: lessonTitle(lesson) }),
    ];
    if (isCurrent) {
      topChildren.push(
        htmlEl("span", { class: "timeline-live-badge" }, [
          htmlEl("span", { class: "timeline-live-dot", "aria-hidden": "true" }),
          "进行中",
        ])
      );
    } else if (alertLevel) {
      topChildren.push(createRingSvg(alertLevel));
    }

    const bottomChildren = [
      htmlEl("span", { class: "timeline-room", text: place }),
    ];
    bottomChildren.push(htmlEl("span", {
      class: `mode-tag is-${lesson.mode}`, text: { omo: "OMO", offline: "线下", online: "线上" }[lesson.mode],
    }));

    const rowAria = [
      `第 ${item.seq} 节`,
      `${lesson.startTime} 至 ${lesson.endTime}`,
      lessonTitle(lesson),
      place,
      isCurrent ? "进行中" : null,
      lesson.mode === "omo" ? "OMO" : null,
      alertLevel === "final" ? "末次" : alertLevel === "low" ? "课时临期" : null,
    ]
      .filter(Boolean)
      .join("，");

    const rowBtn = htmlEl(
      "button",
      {
        type: "button",
        class: "timeline-row-btn",
        "data-focus-key": `lesson-${lesson.lessonUid}`,
        "aria-current": isCurrent ? "true" : null,
        "aria-selected": isSelected ? "true" : null,
        "aria-label": rowAria,
        onClick: () => onRowClick(lesson.lessonUid),
      },
      [
        htmlEl("div", { class: "timeline-times" }, [
          htmlEl("span", { class: "timeline-start", text: lesson.startTime }),
          htmlEl("span", { text: lesson.endTime }),
        ]),
        htmlEl("div", { class: "timeline-main" }, [
          htmlEl("div", { class: "timeline-top-line" }, topChildren),
          htmlEl("div", { class: "timeline-bottom-line" }, bottomChildren),
        ]),
      ]
    );

    const gap = breaks.get(lesson.lessonUid);
    if (gap && visibleUidSet.has(itinerary.lessons[item.seq - 2]?.lesson.lessonUid)) {
      const hours = Math.floor(gap / 60);
      const minutes = gap % 60;
      list.appendChild(htmlEl("li", { class: "timeline-break",
        text: hours ? `休息 ${hours} 小时${minutes ? ` ${minutes} 分` : ""}` : `课间 ${minutes} 分钟`,
      }));
    }
    list.appendChild(htmlEl("li", { class: liClasses.join(" ") }, [rowBtn]));
  }

  return list;
}

function renderTimelineView(container, itinerary, visibleDayLessons, focusInfo) {
  const activeStudent = state.filterStudentId
    ? state.studentsById.get(state.filterStudentId)
    : null;

  const studentBtn = htmlEl(
    "button",
    {
      type: "button",
      class: activeStudent ? "toolbar-btn is-filter-active" : "toolbar-btn",
      "aria-pressed": String(state.studentPickerOpen),
      "aria-label": activeStudent ? `已筛选学生 ${activeStudent.shortName}` : "学生",
      onClick: () => {
        state.studentPickerOpen = !state.studentPickerOpen;
        updateUnlockedUI();
      },
    },
    [
      htmlEl("span", {
        class: "toolbar-btn-text",
        text: activeStudent ? activeStudent.shortName : "学生",
      }),
    ]
  );

  const leftChildren = [studentBtn];
  if (activeStudent) {
    leftChildren.push(
      htmlEl(
        "button",
        {
          type: "button",
          class: "toolbar-clear-btn",
          "aria-label": "清除筛选",
          onClick: () => {
            state.filterStudentId = null;
            state.studentPickerOpen = false;
            updateUnlockedUI();
          },
        },
        [createIconSvg("close")]
      )
    );
  }

  const exportBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "toolbar-btn",
      "aria-label": "导出本月",
      onClick: () => handleExportMonth(),
    },
    [createIconSvg("calendar"), htmlEl("span", { text: "导出本月" })]
  );

  const toolbar = htmlEl("div", { class: "timeline-toolbar" }, [
    htmlEl("div", { class: "toolbar-left" }, leftChildren),
    htmlEl("div", { class: "toolbar-right" }, [exportBtn]),
  ]);
  container.appendChild(toolbar);

  const stayCard = renderStayPlanCard(true);
  if (stayCard) {
    container.appendChild(stayCard);
  }

  if (state.exportMessage) {
    container.appendChild(
      htmlEl("div", {
        class: state.exportIsError
          ? "export-feedback is-error"
          : "export-feedback",
        role: "status",
        "aria-live": "polite",
        text: state.exportMessage,
      })
    );
  }

  if (state.studentPickerOpen) {
    container.appendChild(renderStudentPicker());
    return;
  }

  const scroll = htmlEl("div", { class: "timeline-scroll" });
  if (visibleDayLessons.length === 0) {
    scroll.appendChild(htmlEl("div", { class: "timeline-empty", text: "当天无课" }));
    container.appendChild(scroll);
    return;
  }

  scroll.appendChild(
    buildTimelineListElement(itinerary, visibleDayLessons, focusInfo, (lessonUid) => {
      openLessonDetail(lessonUid);
    })
  );
  container.appendChild(scroll);
}

function renderStudentPicker() {
  const wrap = htmlEl("div", { class: "student-picker" });
  const list = htmlEl("ul", { class: "student-picker-list" });

  // Count weekly lessons per student
  const counts = new Map();
  for (const s of state.schedule.students) counts.set(s.id, 0);
  for (const l of state.schedule.lessons) {
    for (const sid of l.studentIds) {
      counts.set(sid, (counts.get(sid) || 0) + 1);
    }
  }

  for (const student of state.schedule.students) {
    const count = counts.get(student.id) || 0;
    const isSelected = state.filterStudentId === student.id;
    const alertKind = student.isFinalWarning
      ? "final"
      : student.hoursRemaining !== null && student.hoursRemaining <= 2
        ? "low"
        : null;

    const nameChildren = [htmlEl("span", { text: student.name })];
    if (alertKind) nameChildren.push(createRingSvg(alertKind));

    const btn = htmlEl(
      "button",
      {
        type: "button",
        class: "student-picker-btn",
        "aria-pressed": String(isSelected),
        onClick: () => selectStudentFilter(student.id),
      },
      [
        htmlEl("span", { class: "student-picker-name" }, nameChildren),
        htmlEl("span", { class: "student-picker-count", text: `${count} 节` }),
      ]
    );

    list.appendChild(htmlEl("li", { class: "student-picker-item" }, [btn]));
  }

  wrap.appendChild(list);
  return wrap;
}

function selectStudentFilter(studentId) {
  state.filterStudentId = studentId;
  state.studentPickerOpen = false;

  // If current selected day has no matching lessons, jump to first matching day in window
  const currentMatches = getDayLessons(state.selectedDate, true);
  if (currentMatches.length === 0) {
    const firstMatchDay = state.schedule.windowDays.find(
      (d) => getDayLessons(d.date, true).length > 0
    );
    if (firstMatchDay) {
      state.selectedDate = firstMatchDay.date;
      state.calendarMonth = firstMatchDay.date.slice(0, 7);
    }
  }

  if (state.drawerState === "detail") {
    state.selectedLessonUid = null;
    state.detailGroupUids = [];
    setDrawerState("timeline");
  } else {
    updateUnlockedUI();
  }
}

function showExportFeedback(msg, isError) {
  state.exportMessage = msg;
  state.exportIsError = isError;
  updateUnlockedUI();
  if (exportFeedbackTimer) clearTimeout(exportFeedbackTimer);
  exportFeedbackTimer = setTimeout(() => {
    state.exportMessage = null;
    state.exportIsError = false;
    updateUnlockedUI();
  }, 3500);
}

function renderDetailView(container, itinerary) {
  const item = state.selectedLessonUid
    ? itinerary.byUid.get(state.selectedLessonUid)
    : null;
  if (!item) {
    closeDetail();
    return;
  }

  const { lesson } = item;
  const scroll = htmlEl("div", { class: "detail-scroll" });

  // Horizontal same-room (or online) multi-lesson switcher (44px buttons)
  if (state.detailGroupUids.length > 1) {
    const switcher = htmlEl("div", {
      class: "detail-switcher",
      role: "group",
      "aria-label": "同室课节切换",
    });
    for (const uid of state.detailGroupUids) {
      const grpItem = itinerary.byUid.get(uid);
      if (!grpItem) continue;
      const l = grpItem.lesson;
      const isCurrentTab = uid === lesson.lessonUid;
      switcher.appendChild(
        htmlEl("button", {
          type: "button",
          class: "detail-switch-btn",
          "data-focus-key": `detail-${uid}`,
          "aria-pressed": String(isCurrentTab),
          text: `${l.startTime}–${l.endTime}`,
          onClick: () => {
            state.selectedLessonUid = uid;
            state.expandedSignals = new Set();
            updateUnlockedUI();
          },
        })
      );
    }
    scroll.appendChild(switcher);
  }

  // Top inline back bar (replaces awkward desktop corner X gap)
  scroll.appendChild(
    htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", {
        type: "button",
        class: "detail-back-btn",
        text: "‹ 返回当日课表",
        onClick: () => closeDetail(),
      }),
      htmlEl("span", {
        class: "detail-seq-pill",
        text: `第 ${item.seq} 节`,
      }),
    ])
  );

  // Row 1: 22px student / class name (clickable to filter in 1v1)
  const titleRow = htmlEl("div", { class: "detail-title-row" });
  if (!lesson.isGroup && lesson.studentIds.length === 1) {
    const sid = lesson.studentIds[0];
    const alertLevel = getLessonAlertLevel(lesson);
    const nameChildren = [htmlEl("span", { text: lesson.displayName })];
    if (alertLevel) nameChildren.push(createRingSvg(alertLevel));
    titleRow.appendChild(
      htmlEl(
        "button",
        {
          type: "button",
          class: "detail-name-btn",
          "aria-label": `筛选学生 ${lesson.displayName}`,
          onClick: () => selectStudentFilter(sid),
        },
        nameChildren
      )
    );
  } else {
    titleRow.appendChild(
      htmlEl("div", { class: "detail-name-btn", text: lesson.displayName })
    );
  }
  scroll.appendChild(titleRow);

  // Row 2: Structured info card (Time, Room + university name + size, Subject, Mode badge)
  const roomObj = lesson.roomId ? getRoomById(lesson.roomId) : null;
  let placeText = "线上课";
  if (lesson.roomId) {
    placeText =
      roomObj && roomObj.name ? `${lesson.roomId} · ${roomObj.name}` : lesson.roomId;
  }

  const modeBadgeLabel = lesson.mode === "omo" ? "OMO" : lesson.mode === "online" ? "线上" : "线下";
  const infoCard = htmlEl("div", { class: "detail-info-card" }, [
    htmlEl("div", { class: "detail-info-top" }, [
      htmlEl("span", {
        class: "detail-time",
        text: `${lesson.startTime}–${lesson.endTime}`,
      }),
      htmlEl("span", { class: `mode-tag is-${lesson.mode}`, text: modeBadgeLabel }),
      roomObj ? htmlEl("span", {
        class: "detail-size-tag",
        text: roomObj.roomSize === "large" ? "大教室" : "小教室",
      }) : null,
    ]),
    htmlEl("div", { class: "detail-info-sub" }, [
      htmlEl("span", { class: "detail-place", text: placeText }),
      !lesson.displayName.includes(lesson.courseShort)
        ? htmlEl("span", { class: "detail-course-chip", text: lesson.courseShort })
        : null,
    ]),
  ]);
  scroll.appendChild(infoCard);

  if (roomObj) {
    scroll.appendChild(htmlEl("button", {
      type: "button",
      class: "room-occupancy-link",
      onClick: () => openAvailRoomDetail(roomObj.id),
    }, [
      htmlEl("span", { text: `查看 ${roomObj.id} 当日闲忙` }),
      htmlEl("span", { class: "room-occupancy-arrow", "aria-hidden": "true", text: "›" }),
    ]));
  }

  // Online lesson info/copy action (no fabricated meeting URL)
  if (lesson.mode === "online") {
    const infoText = `${lesson.date} ${lesson.startTime}–${lesson.endTime} ${lesson.courseShort} 线上课`;
    const copyBtn = htmlEl("button", {
      type: "button",
      class: "online-copy-btn",
      text: state.copyMessage || "复制课程信息",
      onClick: async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(infoText);
          }
          state.copyMessage = "已复制课程信息";
        } catch {
          state.copyMessage = "请长按详情记录";
        }
        updateUnlockedUI();
        setTimeout(() => {
          state.copyMessage = null;
          if (state.unlocked && state.drawerState === "detail") updateUnlockedUI();
        }, 2000);
      },
    });
    scroll.appendChild(copyBtn);
  }

  // Row 3 (multi-student group): members & individual alert rings after time/place
  if (lesson.isGroup && lesson.studentIds.length > 0) {
    const alertByStudent = new Map(
      lesson.studentAlerts.map((a) => [a.studentId, a])
    );
    const membersRow = htmlEl("div", { class: "detail-members" });
    for (const sid of lesson.studentIds) {
      const st = state.studentsById.get(sid);
      if (!st) continue;
      const alert = alertByStudent.get(sid);
      const children = [htmlEl("span", { text: st.name })];
      if (alert) {
        if (alert.isFinalLesson) {
          children.push(createRingSvg("final"));
          children.push(
            htmlEl("span", {
              class: "detail-member-hours is-final",
              text: "末次",
            })
          );
        } else if (alert.hoursRemaining !== null && alert.hoursRemaining <= 2) {
          children.push(createRingSvg("low"));
          children.push(
            htmlEl("span", {
              class: "detail-member-hours",
              text: `剩 ${formatHours(alert.hoursRemaining)}h`,
            })
          );
        }
      }
      membersRow.appendChild(
        htmlEl(
          "button",
          {
            type: "button",
            class: "detail-member-btn",
            "aria-label": `筛选学生 ${st.name}`,
            onClick: () => selectStudentFilter(sid),
          },
          children
        )
      );
    }
    scroll.appendChild(membersRow);
  }

  // Row 3: ONLY when lastTopic OR triggered signals exist
  const triggeredSignals = getTriggeredSignals(lesson);
  if (lesson.lastTopic || triggeredSignals.length > 0) {
    const row3Children = [];
    if (lesson.lastTopic) {
      row3Children.push(
        htmlEl("span", { class: "detail-topic", text: lesson.lastTopic })
      );
    }
    if (triggeredSignals.length > 0) {
      const sigGroup = htmlEl("div", { class: "detail-signals" });
      for (const sig of triggeredSignals) {
        const isExpanded = state.expandedSignals.has(sig.key);
        const btnChildren = [createSignalGlyph(sig.key)];
        if (isExpanded) {
          btnChildren.push(
            htmlEl("span", { class: "signal-label", text: sig.label })
          );
        }
        sigGroup.appendChild(
          htmlEl(
            "button",
            {
              type: "button",
              class: "signal-btn",
              "data-signal": sig.key,
              "aria-label": sig.label,
              "aria-pressed": String(isExpanded),
              onClick: () => {
                if (state.expandedSignals.has(sig.key)) {
                  state.expandedSignals.delete(sig.key);
                } else {
                  state.expandedSignals.add(sig.key);
                }
                updateUnlockedUI();
              },
            },
            btnChildren
          )
        );
      }
      row3Children.push(sigGroup);
    }
    scroll.appendChild(
      htmlEl("div", { class: "detail-topic-signals" }, row3Children)
    );
  }

  // Row 4: ONLY when tight transfer OR 1v1 hours/final exists
  const extraChildren = [];
  if (item.tightTransferFrom) {
    const tf = item.tightTransferFrom;
    extraChildren.push(
      htmlEl("span", {
        class: "detail-transfer",
        text: `${tf.fromRoomId} → ${tf.toRoomId}  ${tf.gapMinutes} 分`,
      })
    );
  }
  if (!lesson.isGroup) {
    if (lesson.isFinalLesson) {
      extraChildren.push(
        htmlEl("span", { class: "detail-hours is-final" }, [
          createRingSvg("final"),
          htmlEl("span", { text: "末次" }),
        ])
      );
    } else if (lesson.hoursRemaining !== null) {
      const isLow = lesson.hoursRemaining <= 2;
      const children = [];
      if (isLow) children.push(createRingSvg("low"));
      children.push(
        htmlEl("span", { text: `剩 ${formatHours(lesson.hoursRemaining)}h` })
      );
      extraChildren.push(
        htmlEl(
          "span",
          {
            class: "detail-hours",
            style: isLow ? null : "color: var(--ink-secondary); font-weight: 500;",
          },
          children
        )
      );
    }
  }
  if (extraChildren.length > 0) {
    scroll.appendChild(htmlEl("div", { class: "detail-extra-row" }, extraChildren));
  }

  const detailStayCard = renderStayPlanCard(false);
  if (detailStayCard) {
    scroll.appendChild(detailStayCard);
  }

  container.appendChild(scroll);
}

// ===== Bootstrap =====

async function init() {
  lockSync = createLockSync(() => {
    if (state.unlocked || state.unlocking) {
      lockApp(false);
    }
  });

  desktopLayout.addEventListener("change", () => {
    if (!state.unlocked) return;
    if (!state.userMapOrientation) {
      state.mapOrientation = desktopLayout.matches ? "landscape" : "portrait";
      applyMapOrientation();
    }
    if (desktopLayout.matches && state.drawerState === "peek") state.drawerState = "timeline";
    updateUnlockedUI();
    syncDrawerPosition(false);
    requestAnimationFrame(() => {
      updateSvgBaseScale();
      if (state.autoFocusMap) focusDayOnMap();
      else updateDynamicLabelSizes();
    });
  });

  if (window.matchMedia) {
    reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onReducedMotionChange = () => {
      if (prefersReducedMotion() && state.unlocked) {
        drawerSpring.dragging = false;
        stopDrawerSpring();
        domRefs.drawerContentStage?.getAnimations?.().forEach((animation) => animation.cancel());
        setMapTransform(state.scale, state.tx, state.ty, false);
        if (drawerHandoffTimer) {
          clearTimeout(drawerHandoffTimer);
          drawerHandoffTimer = null;
          updateUnlockedUI();
        }
        syncDrawerPosition(false);
      }
    };
    if (reducedMotionMql.addEventListener) {
      reducedMotionMql.addEventListener("change", onReducedMotionChange);
    } else if (reducedMotionMql.addListener) {
      reducedMotionMql.addListener(onReducedMotionChange);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" && state.unlocked) {
      // Settle cleanly if suspended mid-drag or mid-spring
      drawerSpring.dragging = false;
      stopDrawerSpring();
      syncDrawerPosition(false);
      return;
    }
    if (document.visibilityState === "visible" && state.unlocked) {
      const nowBjt = getBjtParts().ymd;
      if (!state.userSelectedDate && state.schedule.windowDays.some(d => d.date === nowBjt)) {
        state.selectedDate = nowBjt;
      }
      state.lastKnownBjtDate = nowBjt;
      updateUnlockedUI();
      refreshCiphertextInBackground();
    }
  });

  window.addEventListener("focus", () => {
    if (state.unlocked) {
      updateUnlockedUI();
      refreshCiphertextInBackground();
    }
  });

  window.addEventListener("online", () => {
    state.isOffline = false;
    state.usedCacheFallback = false;
    if (state.unlocked) {
      updateUnlockedUI();
      refreshCiphertextInBackground();
    }
  });
  window.addEventListener("offline", () => {
    state.isOffline = true;
    if (state.unlocked) updateUnlockedUI();
  });

  // Attempt auto-unlock with remembered non-extractable CryptoKey
  const gen = ++state.unlockGeneration;
  let envelope = null;
  try {
    envelope = await fetchEnvelope();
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
      try {
        navigator.storage?.persist?.().catch(() => {});
      } catch {
        // ignore
      }
      applyUnlockedSchedule(schedule, envelope, rememberedKey, false);
      return;
    } catch (err) {
      // Only clear remembered key on true cryptographic key mismatch (OperationError),
      // never on transient/schema mismatch errors while an older SW shell is still cached.
      if (err && err.name === "OperationError") {
        await clearRememberedKey();
      } else if (err && String(err.message || "").startsWith("invalid_")) {
        try {
          const reg = await navigator.serviceWorker?.getRegistration();
          if (reg) await reg.update();
        } catch {
          // ignore
        }
        renderUnlockScreen("发现新版本，正在更新，请重开页面");
        return;
      }
    }
  }

  renderUnlockScreen();
}

init();
