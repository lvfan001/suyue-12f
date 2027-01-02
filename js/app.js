/* suyue-shell-v5.6.2 */
import { createDial, updateDial } from "../kit/dial.js?v=5.6.2";
import { createStudio, landscape } from "./studio.js?v=5.6.2";
import { receipts, gradeWatcher, newerSnapshot, mode as siteMode, pagesGateway } from "./receipts.js?v=5.6.2";
import { parseAndStripClaimHash, parseClaimLink, createDirectGateway, takePreparedStartup, DIRECT_LOCK_KEY } from "./direct-gateway.js?v=5.6.2";
import {
  viewBox,
  shell,
  desks,
  homeDesk,
  landmarks,
  core,
  rooms,
  navGraph,
} from "./floorplan-data.js?v=5.6.2";
import {
  validateEnvelope,
  computeCtSha256Prefix,
  matchesSnapshot,
  validateSchedule,
  deriveAesKey,
  decryptSchedule,
  hasRememberedKey,
  loadRememberedKey,
  saveRememberedKey,
  clearRememberedKey,
  createLockSync,
} from "./crypto.js?v=5.6.2";
import {
  resolveProxyUrl,
  loadProxySession,
  clearProxySession,
  loadProxyCache,
  saveProxyCache,
  loginWithTeacherAccount,
  fetchLiveTeacherWorkspace,
  fetchFeedbackDetail,
  fetchHomeworkQuizAnswers,
  fetchMockVolDetail,
  fetchMockReportDetail,
  clearWorkbenchDetailCache,
} from "./proxy-client.js?v=5.6.2";
import {
  DESK_ROOM_ID,
  getRoomById,
  isPhysicalRoomId,
  nodeForRoomId,
  findShortestPath,
  simplifyCollinearPoints,
  resolveOnlineRoomsBySequence,
  buildDayItinerary,
  computeRouteArrows,
  computeSingleRoute,
  computeRoomStayPlans,
} from "./routing.js?v=5.6.2";
import { createPreferences } from "./preferences.js?v=5.6.2";
import { exportMonthPdf, downloadPaperPdf, revokeAllExportUrls } from "./pdf.js?v=5.6.2";
import { renderTimeline, updateTimelineClock, clampTimelineZoom } from "./timeline.js?v=5.6.2";
import {
  normalizeAnalyticsDataset,
  buildScheduleFallbackAnalytics,
  createDemoAnalyticsDataset,
  renderAnalyticsView,
} from "./analytics.js?v=5.6.2";
import {
  DEFAULT_BRIDGE_PORT,
  defaultBridgeConfig,
  probeLocalBridge,
  fetchBridgeState,
  fetchBridgeDetail,
  buildWorkbenchFromSources,
  scanProblem,
  createDemoWorkbenchDataset,
  getDemoWorkbenchDetail,
  buildOrcaRunPrompt,
  createPureActionButton,
  openEditorialReviewDrawer,
  closeEditorialReviewDrawer,
  renderWorkbenchView,
  openTeacherSetupDialog,
} from "./workbench.js?v=5.6.2";

const SVG_NS = "http://www.w3.org/2000/svg";
const lite = location.pathname.startsWith("/suyue-12f-lite/");
const workspace = siteMode === "workspace";
const directShell = !siteMode && !pagesGateway;
const officialDirectStartup = directShell && location.pathname.startsWith("/suyue-12f/");
const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const editionKey = key => lite ? "lite:"+key : key;
const tabSession = editionKey("suyue-workspace-session");
const resumeOwner = editionKey("suyue-resume-owner");
document.documentElement.dataset.edition = lite ? "lite" : "official";
const DATA_URL = "./data/schedule.enc.json";
const VERSION_URL = "./data/version.json";
const BRIDGE_COOLDOWN_MS = 5 * 60_000;
const LEGACY_DATA_CACHE = "suyue-12f-data-v1";
const DATA_CACHE = editionKey(LEGACY_DATA_CACHE);
const BJT_OFFSET_MS = 8 * 3600_000;
const MIN_SCALE = 1;
const MAX_SCALE = 3.2;
const AXIS_START_MIN = 8 * 60;  // 08:00
const AXIS_END_MIN = 22 * 60;   // 22:00
const AXIS_SPAN_MIN = AXIS_END_MIN - AXIS_START_MIN; // 840 min
const OCCUPANCY_END_MIN = 22 * 60 + 30;
const OCCUPANCY_SPAN_MIN = OCCUPANCY_END_MIN - AXIS_START_MIN;
const REGULAR_LESSON_SLOTS = [
  ["10:30", "12:30"], ["13:30", "15:30"], ["16:00", "18:00"], ["18:30", "20:30"],
].map(slot => slot.map(parseHhmmToMin));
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

const TIMELINE_ZOOM_KEY = editionKey("suyue-12f-timeline-zoom-v1");

function loadSavedTimelineZoom() {
  try {
    const raw = localStorage.getItem(TIMELINE_ZOOM_KEY);
    if (raw !== null) return clampTimelineZoom(Number(raw));
  } catch { /* ignore */ }
  return 1;
}

function saveTimelineZoom(z) {
  try {
    localStorage.setItem(TIMELINE_ZOOM_KEY, String(clampTimelineZoom(z)));
  } catch { /* ignore */ }
}

const VALID_URL_ROUTES = new Set(["schedule", "timeline", "workbench", "run", "analytics", "homework", "settings"]);
const VALID_TMODES = new Set(["day", "week", "month"]);
const VALID_WTABS = new Set(["all", "feedback", "homework", "mock", "students"]);
const VALID_ATABS = new Set(["roster", "hw", "mock", "fb"]);
const VALID_ACLASS = new Set(["ALL", "1v1", "GROUP"]);

function parseUrlHashState(hashStr = location.hash) {
  const raw = String(hashStr || "");
  if (!raw.startsWith("#") || raw.startsWith("#claim=")) return {};
  const [routePart, queryPart = ""] = raw.slice(1).split("?");
  const route = VALID_URL_ROUTES.has(routePart) ? routePart : "";
  const params = new URLSearchParams(queryPart);
  const dateRaw = params.get("date") || "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : "";
  const tmode = VALID_TMODES.has(params.get("mode")) ? params.get("mode") : "";
  const wtab = VALID_WTABS.has(params.get("wtab")) ? params.get("wtab") : "";
  const atab = VALID_ATABS.has(params.get("atab")) ? params.get("atab") : "";
  const aclass = VALID_ACLASS.has(params.get("aclass")) ? params.get("aclass") : "";
  return { route, date, tmode, wtab, atab, aclass };
}

function applyUrlHashState(schedule) {
  const parsed = parseUrlHashState();
  if (parsed.route === "homework") {
    state.activeStage = "homework";
    state.timelineOpen = false;
  } else if (parsed.route === "run" || parsed.route === "workbench") {
    state.activeStage = "workbench";
    state.timelineOpen = false;
  } else if (parsed.route === "analytics") {
    state.activeStage = "analytics";
    state.timelineOpen = false;
  } else if (parsed.route === "settings") {
    state.activeStage = "settings";
    state.timelineOpen = false;
  } else if (parsed.route === "timeline") {
    state.activeStage = null;
    state.timelineOpen = true;
  } else if (parsed.route === "schedule") {
    state.activeStage = null;
    state.timelineOpen = false;
  }
  if (parsed.tmode) state.timelineMode = parsed.tmode;
  if (parsed.wtab) state.workbenchUi.sectionTab = parsed.wtab;
  if (parsed.atab) state.analyticsUi.activeTab = parsed.atab;
  if (parsed.aclass) state.analyticsUi.classFilter = parsed.aclass;
  if (parsed.date && schedule?.windowDays?.some(d => d.date === parsed.date)) {
    state.selectedDate = parsed.date;
    state.calendarMonth = parsed.date.slice(0, 7);
    state.userSelectedDate = true;
  }
}

function syncUrlHashState() {
  if (!state.unlocked || !history?.replaceState) return;
  if (location.hash.startsWith("#claim=")) return;
  const route = state.activeStage
    ? state.activeStage
    : state.timelineOpen
      ? "timeline"
      : "schedule";
  const params = new URLSearchParams();
  if ((route === "schedule" || route === "timeline") && state.selectedDate && state.userSelectedDate) {
    params.set("date", state.selectedDate);
  }
  if (route === "timeline" && state.timelineMode && state.timelineMode !== "week") {
    params.set("mode", state.timelineMode);
  }
  if (route === "workbench" && state.workbenchUi.sectionTab && state.workbenchUi.sectionTab !== "all") {
    params.set("wtab", state.workbenchUi.sectionTab);
  }
  if (route === "analytics") {
    if (state.analyticsUi.activeTab && state.analyticsUi.activeTab !== "roster") {
      params.set("atab", state.analyticsUi.activeTab);
    }
    if (state.analyticsUi.classFilter && state.analyticsUi.classFilter !== "ALL") {
      params.set("aclass", state.analyticsUi.classFilter);
    }
  }
  const qs = params.toString();
  const nextHash = `#${route}${qs ? `?${qs}` : ""}`;
  if (location.hash !== nextHash) {
    try {
      history.replaceState(null, "", `${location.pathname}${location.search}${nextHash}`);
    } catch { /* ignore */ }
  }
}

const state = {
  unlocked: false,
  unlocking: false,
  authMode: "owner_offline", // "owner_offline" | "teacher_live" | "guest_local"
  liveSession: null,
  guestMode: false,
  unlockGeneration: 0,
  envelope: null,
  aesKey: null,
  schedule: null,
  studentsById: new Map(),
  timelineOpen: false,
  timelineMode: "week",
  timelineZoom: loadSavedTimelineZoom(),
  dayFocusLessonUid: null,
  dayFocusStudentId: null,
  activeStage: null, // null | "workbench" | "homework" | "analytics" | "settings"

  analyticsData: null,
  workbenchData: null,
  localFolderScan: null,
  bridgeConfig: defaultBridgeConfig(),
  bridgeInfo: { reachable: false, authenticated: false, orcaAgents: [] },
  bridgeCooldownUntil: 0,
  envelopeSha256: "",
  analyticsUi: { selectedStudent: "__ALL__", classFilter: "ALL", activeTab: "roster", searchText: "" },
  workbenchUi: { preset: "daily_all", sectionTab: "all", selectedKeys: new Set(), teacherNote: "", noteOpen: false, running: false, refreshing: false, lastRunReceipt: "", historyExpanded: {} },

  selectedDate: null,
  calendarMonth: null,
  monthOpen: false,
  userSelectedDate: false,
  lastKnownBjtDate: null,

  subView: null,    // null | "lesson" | "room" | "students"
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
  refreshUiState: "idle", // "idle" | "loading" | "success" | "error"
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
function applyReceipt(keys) {
  const work=state.workbenchData;
  if(!work) return;
  // For real grades the verified snapshot replaces pending and score together.
  const real = siteMode === "private" || directGateway.getInfo()?.siteMode === "private";
  const done = new Set(keys.filter(k => !real || !k.startsWith("hwg:")));
  const lists=[work.pendingFeedbacks,work.homeworks.toAssign,work.homeworks.toGrade,
               work.mocks.toAssign,work.mocks.toGrade,work.mocks.toReport];
  let changed=false;
  for (const rows of lists) {
    for (let i=rows.length-1;i>=0;i--) {
      if (!done.has(rows[i].key)) continue;
      state.workbenchUi.selectedKeys.delete(rows[i].key);
      rows.splice(i,1);changed=true;
    }
  }
  if(!changed) return;
  for(const row of work.studentMatrix) {
    const counts=lists.map(rows=>rows.filter(t=>t.student.split("、").includes(row.name)).length);
    [row.pendingFb,row.pendingHwAssign,row.pendingHwGrade]=counts;
    row.pendingMock=counts[3]+counts[4]+counts[5];
    row.totalPending=counts.reduce((a,b)=>a+b,0);
  }
  if(state.activeStage==="workbench") updateUI();
}
const PRIVATE_SITE_URL_KEY = editionKey("suyue-private-url-v1");
function normalizePrivateSiteUrl(raw) {
  const txt = String(raw || "").trim();
  if (!txt) return "";
  try {
    const parsed = new URL(txt.includes("://") ? txt : `https://${txt}`);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return `${parsed.origin}/`;
  } catch {
    return null;
  }
}
function getPrivateSiteUrl() {
  if (workspace) return "";
  try {
    const saved = normalizePrivateSiteUrl(localStorage.getItem(PRIVATE_SITE_URL_KEY));
    if (saved) return saved;
  } catch { /* ignore */ }
  const fromSchedule = normalizePrivateSiteUrl(
    state.schedule?.privateSiteUrl ||
    state.schedule?.localBridge?.privateSiteUrl ||
    state.bridgeConfig?.privateSiteUrl
  );
  return fromSchedule || "";
}
function savePrivateSiteUrl(raw) {
  const txt = String(raw || "").trim();
  const failure = {ok:false, message:"浏览器未保存，请允许本地存储后重试"};
  if (!txt) {
    try {
      localStorage.removeItem(PRIVATE_SITE_URL_KEY);
      if (localStorage.getItem(PRIVATE_SITE_URL_KEY) !== null) return failure;
    } catch { return failure; }
    return { ok: true, url: "" };
  }
  const normalized = normalizePrivateSiteUrl(txt);
  if (!normalized) return { ok: false, url: "" };
  try {
    localStorage.setItem(PRIVATE_SITE_URL_KEY, normalized);
    if (localStorage.getItem(PRIVATE_SITE_URL_KEY) !== normalized) return failure;
  } catch { return failure; }
  return { ok: true, url: normalized };
}
function openPrivateSite(hash = "") {
  if (workspace) return false;
  const base = getPrivateSiteUrl();
  if (!base) {
    openSetupModal();
    return false;
  }
  const target = base + (hash || "");
  window.open(target, "_blank", "noopener,noreferrer");
  return true;
}

const directOptions = {
  fastStartup: officialDirectStartup,
  onRevoked: (reason) => {
    if (state.unlocked || state.unlocking) {
      void lockApp(false, reason || "本机设备绑定已解除，请重新打开认领链接");
    }
  },
};
const preparedDirect = officialDirectStartup ? takePreparedStartup(directOptions.onRevoked) : null;
const directGateway = preparedDirect?.gateway || createDirectGateway(directOptions);

function directLock(value) {
  if (!officialDirectStartup) return false;
  try {
    if (value === true) localStorage.setItem(DIRECT_LOCK_KEY, "yes");
    if (value === false) localStorage.removeItem(DIRECT_LOCK_KEY);
    return localStorage.getItem(DIRECT_LOCK_KEY) === "yes";
  } catch { return false; }
}

let directForegroundCheck = null;
let directVisibilityRevision = 0;
let directNeedsRevalidate = false;
function isDirectAuthRejection(err) {
  return Boolean(
    err?.authRejected ||
    err?.code === "device_revoked" ||
    err?.code === "device_unknown" ||
    (err?.status === 401 && err?.code === "unauthorized")
  );
}

function concealDirectView() {
  if (officialDirectStartup && state.authMode === "direct_gateway") {
    directVisibilityRevision += 1;
    directNeedsRevalidate = true;
  }
}

function revealDirectView() {
  if (!officialDirectStartup || document.body.style.display !== "none") return;
  document.body.style.removeProperty("display");
}

async function revalidateDirectView() {
  if (!officialDirectStartup || state.authMode !== "direct_gateway" || !state.unlocked) return "already_visible";
  if (directLock()) {
    await lockApp(false);
    return false;
  }
  if (!directNeedsRevalidate && !state.directOffline && !state.directDelayed) return "already_visible";
  const visibility = directVisibilityRevision;
  if (directForegroundCheck?.visibility === visibility) return directForegroundCheck.promise;
  directNeedsRevalidate = false;
  const generation = state.unlockGeneration;
  const sameView = () => state.unlocked && state.unlockGeneration === generation &&
    directVisibilityRevision === visibility && document.visibilityState === "visible";
  const current = () => sameView() && !directLock();
  const promise = (async () => {
    try {
      if (directLock()) {
        await lockApp(false);
        return false;
      }
      if (!navigator.onLine) {
        state.directSyncing = false;
        state.directOffline = true;
        state.directDelayed = false;
        updateDirectFreshness();
        return "offline";
      }
      state.directSyncing = true;
      updateDirectFreshness();
      const knownVersion = state.schedule?.workbench?.syncVersion;
      const info = await directGateway.request("foreground", {
        knownVersion: /^\d{1,20}$/.test(knownVersion || "") ? knownVersion : undefined,
      });
      if (!current()) return false;
      state.directSyncing = false;
      state.directOffline = false;
      state.directDelayed = false;
      if (info) {
        if (!/^\d{1,20}$/.test(info.version || "") || newerSnapshot(knownVersion, info.version)) {
          state.directOffline = true;
          state.directDelayed = true;
          updateDirectFreshness();
          return "delayed";
        }
        if (newerSnapshot(info.version, state.schedule?.workbench?.syncVersion)) {
          const payload = info.schedule ? info : await directGateway.request("snapshot");
          if (!current()) return false;
          const next = payload.schedule?.workbench?.syncVersion;
          if (!/^\d{1,20}$/.test(next || "") || newerSnapshot(info.version, next)) {
            state.directOffline = true;
            state.directDelayed = true;
            updateDirectFreshness();
            return "delayed";
          }
          if (newerSnapshot(next, state.schedule?.workbench?.syncVersion)) commitGradeSnapshot(payload);
        }
      }
      updateDirectFreshness();
      if (info) void gradeUpdates.trigger(info);
      return "revalidated";
    } catch (error) {
      if (!sameView()) return false;
      state.directSyncing = false;
      if (isDirectAuthRejection(error)) {
        await directGateway.wipeLocal();
        await lockApp(false, error?.message || "本机设备绑定已解除，请重新打开认领链接");
        return false;
      }
      // Transient network timeout / offline / 5xx: keep current schedule visible, never kick back.
      state.directOffline = true;
      state.directDelayed = navigator.onLine !== false;
      updateDirectFreshness();
      return "delayed";
    }
  })().finally(() => {
    if (directForegroundCheck?.promise === promise) directForegroundCheck = null;
  });
  directForegroundCheck = { visibility, promise };
  return promise;
}

function updateDirectFreshness() {
  if (!dom.directFreshness) return;
  const text = state.directSyncing
    ? "正在同步…"
    : !navigator.onLine
      ? "离线 · 上次课表"
      : (state.directDelayed || state.directOffline)
        ? "连接延迟 · 上次课表"
        : "";
  dom.directFreshness.textContent = text;
  dom.directFreshness.hidden = !text;
}

async function revokeDirectDevice() {
  await directGateway.revokeSelf();
  directLock(false);
  await lockApp(false, "已解除本机绑定，请使用新的认领链接");
}

function unclaimedMode() {
  return directShell && standalone && !directGateway.isActive() ? "pair" : "teacher";
}

async function runDirectClaimFlow(claim, pasted = false) {
  if (!claim || globalThis.__suyueClaimInFlight || directGateway.isActive()) return;
  if (claim.error) {
    renderUnlockScreen(claim.error, unclaimedMode());
    globalThis.__suyueFlushShellReload?.();
    return;
  }
  state.unlocked = false;
  const generation = ++state.unlockGeneration;
  state.unlocking = true;
  runs.reset();
  globalThis.__suyueClaimInFlight = true;
  appRoot.replaceChildren(
    landscape(),
    htmlEl("main", { class: "unlock-screen" }, [
      htmlEl("div", { class: "unlock-card" }, [
        htmlEl("h1", { class: "unlock-title", text: "苏悦 12F" }),
        htmlEl("p", { class: "unlock-subtitle", text: "正在认领本机设备…" }),
      ]),
    ]),
  );
  try {
    const res = await directGateway.claim(claim);
    if (generation !== state.unlockGeneration) return;
    try { navigator.storage?.persist?.().catch(() => {}); } catch {}
    applyUnlockedSchedule(res.schedule, null, null, false, { directGateway: true, offline: res.offline });
  } catch (err) {
    if (generation !== state.unlockGeneration) return;
    state.unlocking = false;
    if (directGateway.isActive()) {
      renderUnlockScreen("本机已配对，请确认 Mac 在线后恢复直连", "teacher");
      return;
    }
    const retry = !pasted && ["offline", "claim_timeout", "rate_limited"].includes(err?.code);
    const message = err?.code && err instanceof Error ? err.message : "设备配对失败，请检查浏览器和网络后重试";
    renderUnlockScreen(message, pasted ? "pair" : unclaimedMode(), retry ? claim : null);
  } finally {
    globalThis.__suyueClaimInFlight = false;
    try { globalThis.__suyueFlushShellReload?.(); } catch {}
  }
}

const runs = receipts({
  el:htmlEl,
  onComplete:applyReceipt,
  scanIssue: currentScanIssue,
  snapshot: () => state.schedule,
  retryScan: () => handleRefreshBridge(),
  onScan: receipt => {
    if (!state.unlocked || (!directGateway.isActive() && siteMode !== "private")) return;
    if (state.activeStage === "workbench") paintGradeChange();
    if (receipt && !receipt.scanning && (receipt.completedKeys?.length || !receipt.items.length)) {
      void gradeUpdates.trigger();
    }
  },
  onNoteComplete: text => {
    if (state.workbenchUi.teacherNote !== text) return;
    state.workbenchUi.teacherNote = "";
    const input = dom.workbenchStage?.querySelector(".wb-note-input");
    if (input) {
      input.value = "";
      input.dispatchEvent(new Event("input"));
    }
  },
  account:()=>directGateway.isActive() ? "direct:"+(directGateway.getInfo()?.deviceId || "owner") : state.liveSession ? "teacher:"+state.liveSession.teacherUid : "owner",
  onExpired:()=>{if (state.unlocked) void lockApp(false,"登录会话已过期，请重新登录");},
  ownerAccess:()=>state.unlocked && state.authMode==="owner_offline" && state.aesKey ? {
    url:state.schedule?.privateSiteUrl || state.schedule?.localBridge?.privateSiteUrl,
    decrypt:env=>decryptSchedule(env,state.aesKey),
  } : null,
  token:()=>workspace && state.liveSession ? state.liveSession.token : !pagesGateway && state.authMode==="owner_offline" && state.unlocked && state.schedule?.localBridge?.token,
  refreshSession:()=>siteMode==="private" ? refreshCiphertextInBackground() : Promise.resolve("skipped"),
  directGateway,
});
async function requestPaper(route, body) {
  if (directGateway.isActive()) return directGateway.request(route, body);
  if (siteMode && !state.guestMode) return runs.request(route, body);
  if ((route === "paper" || route === "class-paper") && desktopLayout.matches && state.authMode === "owner_offline" && state.unlocked && state.bridgeConfig?.token) {
    const {port, token}=state.bridgeConfig;
    const path = route === "class-paper" ? "/api/workbench/class-paper" : "/api/workbench/paper";
    try {
      return await fetchBridgeDetail({port,token,path,body});
    } catch (error) {
      if (error.message === "invalid_target") throw new Error("未找到对应记录");
    }
  }
  const err = new Error(desktopLayout.matches ? "请连接本机桥接或打开个人私网" : "请打开个人私网查看完整讲评");
  err.needsPrivateSite = true;
  throw err;
}
const studio = createStudio({el:htmlEl, request:requestPaper, download:handleDownloadPaper,
  setup:openSetupModal, localFiles:()=>openSetupModal(true), openPrivateSite, getPrivateSiteUrl,
  lock:()=>lockApp(true), mode:siteMode,
  resolveImage:url=>directGateway.isActive() ? directGateway.fetchAssetObjectUrl(url) : Promise.resolve(url),
  directGateway, revokeDevice:revokeDirectDevice});
function liveGrades() {
  return state.unlocked && (siteMode === "private" ||
    (state.authMode === "direct_gateway" && directGateway.isActive()));
}

// IME composition cannot be restored by resetting a field's text and cursor.
let composing = false, deferredPaint = false;
document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", () => {
  composing = false;
  if (deferredPaint) queueMicrotask(paintGradeChange);
});
function paintGradeChange() {
  if (!state.unlocked) return;
  deferredPaint = composing;
  if (deferredPaint) return;
  const input = document.activeElement;
  const reply = input?.dataset?.reply;
  const analytics = input?.matches(".ana-search");
  if (analytics) state.analyticsUi.searchText = input.value;
  const position = (reply || analytics) && [input.selectionStart, input.selectionEnd];
  updateUI();
  if (reply || analytics) {
    const next = analytics ? dom.analyticsStage.querySelector(".ana-search") : dom.workbenchStage.querySelector('[data-reply="'+CSS.escape(reply)+'"]');
    next?.focus({preventScroll:true});
    next?.setSelectionRange(...position);
  }
}

function commitGradeSnapshot({schedule, envelope}) {
  if (!schedule.analytics?.homeworks || !schedule.workbench?.homeworks ||
      Date.parse(schedule.generatedAt) < Date.parse(state.schedule.generatedAt)) throw new Error("课表版本校验失败，请重试");
  applyUnlockedSchedule(schedule, envelope || null, state.aesKey, true,
    {directGateway: state.authMode === "direct_gateway", automatic: true});
}

let gradeNoticeTimer;
function clearGradeNotice() {
  clearTimeout(gradeNoticeTimer);
  document.getElementById("grade-sync-status")?.remove();
}

const gradeUpdates = gradeWatcher({
  enabled: liveGrades,
  version: () => state.schedule?.workbench?.syncVersion,
  probe: () => runs.request("changes"),
  download: async () => {
    if (state.authMode === "direct_gateway") return runs.request("snapshot");
    const envelope = await fetchEnvelope();
    return { schedule: await decryptSchedule(envelope, state.aesKey), envelope };
  },
  commit: commitGradeSnapshot,
  review: () => studio.syncReview(state.analyticsData),
  status: issue => {
    if (!liveGrades()) return;
    if (!issue && state.directOffline) {
      state.directOffline = false;
      state.bridgeInfo.reachable = state.bridgeInfo.authenticated = true;
      if (state.activeStage === "workbench") paintGradeChange();
    }
    updateDirectFreshness();
    clearGradeNotice();
    if (!issue) return;
    const message = issue === "not_logged_in" ? "成绩暂未同步，请在 Mac 登录 VA" : "成绩同步延迟，保留上次数据并自动重试";
    const alert = htmlEl("div", {id:"grade-sync-status", role:"status", text:message});
    appRoot.append(alert);
    gradeNoticeTimer = setTimeout(() => {
      alert.classList.add("is-dismissing");
      gradeNoticeTimer = setTimeout(() => alert.remove(), 200);
    }, 3600);
  },
});
const studioStages = {settings:"设置"};
const navTitles = {schedule:"课表", timeline:"时间轴", workbench:"工作台", analytics:"学情", ...studioStages};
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

const RAIL_ORDER_KEY = editionKey("suyue-12f-rail-order-v1");
const MOBILE_ORDER_KEY = editionKey("suyue-12f-mobile-order-v1");
const GUEST_STARS_KEY = editionKey("suyue-12f-guest-stars-v1");
const LIVE_SESSION_KEY = editionKey("suyue-12f-live-session-v1");
const LIVE_CACHE_KEY = editionKey("suyue-12f-live-cache-v1");
const PROXY_URL_KEY = editionKey("suyue-12f-proxy-url-v1");
const DEFAULT_RAIL_ORDER = ["schedule", "timeline", "workbench", "analytics", "settings"];
const DEFAULT_MOBILE_ORDER = ["schedule", "map", "workbench", "settings"];

function teacherStarsKey(uid) {
  return editionKey(`suyue-12f-teacher-stars-${encodeURIComponent(uid || "local")}`);
}

function loadNavOrder(storageKey, defaults) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved)) {
      const valid = saved.filter(id => defaults.includes(id));
      const missing = defaults.filter(id => !valid.includes(id));
      const merged = [...valid, ...missing];
      // Clean legacy removed keys (e.g. favorites / search / mobile analytics) from storage
      if (saved.length !== merged.length || saved.some((id, i) => merged[i] !== id)) {
        saveNavOrder(storageKey, merged);
      }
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
    if (v === null || v === undefined || v === false || (typeof v === "number" && Number.isNaN(v))) continue;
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
  if (name === "video" || name === "route") {
    svg.appendChild(svgEl("path", { d: name === "video"
      ? "M2 6h13v12H2zM15 10l7-4v12l-7-4z"
      : "M8 5h10a3 3 0 0 1 0 6H6a4 4 0 0 0 0 8h9M8 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0" }));
  } else if (name === "homework") {
    svg.appendChild(svgEl("path",{d:"M12 6Q8 3 2 5v15q6-2 10 1q4-3 10-1V5q-6-2-10 1v15M6 10h2.5m-2.5 4h2.5m7-4H18"}));
  } else if (name === "settings") {
    svg.appendChild(svgEl("circle",{cx:12,cy:12,r:3.3}));
    svg.appendChild(svgEl("path",{d:"M9.4 4.7 10.2 2h3.6l.8 2.7 2 .9 2.5-1.2 2.2 3.1-1.8 2.1.3 2.2 2.1 1.9-1.3 3.5-2.9-.2-1.8 1.5-.3 2.9-3.6.7-1.4-2.4L8 19l-2.3 1.4-2.6-2.8 1.1-2.5-.7-2.1L1 11.4l1-3.5 2.9-.1L6.7 6l-.1-2.5Z"}));
  } else if (name === "eye") {
    svg.appendChild(svgEl("path", { d: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 3 }));
  } else if (name === "eye-off") {
    svg.appendChild(svgEl("path", { d: "M3 3l18 18" }));
    svg.appendChild(svgEl("path", { d: "M10.6 10.6a2 2 0 0 0 2.8 2.8" }));
    svg.appendChild(svgEl("path", { d: "M9.9 5.2A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.3 4.3" }));
    svg.appendChild(svgEl("path", { d: "M6.6 6.6A17.2 17.2 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 4.3-.9" }));
  } else if (name === "clock") {
    svg.append(svgEl("circle", { cx: 12, cy: 12, r: 8.5 }), svgEl("path", { d: "M12 7.5V12l3 2" }));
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
    svg.appendChild(svgEl("rect", { x: 3, y: 5, width: 18, height: 16, rx: 3 }));
    svg.appendChild(svgEl("path", { d: "M7.5 3v4m9-4v4M3 10h18M8 14h.1m4 0h.1m4 0h.1M8 17h.1m4 0h.1" }));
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
    svg.appendChild(svgEl("path", { d: "M4 3v18M8 5h8v5H8zM11 14h10v5H11z" }));
  } else if (name === "workbench") {
    svg.appendChild(svgEl("rect", { x: 2, y: 6.5, width: 20, height: 14, rx: 2 }));
    svg.appendChild(svgEl("path", { d: "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M2 12h20M12 11v3" }));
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
  } else if (name === "check") {
    svg.appendChild(svgEl("path", { d: "M5.5 12.5 10 17l8.5-9.5", "stroke-width": 2.2 }));
  } else if (name === "alert") {
    svg.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 8.5 }));
    svg.appendChild(svgEl("line", { x1: 12, y1: 8, x2: 12, y2: 12.5, "stroke-width": 2 }));
    svg.appendChild(svgEl("circle", { cx: 12, cy: 16, r: 1, fill: "currentColor", stroke: "none" }));
  } else if (name === "online") {
    svg.appendChild(svgEl("rect", { x: 2.5, y: 6, width: 13.5, height: 12, rx: 2.5, "stroke-width": 2 }));
    svg.appendChild(svgEl("path", { d: "m16 10 5-2.8v9.6L16 14", "stroke-width": 2 }));
  } else if (name === "note") {
    svg.appendChild(svgEl("path", { d: "M12 20h8" }));
    svg.appendChild(svgEl("path", { d: "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" }));
  } else if (name === "command") {
    svg.appendChild(svgEl("polyline", { points: "5 8 10 12 5 16" }));
    svg.appendChild(svgEl("line", { x1: 12, y1: 16, x2: 19, y2: 16 }));
  } else if (name === "fit") {
    svg.appendChild(svgEl("path", { d: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" }));
  } else if (name === "history") {
    svg.appendChild(svgEl("path", { d: "M3.5 12a8.5 8.5 0 1 0 2.5-6l-2.5 2.5" }));
    svg.appendChild(svgEl("path", { d: "M3.5 4.5v4h4" }));
    svg.appendChild(svgEl("path", { d: "M12 7.5V12l3 2" }));
  } else if (name === "board") {
    svg.appendChild(svgEl("rect", { x: 3, y: 4, width: 18, height: 12, rx: 2 }));
    svg.appendChild(svgEl("path", { d: "M8 20h8M12 16v4M8.5 10l2.2 2.2 4.8-4.8" }));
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

async function fetchScheduleVersion() {
  try {
    const url = `${VERSION_URL}?fresh=${crypto.randomUUID()}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const obj = await res.json();
    if (!obj || typeof obj.updated_at !== "string" || typeof obj.sha256 !== "string") return null;
    return obj;
  } catch {
    return null;
  }
}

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
    if ((!siteMode || pagesGateway) && !navigator.onLine) throw new Error("offline");
    const envelope = await fetchEnvelope();
    state.usedCacheFallback = false;
    return envelope;
  } catch (err) {
    if (["sample", "local"].includes(siteMode)) throw err;
    // The original releases shared a cache name but stored separate absolute URLs.
    // Only consider the exact Lite snapshot and still require authenticated decryption.
    const url = new URL(DATA_URL, location.href).href;
    let cached = await window.caches?.match(url, { cacheName: DATA_CACHE });
    if (!cached && pagesGateway && lite) {
      cached = await window.caches?.match(url, { cacheName: LEGACY_DATA_CACHE });
    }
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

function lessonPrimaryName(lesson) {
  if (!lesson.isGroup && lesson.studentIds.length === 1) {
    return state.studentsById.get(lesson.studentIds[0])?.name || lesson.displayName;
  }
  return lesson.displayName || lessonStudentNames(lesson) || lesson.courseShort;
}

function formatHoursNum(val) {
  if (!Number.isFinite(val)) return "—";
  const rounded = Math.round(val * 100) / 100;
  return String(rounded);
}

function buildHoursRingDescriptor(rem, tot, isFinal, { label = "", durHours = 0 } = {}) {
  if (rem === null && !isFinal) return null;
  const isPiecewiseDone = !isFinal && rem !== null && rem <= 0;
  const isSingleLessonOrder = isPiecewiseDone && tot !== null && durHours > 0 && tot <= durHours + 1e-6;
  const ratio = isFinal
    ? 0
    : isPiecewiseDone
      ? 1
      : tot
        ? Math.max(0, Math.min(1, (rem ?? 0) / tot))
        : 0.5;
  const tone = isFinal
    ? "final"
    : isPiecewiseDone
      ? "pending"
      : (rem !== null && rem <= 2)
        ? "low"
        : "normal";

  let text;
  let shortText;
  if (isFinal) {
    text = tot ? `剩余 0h / 共 ${formatHoursNum(tot)}h · 末次课` : "末次课";
    shortText = tot ? `末次 · 共 ${formatHoursNum(tot)}h` : "末次课";
  } else if (isSingleLessonOrder) {
    text = `按次排课 ${formatHoursNum(tot)}h（非结课末节）`;
    shortText = `单次 ${formatHoursNum(tot)}h`;
  } else if (isPiecewiseDone) {
    text = tot ? `已排 ${formatHoursNum(tot)}h 均已上完（待续排）` : "当前排课已完（待续排）";
    shortText = tot ? `待续排 · 已排 ${formatHoursNum(tot)}h` : "待续排";
  } else if (tot) {
    text = `剩余 ${formatHoursNum(rem ?? 0)}h / 已排共 ${formatHoursNum(tot)}h`;
    shortText = `剩 ${formatHoursNum(rem ?? 0)}h / 共 ${formatHoursNum(tot)}h`;
  } else {
    text = `剩余 ${formatHoursNum(rem)}h`;
    shortText = `剩 ${formatHoursNum(rem)}h`;
  }
  return { rem, tot, ratio, tone, isFinal, isPiecewiseDone, text, shortText, name: label };
}

function getStudentHoursRingInfo(student) {
  if (!student) return null;
  const rem = Number.isFinite(student.hoursRemaining) ? student.hoursRemaining : null;
  const tot = Number.isFinite(student.hoursTotal) && student.hoursTotal > 0 ? student.hoursTotal : null;
  const isFinal = Boolean(student.isFinalWarning);
  const desc = buildHoursRingDescriptor(rem, tot, isFinal, { label: student.name });
  if (!desc) return null;
  return {
    rem: desc.rem,
    tot: desc.tot,
    ratio: desc.ratio,
    tone: desc.tone,
    isFinal: desc.isFinal,
    isPiecewiseDone: desc.isPiecewiseDone,
    title: student.name,
    shortText: desc.shortText,
    lines: [{ name: student.name, text: desc.text, tone: desc.tone }],
  };
}

function getLessonHoursRingInfo(lesson) {
  if (!lesson) return null;
  const durHours = (lesson.endMs && lesson.startMs)
    ? Math.max(0, (lesson.endMs - lesson.startMs) / 3600000)
    : 0;
  const alertsBySid = new Map((lesson.studentAlerts || []).map(a => [a.studentId, a]));
  const lessonRem = Number.isFinite(lesson.hoursRemaining) ? lesson.hoursRemaining : null;
  const lessonTot = Number.isFinite(lesson.hoursTotal) && lesson.hoursTotal > 0 ? lesson.hoursTotal : null;
  const lessonFinal = Boolean(lesson.isFinalLesson);

  if (lesson.isGroup || lesson.studentIds.length > 1) {
    // If specific members have per-lesson alerts, show the per-member breakdown.
    // Otherwise prefer this group lesson's own real remaining/total hours (avoid mixing separate 1v1 packages).
    if (alertsBySid.size > 0) {
      const members = [];
      for (const sid of lesson.studentIds) {
        const st = state.studentsById.get(sid);
        const alert = alertsBySid.get(sid);
        const rem = Number.isFinite(alert?.hoursRemaining)
          ? alert.hoursRemaining
          : (lessonRem !== null ? lessonRem : (Number.isFinite(st?.hoursRemaining) ? st.hoursRemaining : null));
        const tot = lessonTot ?? (Number.isFinite(st?.hoursTotal) && st.hoursTotal > 0 ? st.hoursTotal : null);
        const isFinal = alert ? Boolean(alert.isFinalLesson) : lessonFinal;
        const desc = buildHoursRingDescriptor(rem, tot, isFinal, { label: st?.name || sid, durHours });
        if (!desc) continue;
        members.push(desc);
      }
      if (members.length) {
        const toneRank = { final: 0, low: 1, normal: 2, pending: 3 };
        const sorted = [...members].sort((a, b) =>
          (toneRank[a.tone] ?? 9) - (toneRank[b.tone] ?? 9) ||
          (a.rem ?? 999) - (b.rem ?? 999) ||
          a.ratio - b.ratio
        );
        const urgent = sorted[0];
        return {
          rem: urgent.rem,
          tot: urgent.tot,
          ratio: urgent.ratio,
          tone: urgent.tone,
          isFinal: urgent.isFinal,
          isPiecewiseDone: urgent.isPiecewiseDone,
          title: `${lesson.displayName} · 成员课时`,
          shortText: urgent.shortText,
          lines: members.map(m => ({ name: m.name, text: m.text, tone: m.tone })),
        };
      }
    }
    if (lessonRem !== null || lessonFinal) {
      const desc = buildHoursRingDescriptor(lessonRem, lessonTot, lessonFinal, { label: "", durHours });
      if (desc) {
        return {
          rem: desc.rem,
          tot: desc.tot,
          ratio: desc.ratio,
          tone: desc.tone,
          isFinal: desc.isFinal,
          isPiecewiseDone: desc.isPiecewiseDone,
          title: lesson.displayName,
          shortText: desc.shortText,
          lines: [{ name: "", text: desc.text, tone: desc.tone }],
        };
      }
    }
  }

  const st = lesson.studentIds.length === 1 ? state.studentsById.get(lesson.studentIds[0]) : null;
  const rem = lessonRem !== null
    ? lessonRem
    : (Number.isFinite(st?.hoursRemaining) ? st.hoursRemaining : null);
  const tot = lessonTot ?? (Number.isFinite(st?.hoursTotal) && st.hoursTotal > 0 ? st.hoursTotal : null);
  // Strict per-lesson final basis: never let a future student snapshot override a non-final lesson.
  const isFinal = lessonRem !== null ? lessonFinal : Boolean(lessonFinal || st?.isFinalWarning);
  const desc = buildHoursRingDescriptor(rem, tot, isFinal, { label: st?.name || "", durHours });
  if (!desc) return null;
  return {
    rem: desc.rem,
    tot: desc.tot,
    ratio: desc.ratio,
    tone: desc.tone,
    isFinal: desc.isFinal,
    isPiecewiseDone: desc.isPiecewiseDone,
    title: st?.name || lesson.displayName,
    shortText: desc.shortText,
    lines: [{ name: st?.name || "", text: desc.text, tone: desc.tone }],
  };
}

let hoursPopoverEl = null;
let hoursPopoverAnchor = null;
let hoursPopoverShownAt = 0;

function ensureHoursPopover() {
  if (hoursPopoverEl && document.body.contains(hoursPopoverEl)) return hoursPopoverEl;
  hoursPopoverEl = htmlEl("div", {
    class: "hours-ring-popover",
    role: "tooltip",
    hidden: true,
  });
  document.body.appendChild(hoursPopoverEl);
  return hoursPopoverEl;
}

function hideHoursPopover() {
  if (hoursPopoverEl) hoursPopoverEl.hidden = true;
  hoursPopoverAnchor = null;
}

function showHoursPopover(anchorEl, info) {
  if (!anchorEl || !info) return;
  const pop = ensureHoursPopover();
  const rows = info.lines.map((line) => htmlEl("div", { class: `hrp-row is-${line.tone}` }, [
    info.lines.length > 1 && line.name ? htmlEl("strong", { class: "hrp-name", text: line.name }) : null,
    htmlEl("span", { class: "hrp-val tabular", text: line.text }),
  ]));
  pop.replaceChildren(...rows);
  pop.hidden = false;
  hoursPopoverAnchor = anchorEl;
  hoursPopoverShownAt = performance.now();

  const rect = anchorEl.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = rect.left + rect.width / 2 - popRect.width / 2;
  left = Math.max(10, Math.min(vw - popRect.width - 10, left));
  let top = rect.top - popRect.height - 8;
  let placedBelow = false;
  if (top < 10) {
    top = rect.bottom + 8;
    placedBelow = true;
  }
  if (top + popRect.height > vh - 10) {
    top = Math.max(10, vh - popRect.height - 10);
  }
  pop.style.left = `${left.toFixed(1)}px`;
  pop.style.top = `${top.toFixed(1)}px`;
  pop.dataset.placement = placedBelow ? "bottom" : "top";
}

function createHoursRingSvg(info, size = 16, strokeWidth = 2.4) {
  const half = size / 2;
  const r = Math.max(3, half - strokeWidth / 2 - 0.5);
  const circ = 2 * Math.PI * r;
  const isEmptyFinal = info.isFinal && (info.rem === null || info.rem <= 0);
  const visibleRatio = isEmptyFinal ? 0 : Math.max(0.08, Math.min(1, info.ratio));

  const svg = svgEl("svg", {
    class: `hours-ring-svg is-${info.tone}`,
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("circle", {
    class: "hr-track",
    cx: half,
    cy: half,
    r: r.toFixed(2),
    fill: "none",
    "stroke-width": strokeWidth,
  }));
  if (isEmptyFinal) {
    svg.appendChild(svgEl("circle", {
      class: "hr-final-ring",
      cx: half,
      cy: half,
      r: r.toFixed(2),
      fill: "none",
      "stroke-width": strokeWidth,
    }));
    svg.appendChild(svgEl("circle", {
      class: "hr-final-dot",
      cx: half,
      cy: half,
      r: Math.max(1.8, size * 0.14).toFixed(2),
    }));
  } else {
    svg.appendChild(svgEl("circle", {
      class: "hr-arc",
      cx: half,
      cy: half,
      r: r.toFixed(2),
      fill: "none",
      "stroke-width": strokeWidth,
      "stroke-linecap": "round",
      "stroke-dasharray": circ.toFixed(2),
      "stroke-dashoffset": (circ * (1 - visibleRatio)).toFixed(2),
      transform: `rotate(-90 ${half} ${half})`,
    }));
  }
  return svg;
}

function createHoursRingElement(info, { size = 16, strokeWidth = null } = {}) {
  if (!info) return null;
  const sw = strokeWidth ?? (size <= 14 ? 2.1 : size >= 40 ? 4.2 : 2.4);
  const aria = info.lines.map(l => (l.name ? `${l.name} ${l.text}` : l.text)).join("；");
  const trigger = htmlEl("span", {
    class: `hours-ring-trigger is-${info.tone}`,
    role: "button",
    tabIndex: 0,
    "aria-label": aria,
    "data-hours-tone": info.tone,
  }, [createHoursRingSvg(info, size, sw)]);
  if (size === 28 && Number.isFinite(info.rem) && !info.isFinal) {
    trigger.append(htmlEl("small", {class:"sy-hours", text:formatHoursNum(info.rem)}));
  }

  trigger.addEventListener("pointerenter", (ev) => {
    if (ev.pointerType !== "touch") showHoursPopover(trigger, info);
  });
  trigger.addEventListener("pointerleave", (ev) => {
    if (ev.pointerType !== "touch" && hoursPopoverAnchor === trigger) hideHoursPopover();
  });
  trigger.addEventListener("focus", () => {
    if (trigger.matches?.(":focus-visible")) showHoursPopover(trigger, info);
  });
  trigger.addEventListener("blur", () => {
    if (hoursPopoverAnchor === trigger) hideHoursPopover();
  });
  trigger.addEventListener("click", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    const justOpened = hoursPopoverAnchor === trigger && performance.now() - hoursPopoverShownAt < 250;
    if (hoursPopoverAnchor === trigger && hoursPopoverEl && !hoursPopoverEl.hidden && !justOpened) {
      hideHoursPopover();
    } else {
      showHoursPopover(trigger, info);
    }
  });
  trigger.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.stopPropagation();
      ev.preventDefault();
      if (hoursPopoverAnchor === trigger && hoursPopoverEl && !hoursPopoverEl.hidden) hideHoursPopover();
      else showHoursPopover(trigger, info);
    } else if (ev.key === "Escape") {
      hideHoursPopover();
    }
  });
  return trigger;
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

function hasOccupancyData(date = state.selectedDate) {
  return Boolean(
    !lite && state.schedule?.classroomOccupancy?.activeRooms?.length &&
    (state.schedule.classroomOccupancy.coveredDates?.includes(date) ?? true) &&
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

function stayPlanLessons(data) {
  return data?.planLessons || data?.physLessons || [];
}

function stayPlanKey(data, plan) {
  return JSON.stringify(stayPlanLessons(data).map(({ lesson }, i) => [lesson.lessonUid, plan.seq[i]]));
}

function getEffectiveRoomsMap(stayData, selectedPlan = null) {
  const list = stayPlanLessons(stayData);
  if (selectedPlan && Array.isArray(selectedPlan.seq) && selectedPlan.seq.length === list.length) {
    const map = new Map();
    list.forEach(({ lesson, isOnline }, i) => {
      const rid = selectedPlan.seq[i];
      map.set(lesson.lessonUid, {
        effectiveRoomId: rid,
        source: isOnline ? (rid === DESK_ROOM_ID ? "desk" : "recommended") : "scheduled",
        conflictFrom: null,
      });
    });
    return map;
  }
  if (stayData?.effectiveRooms instanceof Map) return stayData.effectiveRooms;
  return resolveOnlineRoomsBySequence(stayData?.dayLessons || getDayLessons(state.selectedDate, false));
}

function getEffectivePhysicalRoomForLesson(lessonUid, date = state.selectedDate) {
  const stayData = getStayPlans(state.schedule, date);
  const selectedPlan = getSelectedStayPlan(stayData);
  const effRooms = getEffectiveRoomsMap(stayData, selectedPlan);
  const entry = effRooms.get(lessonUid);
  if (entry && isPhysicalRoomId(entry.effectiveRoomId)) return entry.effectiveRoomId;
  const lesson = state.schedule?.lessons.find((l) => l.lessonUid === lessonUid);
  return lesson?.roomId && isPhysicalRoomId(lesson.roomId) ? lesson.roomId : null;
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
  const beforeList = stayPlanLessons(before);
  const afterList = stayPlanLessons(after);
  const nextLessons = new Map(afterList.map((item) => [item.lesson.lessonUid, item]));
  beforeList.forEach((previous) => {
    const uid = previous.lesson.lessonUid;
    const room = roomsByLesson.get(uid);
    const next = nextLessons.get(uid);
    const { seq, lesson } = next || previous;
    const roomLabel = room === DESK_ROOM_ID ? "工位" : room;
    const reason = !next ? "课节已取消或移出当日"
      : !after.ok ? "最新课表缺少闲忙，无法确认可用"
      : after.roomIssue?.(room, next);
    if (reason) reasons.push(`第 ${seq} 节 ${lesson.startTime}–${lesson.endTime} ${roomLabel}：${reason}`);
  });
  for (const { seq, lesson } of afterList) {
    if (!roomsByLesson.has(lesson.lessonUid)) {
      reasons.push(`第 ${seq} 节 ${lesson.startTime}–${lesson.endTime} ${lesson.roomId || "线上"}：课表新增或调整了课节`);
    }
  }
  if (!reasons.length) {
    const rooms = afterList.map(({ lesson }) => roomsByLesson.get(lesson.lessonUid));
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
  const effRooms = getEffectiveRoomsMap(data, plan);
  return buildDayItinerary(itinerary.lessons.map(({ lesson }) => lesson), priorityUid, effRooms);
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

  const oldPlanItems = new Map(stayPlanLessons(before).map((item) => [item.lesson.lessonUid, item]));
  const newPlanItems = new Map(stayPlanLessons(after).map((item) => [item.lesson.lessonUid, item]));
  for (const data of [before, after]) {
    const list = stayPlanLessons(data);
    for (const plan of [...data.plans, data.baseline].filter(Boolean)) {
      list.forEach(({ lesson }, i) => {
        const oldItem = oldPlanItems.get(lesson.lessonUid);
        const item = newPlanItems.get(lesson.lessonUid);
        if (!oldItem || !item) return;
        const room = plan.seq[i];
        if (!room || room === DESK_ROOM_ID) return;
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
  if (before.ok && !after.ok && stayPlanLessons(before).length) changes.add("最新数据缺少教室闲忙");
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
  const ts = state.schedule?.generatedAt || state.envelope?.updated_at || "";
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : "--";
}

function formatUpdatedClock() {
  const ts = state.schedule?.generatedAt || state.envelope?.updated_at || "";
  const m = ts.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : "--:--";
}

function createRefreshButtonInner(iconSize = 18) {
  return htmlEl("span", { class: "refresh-morph", "aria-hidden": "true" }, [
    htmlEl("span", { class: "refresh-layer is-idle" }, [createIconSvg("refresh", iconSize)]),
    htmlEl("span", { class: "refresh-layer is-loading" }, [createIconSvg("refresh", Math.max(15, iconSize - 2))]),
    htmlEl("span", { class: "refresh-layer is-success" }, [createIconSvg("check", Math.max(15, iconSize - 1))]),
    htmlEl("span", { class: "refresh-layer is-error" }, [createIconSvg("alert", Math.max(15, iconSize - 1))]),
  ]);
}

function syncRefreshButtons() {
  const uiState = state.refreshUiState || "idle";
  const tip = uiState === "loading"
    ? "正在刷新同步…"
    : uiState === "success"
      ? `已同步 · ${formatUpdatedClock()}`
      : uiState === "error"
        ? "刷新失败 · 点击重试"
        : state.updateAvailable
          ? "发现新版本 · 点击刷新更新"
          : `点击刷新数据 · 上次同步 ${formatUpdatedClock()}`;

  const buttons = [dom.railRefreshBtn, dom.mobileRefreshBtn, dom.mobileMapRefreshBtn].filter(Boolean);
  for (const btn of buttons) {
    btn.dataset.refreshState = uiState;
    btn.setAttribute("aria-busy", String(uiState === "loading"));
    btn.setAttribute("aria-label", tip);
    btn.title = tip;
    if (btn === dom.railRefreshBtn) {
      btn.setAttribute("data-tooltip", tip);
    }
  }
}

function setRefreshUiState(nextState, autoResetMs = 0) {
  if (refreshFeedbackTimer) {
    clearTimeout(refreshFeedbackTimer);
    refreshFeedbackTimer = null;
  }
  state.refreshUiState = nextState;
  syncRefreshButtons();
  if (autoResetMs > 0) {
    refreshFeedbackTimer = setTimeout(() => {
      refreshFeedbackTimer = null;
      if (!state.refreshing) {
        state.refreshUiState = "idle";
        syncRefreshButtons();
      }
    }, autoResetMs);
  }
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
  const syncingWorkbench = state.activeStage === "workbench";
  if (syncingWorkbench) state.workbenchUi.refreshing = true;
  setRefreshUiState("loading");

  if (state.authMode === "teacher_live" && state.liveSession) {
    try {
      const ok = await refreshLiveTeacherSession({ silentToast: true });
      if (!state.unlocked) return;
      setRefreshUiState(ok ? "success" : "error", ok ? 1250 : 2400);
    } finally {
      state.refreshing = false;
    }
    return;
  }

  if (state.guestMode) {
    try {
      const ok = await handleRefreshBridge({ silentToast: true });
      if (!state.unlocked) return;
      setRefreshUiState(ok ? "success" : "error", ok ? 1250 : 2400);
    } finally {
      state.refreshing = false;
    }
    return;
  }

  void preferences.sync();
  void navigator.serviceWorker?.getRegistration().then(reg => reg?.update()).catch(() => {});
  let result = "error";
  const previousNotice = state.stayNotice;
  const previousAlert = state.stayAlert;
  try {
    // On desktop with an authenticated local bridge, trigger a live VisionESchool refresh first
    // so cancelled/added lessons and 63-room occupancy update immediately without waiting for Pages.
    const isDirect = directGateway.isActive();
    let usedLiveBridge = (siteMode || isDirect) && await probeAndSyncLocalBridge(true);
    if(usedLiveBridge) result="updated";
    const cfg = state.bridgeConfig;
    const bridgeAllowed = !siteMode && !isDirect && desktopLayout.matches && navigator.onLine && cfg?.token && Number.isInteger(cfg.port) &&
      Date.now() >= state.bridgeCooldownUntil;
    if (bridgeAllowed) {
      const health = await probeLocalBridge(cfg.port, cfg.token);
      if (state.unlocked && health.reachable && health.mode === "owner") {
        state.bridgeCooldownUntil = 0;
        usedLiveBridge = await probeAndSyncLocalBridge(true, health);
        if (usedLiveBridge) result = "updated";
      } else if (!health.reachable) {
        state.bridgeCooldownUntil = Date.now() + BRIDGE_COOLDOWN_MS;
      }
    }
    if (!usedLiveBridge && !siteMode && !isDirect) {
      result = await refreshCiphertextInBackground();
    } else if ((siteMode || isDirect) && !usedLiveBridge) {
      state.refreshError = scanProblem(currentScanIssue()) + "，已保留上次数据";
    }
  } finally {
    state.refreshing = false;
    if (syncingWorkbench) {
      state.workbenchUi.refreshing = false;
      dom.workbenchKey = "";
    }
    if (!state.unlocked) return;
    if (syncingWorkbench && (result === "updated" || result === "unchanged")) {
      void runs.query();
      updateUI();
    }
    const changes = state.stayNotice !== previousNotice &&
      state.stayNotice?.date === state.selectedDate && state.stayNotice.messages;
    if (result === "updated" || result === "unchanged") {
      setRefreshUiState("success", 1250);
      if (result === "updated" && ((state.stayAlert && state.stayAlert !== previousAlert) ||
          (changes?.length && appRoot.querySelector(".stay-notice")))) {
        state.toastMessage = null;
        renderToastBar();
      } else if (result === "updated" && changes?.length) {
        showToast(changes.join("；"), false, 5200);
      }
    } else if (result === "update_available") {
      setRefreshUiState("idle");
    } else {
      setRefreshUiState("error", 2600);
      if (state.refreshError) showToast(state.refreshError, true, 3600);
    }
    updateNavigation();
  }
}

function refreshCiphertextInBackground() {
  if (pagesGateway || !state.unlocked || !state.aesKey) return Promise.resolve("skipped");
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
    // Fast version check (~120 bytes): skip downloading 471 KB schedule.enc.json when unchanged
    if (state.envelope) {
      const ver = await fetchScheduleVersion();
      if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
      if (ver) {
        if (!state.envelopeSha256 && state.envelope.ct_b64) {
          state.envelopeSha256 = await computeCtSha256Prefix(state.envelope.ct_b64);
        }
        if (gen !== state.unlockGeneration || !state.unlocked) return "skipped";
        if (matchesSnapshot(ver, state.envelope, state.envelopeSha256)) {
          if (state.refreshError && state.toastMessage === state.refreshError) {
            state.toastMessage = null;
            renderToastBar();
          }
          state.refreshError = "";
          state.usedCacheFallback = false;
          state.updateAvailable = false;
          state.isOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;
          return "unchanged";
        }
      }
    }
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
    if (!siteMode && state.schedule?.generatedAt && freshEnv.updated_at < state.schedule.generatedAt) {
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
  if (state.authMode === "teacher_live") {
    await refreshLiveTeacherSession();
    return;
  }
  const result = await refreshCiphertextInBackground();
  if (!state.unlocked || state.selectedDate !== date) return;
  if (result === "error") showToast(state.refreshError, true, 4200);
  if (result === "unchanged" ||
      (result === "updated" && state.stayNotice === notice && state.stayAlert === alert)) {
    showToast(lite ? "课表无变化" : "课表与教室闲忙无变化", false, 1800);
  }
}

async function handleExportMonth(event) {
  const button = event?.currentTarget;
  const report = (message, failed) => {
    showToast(message, failed, 1100);
    if (!button) return;
    button.dataset.export = failed ? "失败" : "已生成";
    clearTimeout(button.restore);
    button.restore = setTimeout(() => { delete button.dataset.export; },1100);
  };
  if (!state.schedule || !state.selectedDate) return;
  const month = state.selectedDate.slice(0, 7);
  const schedule = state.schedule;
  const current = () => state.unlocked && state.schedule === schedule;
  try {
    await exportMonthPdf(schedule.lessons, month, getMonthGridDates(month), current);
    if (current()) report(`已生成 ${Number(month.slice(5))}月课表 PDF`,false);
  } catch {
    if (current()) report("未能生成 PDF，请重试", true);
  }
}

// ===== Auth Lifecycle =====

function applyUnlockedSchedule(schedule, envelope, aesKey, preserveSelection = false, options = {}) {
  const isDirect = Boolean(options.directGateway);
  const incremental = preserveSelection && dom.shellEl && (isDirect || siteMode === "private");
  const version = state.schedule?.workbench?.syncVersion;
  const nextVersion = schedule.workbench?.syncVersion;
  if (incremental && version) {
    if (!nextVersion || newerSnapshot(version, nextVersion)) return false;
    if (!newerSnapshot(nextVersion, version)) {
      const recovering = (state.directOffline && !options.offline) ||
        (state.directSyncing && !options.syncing) ||
        (state.directDelayed && !options.delayed) ||
        Boolean(state.workbenchUi.scanError);
      if (!recovering) return true;
    }
  }
  if (incremental && isDirect) void directGateway.cacheSnapshot(schedule);
  if (incremental) studio.noteGrades(state.analyticsData, schedule.analytics);
  const panelScroll = preserveSelection ? dom.panelStage?.scrollTop : 0;
  const canCache = !isDirect && (!lite || !("classroomOccupancy" in schedule));
  if (lite) delete schedule.classroomOccupancy;
  if (canCache && envelope && !["local", "sample"].includes(siteMode) && "caches" in window) {
    caches.open(DATA_CACHE)
      .then((cache) => cache.put(
        new URL(DATA_URL, location.href),
        new Response(JSON.stringify(envelope), { headers: { "Content-Type": "application/json" } })
      ))
      .then(async () => {
        if (pagesGateway && lite && await caches.has(LEGACY_DATA_CACHE)) {
          // Retire this one legacy entry only after the new cache write succeeds.
          const shared = await caches.open(LEGACY_DATA_CACHE);
          await shared.delete(new URL(DATA_URL, location.href));
        }
      })
      .catch(() => {});
  }
  state.unlocking = false;
  state.unlocked = true;
  state.guestMode = !isDirect && !envelope && !aesKey;
  state.authMode = isDirect ? "direct_gateway" : state.guestMode ? "guest_local" : "owner_offline";
  state.directOffline = isDirect ? Boolean(options.offline) : false;
  state.directSyncing = isDirect ? Boolean(options.syncing) : false;
  state.directDelayed = isDirect ? Boolean(options.delayed) : false;
  if (document.visibilityState !== "visible") concealDirectView();
  state.workbenchUi.scanError = schedule.workbench?.scanError || null;
  if (!options.offline && !state.workbenchUi.scanError) {
    state.refreshError = "";
  }
  state.liveSession = null;
  state.envelope = envelope;
  state.envelopeSha256 = "";
  if (envelope?.ct_b64) {
    void computeCtSha256Prefix(envelope.ct_b64).then((h) => {
      if (state.envelope === envelope) state.envelopeSha256 = h;
    });
  }
  state.aesKey = aesKey;
  state.schedule = schedule;
  if (isDirect) updateDirectFreshness();
  state.studentsById = new Map(schedule.students.map((s) => [s.id, s]));

  if (isDirect) {
    runs.bindAccount();
  } else if (workspace && !state.guestMode) {
    runs.bindAccount();
    if (!pagesGateway) try {localStorage.setItem(resumeOwner,"yes");} catch {}
  }
  if (!preserveSelection) applyUrlHashState(schedule);
  if (isDirect) {
    state.bridgeConfig={port:0,token:"",botName:"蟹蟹你"};
    state.bridgeInfo={botName:"蟹蟹你",reachable:!options.offline,authenticated:!options.offline,orcaAgents:[]};
  } else if (siteMode) {
    state.bridgeConfig={port:0,token:"",botName:"蟹蟹你"};
    state.bridgeInfo={botName:"蟹蟹你",reachable:true,authenticated:true,orcaAgents:[]};
  } else if (schedule.localBridge?.token) {
    state.bridgeConfig = {
      port: schedule.localBridge.port || DEFAULT_BRIDGE_PORT,
      token: schedule.localBridge.token,
      botName: state.bridgeConfig?.botName || "白费劲",
      privateSiteUrl: normalizePrivateSiteUrl(schedule.localBridge.privateSiteUrl || schedule.privateSiteUrl) || "",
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
  if (!preserveSelection) {
    const urlDate = parseUrlHashState().date;
    if (urlDate && validDates.has(urlDate)) {
      state.selectedDate = urlDate;
      state.calendarMonth = urlDate.slice(0, 7);
      state.userSelectedDate = true;
    }
  }
  if (!validDates.has(state.selectedDate)) {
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

  if (incremental) {
    dom.timelineKey = dom.workbenchKey = dom.analyticsKey = "";
    if (state.activeStage !== "settings") paintGradeChange();
    if (!options.automatic) void gradeUpdates.trigger();
    return;
  }
  startTimers();
  renderApp();
  gradeUpdates.stop();
  if (liveGrades()) void gradeUpdates.trigger();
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
  if (!siteMode && !isDirect && desktopLayout.matches && navigator.onLine) void probeAndSyncLocalBridge(false);
  if (panelScroll && dom.panelStage) dom.panelStage.scrollTop = panelScroll;
}

function stopTimers() {
  if (tickTimer) { clearTimeout(tickTimer); tickTimer = null; }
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
      void checkStayRoute();
    }
  }, 5 * 60_000);
  // Update schedule clocks and advance live occupancy when its minute changes.
  const tick = () => {
    tickTimer = setTimeout(tick, 60000 - Date.now() % 60000 + 10);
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
  };
  tickTimer = setTimeout(tick, 60000 - Date.now() % 60000 + 10);
}

function patchLiveClockNodes(focus, nowMs, instant=false) {
  if (state.activeStage) return;
  if (state.timelineOpen) {
    updateTimelineClock(dom.timeline, getBjtParts(nowMs));
    return;
  }
  const progress = getLessonProgressRatio(focus, nowMs);
  appRoot.querySelectorAll("[data-sy-live]").forEach(node => updateDial(node, focus.kind, progress, instant));
  if (!desktopLayout.matches && state.mobileMapOpen) renderMobileSheet(null, nowMs);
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

let liveRequestId = 0;

// One generation guard covers first login, restored sessions and overlapping refreshes.
async function loadTeacherWorkspace(session, options, preserveSelection) {
  const requestId = ++liveRequestId;
  const generation = state.unlockGeneration;
  const current = () => generation === state.unlockGeneration && requestId === liveRequestId;
  if (workspace) {
    const data=await runs.request("workspace",{},false,session.token);
    if (!current()) return false;
    if (data.teacherUid!==session.teacherUid || data.schedule.localBridge ||
        (lite && "classroomOccupancy" in data.schedule)) throw new Error("教师工作区不匹配");
    validateSchedule(data.schedule, data.schedule.generatedAt);
    if (!pagesGateway) try { sessionStorage.setItem(tabSession,JSON.stringify(session)); } catch {}
    applyLiveTeacherWorkspace(session,data,{preserveSelection});
    return true;
  }
  const fast = await fetchLiveTeacherWorkspace(session, {
    ...options, includeOccupancy: !lite, progressive: true,
    existingWorkbench: preserveSelection ? state.workbenchData : null,
  });
  void fast.backgroundPromise.then(full => {
    if (!current()) return;
    if (state.selectedStayPlan) checkSelectedStayPlan(getStayPlans(), getStayPlans(full.schedule));
    saveProxyCache(LIVE_CACHE_KEY, session.teacherUid, full);
    applyLiveTeacherWorkspace(session, full, { preserveSelection: true });
    showToast("三个月课表与工作台已更新", false, 1600);
  }).catch(err => {
    if (!current()) return;
    if (err?.code === "session_expired") return lockApp(false, "登录会话已过期，请重新登录");
    showToast("完整课表未同步成功，已保留当前数据，请重试", true, 4200);
  });
  if (!current()) return false;
  // Keep other months and lesson-specific student IDs while the full refresh runs.
  if (preserveSelection && state.schedule) {
    const old = state.schedule;
    const [start, end] = fast.schedule.recentRange;
    const outside = l => l.date < start || l.date >= end;
    const previous = new Map(old.lessons.map(l => [l.lessonUid, l]));
    const recent = fast.schedule.lessons.map(l => {
      const item = previous.get(l.lessonUid);
      if (!item || item.classUid !== l.classUid) return l;
      return { ...item, startMs: l.startMs, endMs: l.endMs, startTime: l.startTime,
        endTime: l.endTime, date: l.date, mode: l.mode, roomId: l.roomId, rawRoomName: l.rawRoomName };
    });
    const ids = new Set(recent.map(l => l.lessonUid));
    const lessons = old.lessons.filter(l => outside(l) && !ids.has(l.lessonUid)).concat(recent);
    const used = new Set(lessons.flatMap(l => l.studentIds));
    const students = new Map([...fast.schedule.students, ...old.students].map(s => [s.id,s]));
    const merged = { ...old, lessons: lessons.sort((a,b) => a.startMs - b.startMs),
      students: [...students.values()].filter(s => used.has(s.id)) };
    const occ = fast.schedule.classroomOccupancy;
    if (occ && old.classroomOccupancy) {
      const slots = { ...old.classroomOccupancy.slots };
      for (const date of occ.coveredDates) slots[date] = occ.slots[date] || {};
      merged.classroomOccupancy = { ...old.classroomOccupancy, activeRooms: occ.activeRooms, slots };
    } else if (occ) merged.classroomOccupancy = occ;
    if (state.selectedStayPlan) checkSelectedStayPlan(getStayPlans(), getStayPlans(merged));
    applyLiveTeacherWorkspace(session, { schedule: merged, workbench: fast.workbench }, { preserveSelection: true });
  } else {
    applyLiveTeacherWorkspace(session, fast, { preserveSelection: false });
  }
  showToast("近期课表已更新，正在补齐三个月数据", false, 2400);
  return true;
}

async function refreshLiveTeacherSession({ silentToast = false } = {}) {
  if (!state.liveSession || state.authMode !== "teacher_live") return false;
  const gen = state.unlockGeneration;
  try {
    return await loadTeacherWorkspace(state.liveSession, { proxyUrl: resolveProxyUrl(PROXY_URL_KEY) }, true);
  } catch (err) {
    if (gen !== state.unlockGeneration) return false;
    if (err?.code === "session_expired") {
      await lockApp(false, "登录会话已过期，请重新登录");
      return false;
    }
    if (!silentToast) showToast(err?.message || "刷新失败，已保留当前课表", true, 3400);
    return false;
  }
}

function applyLiveTeacherWorkspace(session, { schedule, workbench }, { preserveSelection = false } = {}) {
  const panelScroll = preserveSelection ? dom.panelStage?.scrollTop : 0;
  const timeline = preserveSelection && dom.timeline?.querySelector(".time-scroll");
  const scroll = timeline && [timeline.scrollLeft, timeline.scrollTop];
  state.unlocking = false;
  state.unlocked = true;
  state.authMode = "teacher_live";
  state.liveSession = session;
  state.guestMode = false;
  if (workspace) {
    runs.bindAccount();
    if (!preserveSelection && location.hash==="#homework") state.activeStage="homework";
    if (!preserveSelection && location.hash==="#run") state.activeStage="workbench";
  }
  state.envelope = null;
  state.aesKey = null;
  state.schedule = schedule;
  state.studentsById = new Map((schedule.students || []).map((s) => [s.id, s]));
  state.workbenchData = workbench || schedule.workbench || null;
  // Never connect owner's preference Worker or auto-fill owner's bridge bot name
  preferences.disconnect();
  state.preferenceStatus = `仅本机（${session.teacherName || session.teacherUid}）`;
  if (!preserveSelection) {
    state.bridgeConfig = defaultBridgeConfig({ teacherMode: true });
    // Keep analyticsData empty until teacher explicitly imports local analytics
    state.analyticsData = null;
  }

  if (workspace) {
    state.analyticsData = normalizeAnalyticsDataset(schedule.analytics);
    state.bridgeConfig = {port:0,token:"",botName:session.teacherName};
    state.bridgeInfo = {reachable:true,authenticated:true,botName:session.teacherName,orcaAgents:[]};
  }
  occupancySchedule = null;
  occupancyDate = null;
  occupancyRooms.clear();
  stayPlansSchedule = null;
  stayPlansByDate.clear();

  const todayYmd = getBjtParts().ymd;
  state.lastKnownBjtDate = todayYmd;

  const validDates = new Set(schedule.windowDays.map((d) => d.date));
  if (!preserveSelection) {
    const urlDate = parseUrlHashState().date;
    if (urlDate && validDates.has(urlDate)) {
      state.selectedDate = urlDate;
      state.calendarMonth = urlDate.slice(0, 7);
      state.userSelectedDate = true;
    }
  }
  if (!validDates.has(state.selectedDate)) {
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

  // Strictly load per-teacher isolated local favorites
  try {
    const saved = JSON.parse(localStorage.getItem(teacherStarsKey(session.teacherUid)));
    favorites.clear();
    if (Array.isArray(saved)) {
      for (const rid of saved) if (getRoomById(rid)) favorites.add(rid);
    }
  } catch { favorites.clear(); }

  dom.timelineKey = "";
  dom.workbenchKey = "";
  dom.analyticsKey = "";

  if (!dom.shellEl) {
    startTimers();
    renderApp();
  } else {
    updateUI();
  }
  if (panelScroll && dom.panelStage) dom.panelStage.scrollTop = panelScroll;
  if (scroll) dom.timeline?.querySelector(".time-scroll")?.scrollTo(...scroll);
}

async function lockApp(broadcast = true, errorMessage = "") {
  gradeUpdates.stop({reset: true});
  clearGradeNotice();
  composing = deferredPaint = false;
  if (directGateway.isActive()) {
    if (broadcast) directLock(true);
    void directGateway.request("logout").catch(() => {});
    directGateway.revokeObjectUrls();
  }
  if (workspace && !state.guestMode) {
    if (!pagesGateway) try { sessionStorage.removeItem(tabSession); } catch {}
    if (!pagesGateway && !state.liveSession) try {localStorage.removeItem(resumeOwner);} catch {}
    // A reload drops the API session. Only explicit lock/logout forgets the pairing.
    void runs.request(pagesGateway && !broadcast ? "suspend" : "logout").catch(()=>{});
  }
  studio.clear();runs.reset();
  const prevAuthMode = state.authMode;
  const wasGuest = state.guestMode;
  preferences.disconnect();
  state.unlockGeneration += 1;
  state.unlocked = false;
  state.unlocking = false;
  state.directOffline = false;
  state.directSyncing = false;
  state.directDelayed = false;
  directNeedsRevalidate = false;
  revealDirectView();
  state.authMode = "owner_offline";
  state.liveSession = null;
  state.guestMode = false;
  state.aesKey = null;
  state.schedule = null;
  state.studentsById = new Map();
  state.timelineOpen = false;
  state.timelineMode = "week";
  state.dayFocusLessonUid = null;
  state.dayFocusStudentId = null;
  state.activeStage = null;

  state.refreshUiState = "idle";
  state.analyticsData = null;
  state.workbenchData = null;
  state.localFolderScan = null;
  state.bridgeConfig = defaultBridgeConfig();
  bridgeRequest = null;
  state.bridgeInfo = { reachable: false, authenticated: false, orcaAgents: [] };
  state.workbenchUi = { preset: "daily_all", sectionTab: "all", selectedKeys: new Set(), teacherNote: "", noteOpen: false, running: false, refreshing: false, lastRunReceipt: "", historyExpanded: {} };
  state.analyticsUi = { selectedStudent: "__ALL__", classFilter: "ALL", activeTab: "roster", searchText: "" };
  closeEditorialReviewDrawer(appRoot);
  clearWorkbenchDetailCache();
  hideHoursPopover();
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
  revealDirectView();
  if (prevAuthMode === "teacher_live") {
    if (!workspace) clearProxySession(LIVE_SESSION_KEY, LIVE_CACHE_KEY);
  } else if (!wasGuest && !pagesGateway) {
    await clearRememberedKey();
    if (broadcast && lockSync) lockSync.broadcastLock();
  }
  const nextLoginMode = errorMessage && errorMessage.includes("口令") ? "owner" : unclaimedMode();
  renderUnlockScreen(errorMessage, siteMode && !workspace ? "owner" : nextLoginMode);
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

function applyBridgeSchedule(raw, { force = false } = {}) {
  if (!raw) return false;
  const { localBridge, preferenceSync, privateSiteUrl, ...schedule } = raw;
  if (lite) delete schedule.classroomOccupancy;
  validateSchedule(schedule, schedule.generatedAt);
  if (!state.guestMode && !force && state.schedule?.generatedAt && schedule.generatedAt <= state.schedule.generatedAt) {
    return false;
  }
  if (!state.guestMode && state.schedule) {
    const previousAlert = state.stayAlert;
    const routeChanges = getRouteChanges(schedule);
    const conflictDetected = state.stayAlert && state.stayAlert !== previousAlert;
    const messages = conflictDetected ? [] : routeChanges;
    if (conflictDetected) state.stayNotice = null;
    if (messages.length) state.stayNotice = { date: state.selectedDate, messages };
  }
  state.schedule = schedule;
  state.studentsById = new Map(schedule.students.map(s => [s.id, s]));
  occupancySchedule = null;
  occupancyDate = null;
  occupancyRooms.clear();
  stayPlansSchedule = null;
  stayPlansByDate.clear();
  if (!schedule.windowDays.some(day => day.date === state.selectedDate)) {
    state.selectedDate = schedule.windowDays[0].date;
  }
  state.calendarMonth = state.selectedDate.slice(0, 7);
  if (state.filterStudentId && !state.studentsById.has(state.filterStudentId)) {
    state.filterStudentId = null;
  }
  if (state.selectedLessonUid && !schedule.lessons.some(l => l.lessonUid === state.selectedLessonUid)) {
    state.selectedLessonUid = null;
    if (state.subView === "lesson") state.subView = null;
  }
  if (state.guestMode) {
    state.workbenchData = schedule.workbench || null;
    state.analyticsData = normalizeAnalyticsDataset(schedule.analytics) || (state.analyticsData?.isDemo ? null : state.analyticsData);
  }
  dom.timelineKey = "";
  return true;
}

function importGuestSchedule(raw) {
  if (!state.guestMode || !raw) return;
  applyBridgeSchedule(raw, { force: true });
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

function renderUnlockScreen(initialError = "", mode = "teacher", retryClaim = null) {
  appRoot.innerHTML = "";
  let passwordVisible = false;
  const canPair = directShell && !directGateway.isActive();
  const retryButton = canPair && retryClaim ? htmlEl("button", {
    type: "button", class: "unlock-submit", "data-action": "retry-direct-claim",
    onClick: () => runDirectClaimFlow(retryClaim),
    text: "重试认领本机设备",
  }) : null;

  if (canPair && mode === "pair") {
    const input = htmlEl("input", {
      id: "pair-link", class: "unlock-input", type: "password", autocomplete: "off",
      autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "go",
      placeholder: "粘贴一次性认领链接", "aria-label": "一次性认领链接",
    });
    const error = htmlEl("p", { class: "unlock-error", role: "alert", text: initialError });
    const form = htmlEl("form", {
      class: "unlock-card", "data-login-mode": "pair", autocomplete: "off",
      onSubmit: (event) => {
        event.preventDefault();
        if (state.unlocking) return;
        const claim = parseClaimLink(input.value);
        input.value = "";
        if (claim.error) {
          error.textContent = claim.error;
          input.focus();
          return;
        }
        void runDirectClaimFlow(claim, true);
      },
    }, [
      htmlEl("div", { class: "unlock-brand" }, [
        htmlEl("h1", { class: "unlock-title", text: standalone ? "配对主屏应用" : "配对苏悦 12F" }),
        htmlEl("p", { class: "unlock-subtitle", text: standalone
          ? "主屏应用与 Safari 分开保存授权。配对一次，以后从图标打开即可。"
          : "配对一次，以后可在此浏览器直接打开。" }),
      ]),
      htmlEl("label", { class: "unlock-fields-stack" }, [
        htmlEl("span", { text: "从自己的 Mac 复制新认领链接，直接粘贴到这里，不要先打开链接。" }),
        input,
      ]),
      retryButton,
      htmlEl("button", { class: "unlock-submit", type: "submit", text: "配对并打开课表" }),
      error,
      htmlEl("button", {
        class: "unlock-alt-link", type: "button", text: "其他登录方式",
        onClick: () => { input.value = ""; renderUnlockScreen("", "teacher"); },
      }),
    ]);
    appRoot.appendChild(htmlEl("main", { class: "unlock-screen" }, [landscape(), form]));
    return;
  }

  if (mode === "owner") {
    const input = htmlEl("input", {
      id: "passphrase-input",
      class: "unlock-input",
      type: "password",
      placeholder: "输入主人离线口令",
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

    const submitBtn = bindPress(htmlEl("button", { type: "submit", class: "unlock-submit", text: "解锁离线快照" }));
    const errorEl = htmlEl("p", { class: "unlock-error", role: "alert", "aria-live": "assertive", text: initialError });

    const form = htmlEl(
      "form",
      {
        class: "unlock-card",
        "data-login-mode": "owner",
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
            if (!pagesGateway) await saveRememberedKey(envelope, aesKey);
            try { navigator.storage?.persist?.().catch(() => {}); } catch { /* ignore */ }
            if (gen !== state.unlockGeneration) return;
            applyUnlockedSchedule(schedule, envelope, aesKey, false);
          } finally {
            if (gen === state.unlockGeneration && !state.unlocked) {
              state.unlocking = false;
              submitBtn.disabled = false;
              submitBtn.textContent = "解锁离线快照";
            }
          }
        },
      },
      [
        htmlEl("div", { class: "unlock-brand" }, [
          htmlEl("h1", { class: "unlock-title", text: "苏悦 12F" }),
          htmlEl("p", { class: "unlock-subtitle", text: "主人离线加密快照解锁" }),
        ]),
        htmlEl("label", { class: "sr-only", for: "passphrase-input", text: "口令" }),
        htmlEl("div", { class: "unlock-field" }, [input, toggleBtn]),
        submitBtn,
        errorEl,
        htmlEl("div", { class: "unlock-alt-row" }, [
          htmlEl("button", {
            type: "button",
            class: "unlock-alt-link",
            onClick: () => renderUnlockScreen("", "teacher"),
            text: "← 返回教师工作台登录",
          }),
        ]),
      ]
    );

    if (workspace) form.querySelector(".unlock-subtitle").textContent=pagesGateway ? "个人加密快照 · 仅本页解锁" : "本地沙盒 · 样例快照";
    if (siteMode && !workspace) {
      form.querySelector(".unlock-alt-row")?.remove();
      form.querySelector(".unlock-subtitle").textContent=siteMode==="local"?"个人课表 · 本机只读":siteMode==="sample"?"样例 · 刷新重新打开":"个人课表";
    }
    appRoot.appendChild(htmlEl("main", { class: "unlock-screen" }, [landscape(),form]));
    input.focus();
    return;
  }

  // Default: Teacher Workbench Account + Password Login
  const userInput = htmlEl("input", {
    id: "teacher-username-input",
    class: "unlock-input",
    type: "text",
    placeholder: "教师工作台账号",
    autocomplete: "username",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    "aria-label": "教师工作台账号",
    required: true,
  });

  const pwdInput = htmlEl("input", {
    id: "teacher-password-input",
    class: "unlock-input",
    type: "password",
    placeholder: "密码",
    autocomplete: "current-password",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    "aria-label": "密码",
    required: true,
  });

  const toggleBtn = htmlEl(
    "button",
    {
      type: "button",
      class: "unlock-toggle",
      "aria-label": "显示密码",
      "aria-pressed": "false",
      onClick: () => {
        passwordVisible = !passwordVisible;
        pwdInput.type = passwordVisible ? "text" : "password";
        toggleBtn.setAttribute("aria-label", passwordVisible ? "隐藏密码" : "显示密码");
        toggleBtn.setAttribute("aria-pressed", String(passwordVisible));
        toggleBtn.replaceChildren(createIconSvg(passwordVisible ? "eye-off" : "eye"));
        pwdInput.focus();
      },
    },
    [createIconSvg("eye")]
  );

  const submitBtn = bindPress(htmlEl("button", {
    type: "submit",
    class: "unlock-submit",
    text: "登录并拉取我的课表与工作台",
  }));
  const errorEl = htmlEl("p", { class: "unlock-error", role: "alert", "aria-live": "assertive", text: initialError });

  const form = htmlEl(
    "form",
    {
      class: "unlock-card",
      "data-login-mode": "teacher",
      novalidate: true,
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (state.unlocking) return;
        const userName = userInput.value.trim();
        const password = pwdInput.value;
        if (!userName || !password) {
          errorEl.textContent = "请输入工作台账号和密码";
          (userName ? pwdInput : userInput).focus();
          return;
        }
        const gen = ++state.unlockGeneration;
        state.unlocking = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "正在登录并拉取课表…";
        errorEl.textContent = "";

        try {
          if (workspace) {
            const session=await runs.request("login",{userName,password});
            pwdInput.value="";
            if(gen===state.unlockGeneration) await loadTeacherWorkspace(session,{},false);
            return;
          }
          const proxyUrl = resolveProxyUrl(PROXY_URL_KEY);
          const { session, initialTimetable, win } = await loginWithTeacherAccount({
            userName,
            password,
            proxyUrl,
            storageKey: LIVE_SESSION_KEY,
          });
          pwdInput.value = "";
          if (gen !== state.unlockGeneration) return;
          submitBtn.textContent = "正在同步当周课表与教室…";
          await loadTeacherWorkspace(session, { proxyUrl, initialTimetable, win }, false);
        } catch (err) {
          if (gen !== state.unlockGeneration) return;
          errorEl.textContent = err?.message || "登录失败，请检查账号和密码";
          pwdInput.focus();
          pwdInput.select();
        } finally {
          if (gen === state.unlockGeneration && !state.unlocked) {
            state.unlocking = false;
            submitBtn.disabled = false;
            submitBtn.textContent = "登录并拉取我的课表与工作台";
          }
        }
      },
    },
    [
      htmlEl("div", { class: "unlock-brand" }, [
        htmlEl("h1", { class: "unlock-title", text: "苏悦 12F" }),
        htmlEl("p", { class: "unlock-subtitle", text: workspace && !pagesGateway ? (lite ? "青春版" : "正式版")+" · 本地沙盒，请勿输入真实账号" : "教师工作台课表、待办与教室导览" }),
      ]),
      htmlEl("div", { class: "unlock-fields-stack" }, [
        htmlEl("label", { class: "sr-only", for: "teacher-username-input", text: "教师工作台账号" }),
        userInput,
        htmlEl("label", { class: "sr-only", for: "teacher-password-input", text: "密码" }),
        htmlEl("div", { class: "unlock-field" }, [pwdInput, toggleBtn]),
      ]),
      submitBtn,
      errorEl,
      htmlEl("p", { class: "unlock-privacy-note", text: pagesGateway ? "使用教师身份登录，离开本页后需重新验证" : workspace ? "样例账号 teacher-a 或 teacher-b，样例密码 sample-only" : "支持一次认领链接免口令直连本机工作台；浏览器不保存明文密码" }),
      retryButton,
      canPair ? htmlEl("button", {
        type: "button", class: "unlock-alt-link", "data-action": "pair-direct",
        onClick: () => renderUnlockScreen("", "pair"),
        text: "粘贴一次性认领链接配对",
      }) : null,
      directGateway.isActive() ? htmlEl("button", {
        type: "button",
        class: "unlock-submit",
        "data-action": "resume-direct-gateway",
        onClick: async () => {
          if (state.unlocking) return;
          const generation = ++state.unlockGeneration;
          state.unlocking = true;
          try {
            const res = await directGateway.bootstrap({ allowOffline: !directLock() });
            if (generation !== state.unlockGeneration) return;
            directLock(false);
            applyUnlockedSchedule(res.schedule, null, null, false, { directGateway: true, offline: res.offline });
          } catch (err) {
            if (generation !== state.unlockGeneration) return;
            state.unlocking = false;
            errorEl.textContent = err?.message || "恢复连接失败，请重试";
          }
        },
        text: "恢复本机直连（免口令）",
      }) : null,
      htmlEl("div", { class: "unlock-alt-row" }, [
        htmlEl("button", {
          type: "button",
          class: "unlock-alt-link",
          "data-action": "switch-owner-passphrase",
          onClick: () => renderUnlockScreen("", "owner"),
          text: "主人离线口令",
        }),
        htmlEl("span", { class: "unlock-alt-dot", "aria-hidden": "true", text: "·" }),
        htmlEl("button", {
          type: "button",
          class: "unlock-alt-link",
          "data-action": "enter-guest-mode",
          onClick: () => enterGuestTeacherMode(),
          text: "本地导入 / 匿名样例",
        }),
      ]),
    ]
  );

  appRoot.appendChild(htmlEl("main", { class: "unlock-screen" }, [landscape(),form]));
  userInput.focus();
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
    { x: 864, y: 394, text: "办公区", zoomOnly: false },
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

function studioButtons(desktop) {
  return Object.fromEntries(Object.entries(studioStages).map(([id,title])=>[id,htmlEl("button",{
    type:"button",class:desktop?"rail-btn":"", "data-nav-id":id, "aria-label":title,
    "data-rail-id":desktop?id:null,onClick:()=>showStudio(id)
  },desktop?[wrapRailIcon(createIconSvg(id,19))]:[createIconSvg(id,18),title])]));
}
function showStudio(id) {
  stopSheetSpring();
  hideHoursPopover();
  closeEditorialReviewDrawer(appRoot);
  state.activeStage=id;
  state.timelineOpen=state.mobileMapOpen=state.mapOptionsOpen=state.monthOpen=false;
  state.subView=state.roomOpenedFrom=null;
  updateUI();
}
function crystalMark() {
  return htmlEl("span", { class: "crystal-mark-pair" }, [
    htmlEl("img", { class: "crystal-mark crystal-mark-dark", src: "./icons/crystal-mark-dark.png",
      alt: "", width: 36, height: 36, draggable: "false" }),
    htmlEl("img", { class: "crystal-mark crystal-mark-light", src: "./icons/crystal-mark-light.png",
      alt: "", width: 36, height: 36, draggable: "false" }),
  ]);
}

function createDesktopRail() {
  const scheduleBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "schedule",
    "data-nav-id": "schedule",
    "aria-label": "课表",
    title: "课表",
    onClick: () => showSchedule(),
  }, [wrapRailIcon(createIconSvg("schedule", 18))]);

  const timelineBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "timeline",
    "data-nav-id": "timeline",
    "aria-label": "时间轴",
    title: "时间轴（日/周/月）",
    onClick: showTimeline,
  }, [wrapRailIcon(createIconSvg("timeline", 18))]);

  const workbenchBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "workbench",
    "data-nav-id": "workbench",
    "aria-label": "工作台",
    title: "工作台",
    onClick: () => showWorkbench(),
  }, [wrapRailIcon(createIconSvg("workbench", 18))]);

  const analyticsBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "analytics",
    "data-nav-id": "analytics",
    "aria-label": "学情",
    title: "学情",
    onClick: () => showAnalytics(),
  }, [wrapRailIcon(createIconSvg("analytics", 18))]);

  const railRefreshBtn = bindPress(htmlEl("button", {
    type: "button",
    class: "sy-rail-mark rail-refresh-btn",
    "data-rail-id": "refresh",
    "data-refresh-state": state.refreshUiState || "idle",
    "data-tooltip": `点击刷新数据 · 上次同步 ${formatUpdatedClock()}`,
    title: "点击刷新数据",
    "aria-label": "刷新数据",
    onClick: () => manualRefresh(),
  }, [
    htmlEl("span", { class: "rail-mark-image", "aria-hidden": "true" }, [crystalMark()]),
    htmlEl("span", { class: "rail-mark-spin", "aria-hidden": "true" }, [createRefreshButtonInner(17)]),
  ]));

  const exportBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn",
    "data-rail-id": "export",
    "data-tooltip": "下载月课表 PDF",
    "aria-label": "下载本月课表 PDF",
    title: "下载本月课表 PDF",
    onClick: handleExportMonth,
  }, [createIconSvg("download", 17)]);

  const lockLabel = directGateway.isActive()
    ? "暂离锁屏（保留本机绑定）"
    : state.authMode === "teacher_live" ? "退出登录" : state.guestMode ? "退出教师模式" : "锁定";
  const lockBtn = htmlEl("button", {
    type: "button",
    class: "rail-btn is-lock",
    "data-rail-id": "lock",
    "data-tooltip": lockLabel,
    "aria-label": directGateway.isActive() ? "暂离锁屏（保留本机绑定）" : "锁定应用",
    title: lockLabel,
    onClick: () => lockApp(true),
  }, [createIconSvg("lock", 17)]);

  const navMap = {
    ...studioButtons(true),
    schedule: scheduleBtn,
    timeline: timelineBtn,
    workbench: workbenchBtn,
    analytics: analyticsBtn,
  };
  for (const [name, button] of Object.entries(navMap)) button.append(htmlEl("span",{class:"rail-caption",text:navTitles[name]}));
  const activePill = htmlEl("div", { class: "rail-active-pill", "aria-hidden": "true" });
  const orderedBtns = loadNavOrder(RAIL_ORDER_KEY, DEFAULT_RAIL_ORDER).map(id => navMap[id]).filter(Boolean);
  const navGroup = htmlEl("div", { class: "rail-group rail-nav-group" }, [activePill, ...orderedBtns]);

  bindNavLongPressReorder(navGroup, RAIL_ORDER_KEY, "y", (committed) => {
    syncRailActivePill();
    if (committed) showToast("已保存侧边栏顺序", false, 1600);
  });

  const rail = htmlEl("nav", { class: "app-rail", "aria-label": "主导航栏" }, [
    railRefreshBtn,
    htmlEl("div", { class: "rail-divider", "aria-hidden": "true" }),
    navGroup,
    htmlEl("div", { class: "rail-spacer", "aria-hidden": "true" }),
    htmlEl("div", { class: "rail-divider", "aria-hidden": "true" }),
    htmlEl("div", { class: "rail-group rail-util-group" }, [exportBtn, lockBtn]),
  ]);

  return {
    rail,
    navGroup,
    activePill,
    refreshBtn: railRefreshBtn,
    buttons: {
      ...navMap,
      schedule: scheduleBtn,
      timeline: timelineBtn,
      workbench: workbenchBtn,
      analytics: analyticsBtn,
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
  const step = (activeBtn.offsetHeight || 64) + 9;
  const offset = activeBtn.offsetTop > 0 ? activeBtn.offsetTop - 2 : Math.max(0, idx) * step;
  dom.railActivePill.style.setProperty("--pill-opacity", "1");
  dom.railActivePill.style.setProperty("--pill-y", `${offset}px`);
  if (activeBtn.offsetTop === 0 && idx > 0) {
    requestAnimationFrame(() => {
      if (activeBtn.isConnected && activeBtn.classList.contains("is-active") && activeBtn.offsetTop > 0) {
        dom.railActivePill.style.setProperty("--pill-y", `${activeBtn.offsetTop - 2}px`);
      }
    });
  }
}

function syncDesktopOnlyDom() {
  if (desktopLayout.matches && !dom.appRail) {
    const created = createDesktopRail();
    dom.appRail = created.rail;
    dom.railNavGroup = created.navGroup;
    dom.railActivePill = created.activePill;
    dom.railRefreshBtn = created.refreshBtn;
    dom.railButtons = created.buttons;
    dom.shellEl.insertBefore(dom.appRail, dom.sidePanel);
  } else if (!desktopLayout.matches && dom.appRail) {
    dom.appRail.remove();
    dom.appRail = null;
    dom.railNavGroup = null;
    dom.railActivePill = null;
    dom.railRefreshBtn = null;
    dom.railButtons = null;
  }
}

function updateNavigation() {

  const stage = state.activeStage;
  const timeline = !stage && state.timelineOpen;
  const showMap = !stage && !timeline && !desktopLayout.matches && state.mobileMapOpen;
  const workbenchActive = stage === "workbench";
  const analyticsActive = stage === "analytics";
  const scheduleActive = !stage && !timeline && !showMap;

  dom.shellEl.dataset.timeline = String(timeline);
  dom.shellEl.dataset.stage = stage || "";
  dom.timeline.hidden = !timeline;
  dom.workbenchStage.hidden = !workbenchActive;
  dom.analyticsStage.hidden = !analyticsActive;
  dom.libraryStage.hidden = stage !== "homework";
  dom.settingsStage.hidden = stage !== "settings";
  for (const name of Object.keys(studioStages)) {
    dom.mobileNav.querySelector('[data-nav-id="'+name+'"]').setAttribute("aria-pressed",String(stage===name));
  }
  if (!showMap) { sheetSpring.dragging = false; stopSheetSpring(); }
  if (!scheduleActive && state.moreMenuOpen) closeMoreMenu();
  dom.workspaceStage.inert = Boolean(stage) || timeline || (!desktopLayout.matches && !showMap);
  dom.sidePanel.inert = Boolean(stage) || timeline || showMap;
  if (dom.mapResetLabel) dom.mapResetLabel.textContent = desktopLayout.matches ? "复位" : "全图";

  dom.mobileMapBtn.setAttribute("aria-pressed", String(showMap));
  dom.mobileScheduleBtn.setAttribute("aria-pressed", String(scheduleActive || timeline));
  dom.mobileWorkbenchBtn.setAttribute("aria-pressed", String(workbenchActive || analyticsActive || stage === "homework"));

  syncRefreshButtons();

  if (!dom.railButtons) return;
  const activeStates = {
    schedule: scheduleActive,
    timeline,
    workbench: workbenchActive || stage === "homework",
    analytics: analyticsActive,
    settings: stage==="settings",
  };
  for (const [name, active] of Object.entries(activeStates)) {
    dom.railButtons[name].classList.toggle("is-active", active);
    dom.railButtons[name].setAttribute("aria-pressed", String(active));
  }
  syncRailActivePill();
}

function renderApp() {
  appRoot.innerHTML = "";

  // Date header and mobile actions
  const mobileRefreshBtn = bindPress(htmlEl("button", {
    type: "button",
    class: "mobile-refresh-btn",
    "data-refresh-state": state.refreshUiState || "idle",
    "aria-label": `点击刷新 · 上次同步 ${formatUpdatedClock()}`,
    onClick: () => manualRefresh(),
  }, [createRefreshButtonInner(17)]));

  const monthTitle = htmlEl("span");
  const monthLabel = htmlEl("span", { class: "sy-date" });
  const monthChevron = createIconSvg("chevron-down", 16);
  monthChevron.classList.add("month-chevron");
  const toggleMonth = () => {
    state.monthOpen = !state.monthOpen;
    if (state.monthOpen && state.selectedDate) state.calendarMonth = state.selectedDate.slice(0, 7);
    updateUI();
  };
  const monthTrigger = htmlEl("button", {
    type: "button", class: "month-trigger month-trigger-desktop",
    "aria-expanded": "false", "aria-controls": "schedule-months",
    "aria-label": "展开或收起月历", onClick: toggleMonth,
  }, [monthTitle, monthChevron]);
  const mobileMonthTrigger = htmlEl("button", {
    type: "button", class: "month-trigger month-trigger-mobile",
    "aria-expanded": "false", "aria-controls": "schedule-months",
    "aria-label": "选择月份", onClick: toggleMonth,
  }, [createIconSvg("chevron-down", 19)]);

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

  const dayHeading = htmlEl("span", {class:"sy-weekday"});
  const directFreshness = officialDirectStartup && state.authMode === "direct_gateway"
    ? htmlEl("span", { class: "sy-weekday", role: "status", hidden: true })
    : null;
  const topbar = htmlEl("header", { class: "sy-header" }, [
    htmlEl("div",{class:"sy-tools"}, [mobileRefreshBtn,monthTrigger,studentFilterSlot,moreBtn]),
    dayHeading,
    htmlEl("div",{class:"sy-caption"}, [monthLabel,todayPill,directFreshness,mobileMonthTrigger]),
  ]);

  // 2. Inline Collapsible Month Calendar Popover
  const monthPrevBtn = htmlEl("button", {
    type: "button",
    class: "month-step-btn",
    "aria-label": "上个月",
    title: "上个月",
    text: "‹",
    onClick: () => {
      state.calendarMonth = shiftMonthYm(state.calendarMonth, -1);
      renderCalendarChrome();
    },
  });
  const monthPopoverLabel = htmlEl("span", { class: "month-popover-label tabular" });
  const monthTodayBtn = htmlEl("button", {
    type: "button",
    class: "month-today-btn",
    "aria-label": "回到今天",
    title: "回到今天",
    text: "今",
    hidden: true,
    onClick: () => jumpToToday(),
  });
  const monthNextBtn = htmlEl("button", {
    type: "button",
    class: "month-step-btn",
    "aria-label": "下个月",
    title: "下个月",
    text: "›",
    onClick: () => {
      state.calendarMonth = shiftMonthYm(state.calendarMonth, 1);
      renderCalendarChrome();
    },
  });
  const monthGrid = htmlEl("div", { class: "month-grid" });
  const monthChoices = htmlEl("div", { class: "month-choices", role: "group", "aria-label": "可选月份", hidden: true });
  const monthPopover = htmlEl("div", { id: "schedule-months", class: "month-popover", hidden: true }, [
    htmlEl("div", { class: "month-popover-head" }, [
      monthPopoverLabel,
      htmlEl("div", { class: "month-popover-nav" }, [monthTodayBtn, monthPrevBtn, monthNextBtn]),
    ]),
    htmlEl("div", { class: "cal-weekdays", "aria-hidden": "true" },
      ["一", "二", "三", "四", "五", "六", "日"].map((d) => htmlEl("span", { class: "cal-weekday-label", text: d }))
    ),
    monthGrid,
  ]);
  let monthSwipeStart = null;
  monthPopover.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    monthSwipeStart = { x: ev.clientX, y: ev.clientY };
  });
  monthPopover.addEventListener("pointerup", (ev) => {
    if (!monthSwipeStart) return;
    const dx = ev.clientX - monthSwipeStart.x;
    const dy = ev.clientY - monthSwipeStart.y;
    monthSwipeStart = null;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      const dir = dx < 0 ? 1 : -1;
      const targetBtn = dir > 0 ? monthNextBtn : monthPrevBtn;
      if (!targetBtn.disabled) {
        state.calendarMonth = shiftMonthYm(state.calendarMonth, dir);
        renderCalendarChrome();
      }
    } else if (dy <= -44 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      state.monthOpen = false;
      updateUI();
    }
  });
  monthPopover.addEventListener("pointercancel", () => { monthSwipeStart = null; });

  // 3. Compact 7-Day Week Strip
  const weekStrip = htmlEl("div", { class: "week-strip", role: "group", "aria-label": "本周日期" });
  const weekStripWrap = htmlEl("div", { class: "week-strip-wrap" }, [weekStrip]);

  // 5. Toast / Active Student Filter Bar
  const panelToastWrap = htmlEl("div", { class: "panel-toast-wrap" });
  const routeAlertWrap = htmlEl("div", { class: "route-alert-wrap" });

  // 6. Scrollable Content Stage
  const panelStage = htmlEl("div", { class: "panel-stage" });
  const syncHeaderScroll = () => {
    const y = Math.max(panelStage.scrollTop || 0, sidePanel.scrollTop || 0);
    topbar.dataset.scrolled = String(y > 8);
  };
  panelStage.addEventListener("scroll", syncHeaderScroll, { passive: true });

  const sidePanel = htmlEl("aside", { class: "side-panel sy-schedule", "aria-label": "课表与教室导航" }, [
    landscape(), topbar,
    monthPopover,
    weekStripWrap,
    routeAlertWrap,
    panelToastWrap,
    panelStage,
  ]);
  sidePanel.addEventListener("scroll", syncHeaderScroll, { passive: true });

  const mobileScheduleBtn = htmlEl("button", {
    type: "button", "data-nav-id": "schedule", onClick: showSchedule,
  }, [createIconSvg("schedule", 17), "课表"]);

  const mobileMapBtn = htmlEl("button", {
    type: "button", "data-nav-id": "map", "aria-label": "打开 12F 平面图", onClick: openMobileMap,
  }, [createIconSvg("map", 17), "地图"]);
  const mobileWorkbenchBtn = htmlEl("button", {
    type: "button", "data-nav-id": "workbench", "aria-label": "工作台", onClick: () => showWorkbench(),
  }, [createIconSvg("workbench", 17), "工作台"]);
  const mobileBtnMap = {
    ...studioButtons(false),
    schedule: mobileScheduleBtn,

    map: mobileMapBtn,
    workbench: mobileWorkbenchBtn,
  };
  const orderedMobileBtns = loadNavOrder(MOBILE_ORDER_KEY, DEFAULT_MOBILE_ORDER).map(id => mobileBtnMap[id]).filter(Boolean);
  const mobileNav = htmlEl("nav", { class: "mobile-nav", "aria-label": "主导航栏" }, orderedMobileBtns);
  bindNavLongPressReorder(mobileNav, MOBILE_ORDER_KEY, "x", (committed) => {
    if (committed) showToast("已保存底部导航顺序", false, 1600);
  });

  // ===== Map Stage =====
  const deferMap = officialDirectStartup && state.authMode === "direct_gateway" && !desktopLayout.matches;
  const svg = deferMap ? null : createStaticFloorplanSvg();
  const mapTransform = htmlEl("div", { class: "map-transform" }, [svg]);
  const mapViewport = htmlEl("div", { class: "map-viewport" }, [mapTransform]);

  const mobileMapBack = htmlEl("button", {
    type: "button",
    class: "mobile-map-back",
    "aria-label": "返回课表",
    title: "返回课表",
    onClick: () => closeMobileMap(),
  }, [createIconSvg("chevron-left", 16), htmlEl("span", { text: "返回" })]);

  const mobileMapRefreshBtn = bindPress(htmlEl("button", {
    type: "button",
    class: "mobile-map-refresh-btn",
    "data-refresh-state": state.refreshUiState || "idle",
    "aria-label": `点击刷新 · 上次同步 ${formatUpdatedClock()}`,
    title: "刷新数据",
    onClick: () => manualRefresh(),
  }, [createRefreshButtonInner(16)]));

  const mobileMapDatePopover = htmlEl("div", { class: "mobile-map-date-popover", hidden: true });
  const mobileMapCapsule = htmlEl("button", {
    type: "button",
    class: "mobile-map-capsule tabular",
    "aria-label": "切换日期与动线",
    "aria-expanded": "false",
    "data-action": "mobile-map-date-toggle",
    onClick: (ev) => {
      ev.stopPropagation();
      const open = mobileMapDatePopover.hidden;
      mobileMapDatePopover.hidden = !open;
      mobileMapCapsule.setAttribute("aria-expanded", String(open));
      if (open) renderMobileMapDatePopover();
    },
  });
  const mobileMapTopbar = htmlEl("header", { class: "mobile-map-topbar", "aria-label": "地图顶栏" }, [
    htmlEl("div", { class: "mobile-map-topbar-left" }, [mobileMapBack, mobileMapRefreshBtn]),
    htmlEl("div", { class: "mobile-map-topbar-right" }, [mobileMapCapsule, mobileMapDatePopover]),
  ]);

  const routePill = htmlEl("div", { class: "route-pill", hidden: true, role: "status", "aria-live": "polite" });
  const onlineLeaderSvg = svgEl("svg", { class: "online-leader-svg", "aria-hidden": "true" });
  const onlineIsland = htmlEl("button", {
    type: "button",
    class: "online-island",
    hidden: true,
    onClick: () => openOnlineDetail(),
  });

  // Bottom-right lightweight map floating island: desktop text + mobile pure-icon micro controls
  const mapOptionsPopover = htmlEl("div", { class: "map-options-popover", hidden: true, "data-map-popover": "true" });
  const mapResetLabel = htmlEl("span", { class: "map-btn-lbl", text: "复位" });
  const mapResetBtn = htmlEl("button", {
    type: "button",
    class: "map-island-btn map-reset-btn",
    "aria-label": "全图复位",
    title: "全图复位",
    onClick: () => {
      if (desktopLayout.matches) setMapTransform(1, 0, 0, true);
      else {
        setMapTransform(1, 0, 0, true);
        updateSvgBaseScale();
      }
    },
  }, [createIconSvg("fit", 15), mapResetLabel]);
  const mapOptionsBtn = htmlEl("button", {
    type: "button",
    class: "map-island-btn map-options-btn",
    "aria-label": "图层与图例选项",
    title: "图层与图例选项",
    "aria-expanded": "false",
    "data-action": "map-options-toggle",
    onClick: (ev) => {
      ev.stopPropagation();
      state.mapOptionsOpen = !state.mapOptionsOpen;
      renderMapOptionsPopover();
    },
  }, [createIconSvg("eye", 15), htmlEl("span", { class: "map-btn-lbl", text: "显示" })]);
  const zoomButton = (label, text, factor) => htmlEl("button", {
    type: "button", class: "map-island-btn map-zoom-btn", "aria-label": label, title: label, text,
    onClick: () => { interruptMapMotion(); setMapTransform(state.scale * factor, state.tx, state.ty); },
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

  const mobileMapStatusStrip = htmlEl("button", {
    type: "button",
    class: "mobile-map-status-strip tabular",
    hidden: true,
    "aria-label": "当前课程状态",
  });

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
  const sheetMask = htmlEl("button", {type:"button",class:"sheet-mask","aria-label":"收起地图详情",
    onClick:()=>setMobileSheetState("peek")});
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
    routePill,
    onlineLeaderSvg,
    onlineIsland,
    mapIslandWrap,
    buildMapLegend(),
    sheetMask, mobileSheet,
  ]);

  const occupancy = lite || deferMap ? null : createOccupancyChart();
  const mapHeader = htmlEl("header", { class: "sy-map-header" }, [
    htmlEl("h2", {}, ["教室地图", htmlEl("small", {text:"12F"})]),
  ]);
  const workspaceStage = htmlEl("div", { class: "workspace-stage" }, [mobileMapTopbar, mapHeader, mapStage, occupancy?.card, mobileMapStatusStrip]);

  // Popover Menu (⋯)
  const moreMenu = htmlEl("div", { class: "more-menu", role: "menu", hidden: true });

  const timeline = htmlEl("main", { class: "timeline", hidden: true, "aria-label": "课表时间轴" });
  const workbenchStage = htmlEl("main", { class: "workbench-stage", hidden: true, "aria-label": "工作台任务" });
  const analyticsStage = htmlEl("main", { class: "analytics-stage", hidden: true, "aria-label": "学生学情统计" });
  const libraryStage = htmlEl("main",{class:"studio-stage",hidden:true,"aria-label":"作业"});
  const settingsStage = htmlEl("main",{class:"studio-stage",hidden:true,"aria-label":"设置"});
  const timelineToast = htmlEl("div", { class: "timeline-toast", role: "status" });
  const shellEl = htmlEl("div", {
    class: "app-shell",
    "data-mobile-map": String(state.mobileMapOpen),
  }, [sidePanel, mobileNav, workspaceStage, timeline, workbenchStage, analyticsStage, libraryStage, settingsStage, timelineToast, moreMenu]);


  appRoot.appendChild(shellEl);

  dom = {
    shellEl, mapHeader, directFreshness, topbar,
    appRail: null,
    railNavGroup: null,
    railActivePill: null,
    railRefreshBtn: null,
    railButtons: null,
    sidePanel,
    mobileRefreshBtn,
    mobileMapTopbar,
    mobileMapRefreshBtn,
    mobileMapCapsule,
    mobileMapDatePopover,
    mobileMapStatusStrip,
    monthTrigger, mobileMonthTrigger, monthChoices, monthTodayBtn,
    dayHeading,
    monthLabel, monthTitle,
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

    mobileWorkbenchBtn,
    timeline,
    workbenchStage,
    analyticsStage,
    libraryStage,settingsStage,
    timelineToast,
    mobileMapBtn,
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
    mapResetLabel,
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
  updateDirectFreshness();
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
  if (dom.mobileMapDatePopover && !dom.mobileMapDatePopover.hidden &&
      !dom.mobileMapDatePopover.contains(ev.target) &&
      !ev.target.closest?.('[data-action="mobile-map-date-toggle"]')) {
    dom.mobileMapDatePopover.hidden = true;
    dom.mobileMapCapsule?.setAttribute("aria-expanded", "false");
  }
  if (hoursPopoverEl && !hoursPopoverEl.hidden &&
      !hoursPopoverEl.contains(ev.target) &&
      !ev.target.closest?.(".hours-ring-trigger")) {
    hideHoursPopover();
  }
}

function popoverVisibility(node, open) {
  if (node.inert === !open && (node.hidden === !open || node.motion)) return;
  node.motion?.cancel();
  node.inert = !open;
  if (prefersReducedMotion() || (node.hidden && !open)) { node.hidden = !open; return; }
  node.hidden = false;
  const isMonth = node.classList.contains("month-popover");
  const frames = isMonth
    ? [{opacity:0, clipPath:"inset(0 0 100% 0 round 14px)"}, {opacity:1, clipPath:"inset(0 0 0% 0 round 14px)"}]
    : [{opacity:0, transform:"translateY(-4px)"}, {opacity:1, transform:"none"}];
  const motion = node.motion = node.animate(open ? frames : frames.reverse(),
    {duration:open ? (isMonth ? 220 : 180) : (isMonth ? 180 : 140), easing:"cubic-bezier(.23,1,.32,1)"});
  motion.onfinish = () => {
    if (node.motion !== motion) return;
    node.hidden = !open;
    node.motion = null;
  };
}

function closeMoreMenu() {
  state.moreMenuOpen = false;
  if (dom.moreMenu) popoverVisibility(dom.moreMenu, false);
  if (dom.moreBtn) dom.moreBtn.setAttribute("aria-expanded", "false");
}

function toggleMoreMenu(btn) {
  if (state.moreMenuOpen) {
    closeMoreMenu();
    return;
  }
  state.moreMenuOpen = true;
  renderMoreMenuItems();
  popoverVisibility(dom.moreMenu, true);
  const rect = btn.getBoundingClientRect();
  dom.moreMenu.style.top = `${rect.bottom + 6}px`;
  dom.moreMenu.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
  btn.setAttribute("aria-expanded", "true");
}

function renderMoreMenuItems() {
  if (!dom.moreMenu) return;

  const menuItems = [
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
      onClick: () => { closeMoreMenu(); handleExportMonth({currentTarget:dom.moreBtn}); },
    }, [createIconSvg("download", 16), htmlEl("span", { text: "下载课表 PDF" })]),
    directGateway.isActive() ? null : htmlEl("button", {
      type: "button",
      class: "more-menu-item",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); openSetupModal(); },
    }, [htmlEl("span", { text: "数据源" })]),
    htmlEl("div", { class: "more-menu-sep" }),
    htmlEl("button", {
      type: "button",
      class: "more-menu-item is-danger",
      role: "menuitem",
      onClick: () => { closeMoreMenu(); lockApp(true); },
    }, [htmlEl("span", { text: directGateway.isActive() ? "暂离锁屏" : state.authMode === "teacher_live" ? "退出登录" : state.guestMode ? "退出教师模式" : "锁定" })]),
  ];
  dom.moreMenu.replaceChildren(...menuItems.filter(Boolean));
}

// ===== Navigation & State Transitions =====

function showTimeline() {
  stopSheetSpring();
  closeEditorialReviewDrawer(appRoot);
  state.activeStage = null;
  state.timelineOpen = true;
  state.mobileMapOpen = state.mapOptionsOpen = state.monthOpen = false;
  state.subView = state.roomOpenedFrom = null;
  state.selectedLessonUid = state.previewRouteUid = state.selectedRoomId = null;
  updateUI();
}

function showWorkbench(focusStudent = null) {
  stopSheetSpring();
  hideHoursPopover();
  closeEditorialReviewDrawer(appRoot);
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
  hideHoursPopover();
  closeEditorialReviewDrawer(appRoot);
  state.timelineOpen = false;
  state.mobileMapOpen = state.mapOptionsOpen = state.monthOpen = false;
  state.subView = state.roomOpenedFrom = null;
  if (focusStudent) {
    state.analyticsUi.classFilter = "ALL";
    state.analyticsUi.searchText = "";
    state.analyticsUi.selectedStudent = focusStudent;
  }
  state.activeStage = "analytics";
  dom.analyticsKey = "";
  updateUI();
}

function currentScanIssue() {
  if (state.workbenchUi.refreshing) return "scanning";
  return state.workbenchUi.scanError || (state.directOffline ? "offline" : null) ||
    runs.issueAt(state.schedule?.generatedAt) || state.workbenchData?.scanError;
}

// Re-read a completed scan without starting a new one. A receipt alone
// cannot supply scores or update the student/paper index used by lectures.
async function readLatestSnapshot() {
  const gen = state.unlockGeneration, previous = state.schedule;
  const direct = directGateway.isActive();
  if (!direct && siteMode !== "private") return;
  try {
    const env = direct ? null : await fetchEnvelope();
    const data = direct ? await directGateway.request("snapshot") : null;
    if (data?.offline) return;
    const fresh = direct ? data.schedule : await decryptSchedule(env, state.aesKey);
    if (!state.unlocked || gen !== state.unlockGeneration || previous !== state.schedule ||
        Date.parse(fresh.generatedAt) < Date.parse(previous.generatedAt)) return;
    applyUnlockedSchedule(fresh, env, state.aesKey, true, { directGateway: direct });
  } catch {
    // Keep the previous snapshot and receipt when the Mac cannot be reached.
  }
}

async function failedRefresh(error, gen, reqSeq = null) {
  if (!state.unlocked || gen !== state.unlockGeneration) return false;
  if (reqSeq !== null && reqSeq !== latestLiveRefreshSeq) return false;
  if (["not_logged_in", "browser_unavailable", "browser_timeout", "incomplete_scan", "scan_failed"].includes(error?.code)) {
    await readLatestSnapshot();
  }
  if (state.unlocked && gen === state.unlockGeneration && (reqSeq === null || reqSeq === latestLiveRefreshSeq)) {
    state.workbenchUi.scanError = error?.code || "offline";
    if (state.activeStage === "workbench") updateUI();
  }
  return false;
}

let bridgeRequest;
let latestLiveRefreshSeq = 0;
function probeAndSyncLocalBridge(forceRefresh = false, precheckedHealth = null) {
  if (directGateway.isActive()) {
    if (!forceRefresh) return Promise.resolve(false);
    const gen = state.unlockGeneration;
    const reqSeq = ++latestLiveRefreshSeq;
    if (!navigator.onLine) return failedRefresh(null, gen, reqSeq);
    return directGateway.request("refresh").then((fresh) => {
      if (!state.unlocked || gen !== state.unlockGeneration || reqSeq !== latestLiveRefreshSeq || !fresh?.schedule) return false;
      if (fresh.schedule?.workbench?.scanError) {
        return failedRefresh({ code: fresh.schedule.workbench.scanError }, gen, reqSeq);
      }
      const applied = applyUnlockedSchedule(fresh.schedule, null, null, true, { directGateway: true, offline: false });
      return applied !== false;
    }).catch(error => failedRefresh(error, gen, reqSeq));
  }
  if (workspace && state.liveSession) return forceRefresh ? refreshLiveTeacherSession({silentToast:true}) : Promise.resolve(false);
  if (siteMode && !state.guestMode) {
    if(!forceRefresh) return Promise.resolve(false);
    const gen=state.unlockGeneration;
    const reqSeq = ++latestLiveRefreshSeq;
    return runs.request("refresh").then(async fresh=>{
      if(!state.unlocked || gen!==state.unlockGeneration || reqSeq !== latestLiveRefreshSeq) return false;
      const env = fresh?.envelope || (pagesGateway ? null : await fetchEnvelope());
      if (!env) return false;
      const data=await decryptSchedule(env,state.aesKey);
      if(!state.unlocked || gen!==state.unlockGeneration || reqSeq !== latestLiveRefreshSeq) return false;
      if (data?.workbench?.scanError) {
        return failedRefresh({ code: data.workbench.scanError }, gen, reqSeq);
      }
      const applied = applyUnlockedSchedule(data,env,state.aesKey,true);
      return applied !== false;
    }).catch(error => failedRefresh(error, gen, reqSeq));
  }
  const cfg = state.bridgeConfig;
  if (bridgeRequest?.cfg === cfg && (!forceRefresh || bridgeRequest.forceRefresh)) return bridgeRequest.promise;
  const request = { cfg, forceRefresh, precheckedHealth };
  bridgeRequest = request;
  request.promise = readBridge(request).finally(() => {
    if (bridgeRequest === request) bridgeRequest = null;
  });
  return request.promise;
}

async function readBridge(request) {
  const { forceRefresh, precheckedHealth } = request;
  const cfg = state.bridgeConfig || defaultBridgeConfig();
  if (!state.unlocked || !cfg.token || !Number.isInteger(cfg.port) || cfg.port < 1024 || cfg.port > 65535) return false;
  if (!forceRefresh && !precheckedHealth && Date.now() < state.bridgeCooldownUntil) return false;
  const current = () => state.unlocked && state.bridgeConfig === cfg && bridgeRequest === request;
  const health = precheckedHealth || await probeLocalBridge(cfg.port, cfg.token);
  if (!current()) return false;
  if (!health.reachable) {
    state.bridgeCooldownUntil = Date.now() + BRIDGE_COOLDOWN_MS;
    state.bridgeInfo = { reachable: false, authenticated: false, botName: cfg.botName, orcaAgents: [] };
    if (state.activeStage) updateUI();
    return false;
  }
  state.bridgeCooldownUntil = 0;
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
  try {
    if (resp.schedule) {
      applyBridgeSchedule(resp.schedule, { force: Boolean(forceRefresh || state.guestMode) });
    }
  } catch {
    return false;
  }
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

async function refreshMobileWorkbench() {
  try {
    return await handleRefreshBridge();
  } finally {
    if (state.unlocked) void runs.query();
  }
}

async function handleRefreshBridge({ silentToast = false } = {}) {
  const ui = state.workbenchUi;
  if (ui.refreshing) return false;
  state.workbenchUi.refreshing = true;
  dom.workbenchKey = "";
  if (state.activeStage === "workbench") updateUI();
  let ok;
  try {
    ok = await probeAndSyncLocalBridge(true);
  } finally {
    if (ui === state.workbenchUi) {
      ui.refreshing = false;
      dom.workbenchKey = "";
      if (state.unlocked && dom.shellEl) updateUI();
    }
  }
  if (ui !== state.workbenchUi) return false;
  if (!silentToast) {
    if (ok) showToast(workspace ? "已更新当前教师的工作台与学情" : "已同步本机工作台与学情状态", false, 2200);
    else showToast(scanProblem(currentScanIssue()) + "，已保留上次数据", true, 3800);
  }
  return ok;
}

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { return false; }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function handleRunOrca({ preset, teacherNote, copyOnly, submitNote = false }) {
  if (submitNote && (!teacherNote?.trim() || !state.unlocked || state.guestMode)) return;
  const nowYmd = getBjtParts().ymd;
  const wb = getEffectiveWorkbench(nowYmd);
  const prompt = buildOrcaRunPrompt({
    preset,
    wb,
    selectedKeys: state.workbenchUi.selectedKeys,
    teacherNote,
    nowYmd,
  });

  if (!prompt) {
    showToast("请先勾选仍待处理的任务", true);
    return { ok: false, mode: "empty" };
  }
  if (!copyOnly && state.workbenchUi.running) {
    return { ok: false, mode: "running" };
  }
  if (copyOnly) {
    const copied = await copyTextSafe(prompt);
    if (!copied) showToast("浏览器未授权剪贴板写入，可手动复制", true, 1100);
    return { ok: copied, mode: copied ? "copied" : "copy_failed" };
  }

  if ((directGateway.isActive() || (siteMode && !state.guestMode)) && !wb?.isDemo) {
    if (!navigator.onLine) {
      showToast("当前离线，恢复连网后可直接在原网址执行 Run", true, 3200);
      return { ok: false, mode: "offline" };
    }
    await runs.run(preset,teacherNote || "",[...state.workbenchUi.selectedKeys], submitNote);
    return {mode:"receipt"}; // Success comes only from the verified receipt.
  }
  if (submitNote) return;
  if (!state.guestMode && !wb?.isDemo) {
    showToast("请使用个人版 Mac 私网入口", true);
    return {ok:false,mode:"unavailable"};
  }
  const copied = await copyTextSafe(prompt);
  if (!copied) showToast("浏览器未授权剪贴板写入", true, 2400);
  return { ok: copied, mode: copied ? "copied" : "copy_failed" };
}

function getEffectiveAnalytics(nowYmd) {
  if (state.analyticsData) return state.analyticsData;
  if (state.authMode === "owner_offline" && state.schedule?.students?.length) {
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

function openSetupModal(localFiles=false) {
  if (directGateway.isActive()) { showStudio("settings"); return; }
  if (siteMode==="private" || (workspace && !state.guestMode && localFiles!==true)) {runs.pair();return;}
  const nowYmd = getBjtParts().ymd;
  const generation = state.unlockGeneration;
  state.bridgeCooldownUntil = 0;
  openTeacherSetupDialog({
    appRoot,
    localOnly: Boolean(siteMode),
    siteMode,
    isMobile: !workspace && !desktopLayout.matches,
    privateSiteUrl: getPrivateSiteUrl(),
    onSavePrivateUrl: savePrivateSiteUrl,
    onOpenPrivateSite: () => openPrivateSite("#homework"),
    el: htmlEl,
    icon: createIconSvg,
    bridgeConfig: state.bridgeConfig || defaultBridgeConfig(),
    bridgeInfo: state.bridgeInfo,
    localFolderScan: state.localFolderScan,
    guestMode: state.guestMode || state.authMode === "teacher_live",
    nowYmd,
    onConnectBridge: async (nextCfg) => {
      if (!state.unlocked || state.unlockGeneration !== generation) return;
      state.bridgeCooldownUntil = 0;
      if (siteMode) return false;
      if (state.authMode === "owner_offline" && state.schedule.localBridge) {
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

function workbenchTabs() {
  if (desktopLayout.matches && state.activeStage === "analytics") return null;
  const tabs = desktopLayout.matches
    ? [
        ["tasks", "待办", "workbench", () => showWorkbench()],
        ["homework", "作业", "homework", () => showStudio("homework")],
      ]
    : [
        ["tasks", "待办", "workbench", () => showWorkbench()],
        ["homework", "作业", "homework", () => showStudio("homework")],
        ["analytics", "学情", "analytics", () => showAnalytics()],
      ];
  const activeIdx = Math.max(0, tabs.findIndex(tab => tab[2] === state.activeStage));
  return htmlEl("div", {class:"wb-mobile-top"}, [
    htmlEl("div", {
      class: desktopLayout.matches ? "wb-mobile-seg is-two-tab" : "wb-mobile-seg",
      role:"tablist",
      "aria-label":"工作台",
      style:`--index:${activeIdx};--seg-count:${tabs.length}`,
    }, [
      htmlEl("i",{class:"segment-indicator","aria-hidden":"true"}), ...tabs.map(([id,text,stage,open]) => {
      const active = state.activeStage === stage;
      return htmlEl("button", {
        type:"button", role:"tab", text, "data-mobile-wb-tab":id, "aria-selected":String(active),
        class:"wb-mobile-seg-btn" + (active ? " is-active" : ""),
        onClick: event => {
          if (active) return;
          const bar = event.currentTarget.parentElement;
          const old = bar.querySelector(".segment-indicator");
          const x = old.getBoundingClientRect().left - bar.getBoundingClientRect().left;
          open();
          const button = dom.shellEl.querySelector('main:not([hidden]) .wb-mobile-seg .is-active');
          if (!button) return;
          if (!event.detail) button.focus({preventScroll:true});
          const indicator = button.parentElement.querySelector(".segment-indicator");
          indicator.getAnimations().forEach(animation => animation.cancel());
          const delta = x - (indicator.getBoundingClientRect().left - button.parentElement.getBoundingClientRect().left);
          if (!prefersReducedMotion()) indicator.animate(
            [
              { translate: delta + "px" },
              { translate: "0px" },
            ],
            { duration: 160, easing: "cubic-bezier(.23,1,.32,1)" });
        }
      });
    })])
  ]);
}

async function loadDetailViaActiveChannel(kind, params) {
  const isDemo = Boolean(state.workbenchData?.isDemo || state.analyticsData?.isDemo);
  if (isDemo || String(params.feedbackId || params.homeworkUid || params.mockExamUid || params.uid || "").startsWith("demo-")) {
    return getDemoWorkbenchDetail(kind, params.feedbackId || params.homeworkUid || params.mockExamUid || params.uid);
  }
  if (siteMode || directGateway.isActive()) {
    return runs.request("detail",{kind:({homework:"homeworkQP",mock:"mockQP"})[kind]||kind,params});
  }
  if (Object.values(params).some(v=>String(v).startsWith("offline_"))) {
    if (!state.bridgeConfig?.token || !state.bridgeInfo?.authenticated) throw new Error("私课资料仅限本机");
    return fetchBridgeDetail({port:state.bridgeConfig.port,token:state.bridgeConfig.token,
      path:kind==="report"?"/api/workbench/mock-report-detail":"/api/workbench/mock-vol-detail",body:params});
  }
  const session = state.liveSession || loadProxySession(LIVE_SESSION_KEY);
  const proxyUrl = resolveProxyUrl(PROXY_URL_KEY);
  if (session) {
    if (kind === "feedback") return await fetchFeedbackDetail(session, { feedbackId: params.feedbackId }, { proxyUrl });
    if (kind === "homework") return await fetchHomeworkQuizAnswers(session, { homeworkUid: params.homeworkUid }, { proxyUrl });
    if (kind === "mock") return await fetchMockVolDetail(session, { mockExamUid: params.mockExamUid }, { proxyUrl });
    if (kind === "report") return await fetchMockReportDetail(session, { uid: params.uid, studentUid: params.studentUid, mockUid: params.mockUid }, { proxyUrl });
  }
  if (state.bridgeConfig?.token && state.bridgeInfo?.authenticated) {
    const map = {
      feedback: ["/api/workbench/feedback-detail", { feedbackId: params.feedbackId }],
      homework: ["/api/workbench/homework-quiz-answers", { homeworkUid: params.homeworkUid }],
      mock: ["/api/workbench/mock-vol-detail", { mockExamUid: params.mockExamUid }],
      report: ["/api/workbench/mock-report-detail", { uid: params.uid, studentUid: params.studentUid, mockUid: params.mockUid }],
    };
    const [path, body] = map[kind];
    return await fetchBridgeDetail({ port: state.bridgeConfig.port, token: state.bridgeConfig.token, path, body });
  }
  throw new Error("请先使用教师账号登录或连接本机桥接以查看完整详情");
}

function handleViewFeedback(item, siblings = []) {
  if (!item?.feedbackId) return;
  openEditorialReviewDrawer({
    appRoot,
    el: htmlEl,
    icon: createIconSvg,
    kind: "feedback",
    meta: item,
    siblings: (siblings || []).filter(x => x?.feedbackId),
    onSelectSibling: (next) => handleViewFeedback(next, siblings),
    loadDetail: () => loadDetailViaActiveChannel("feedback", { feedbackId: item.feedbackId }),
  });
}

function handleViewMockReport(item, siblings = []) {
  const uid = item?.reportUid || item?.uid;
  const studentUid = item?.studentUid;
  const mockUid = item?.mockUid;
  if (!uid || !studentUid || !mockUid) return;
  openEditorialReviewDrawer({
    appRoot,
    el: htmlEl,
    icon: createIconSvg,
    kind: "report",
    meta: item,
    siblings: (siblings || []).filter(x => (x?.reportUid || x?.uid) && x?.studentUid && x?.mockUid),
    onSelectSibling: (next) => handleViewMockReport(next, siblings),
    loadDetail: () => loadDetailViaActiveChannel("report", { uid, studentUid, mockUid }),
  });
}

async function handleDownloadPaper({ source, kind, item }) {
  if (!item) return { ok: false, message: "缺少试卷信息" };
  if (item.isOfflinePrivate || [item.studentUid, item.mockUid, item.homeworkUid].some(v=>String(v).startsWith("offline_"))) {
    return {ok:false, message:"私课资料保留在本机"};
  }
  const bizType = Number(item.bizType || 1);
  const title = item.volName || item.name || (source === "mock" ? "阶段模考" : "课后作业");
  const ownerLabel = item.student || item.className || "";
  const date = item.date || "";
  const totalScore = item.totalScore ?? item.total ?? null;
  const examHour = item.examHour ?? null;

  if (bizType === 3 && (item.examPaperFile || item.examPaperFileList?.length || item.fileDTOS?.length)) {
    const res = await downloadPaperPdf({ kind, bizType: 3, fileMeta: item, title, ownerLabel, date, totalScore, examHour });
    if (!res.ok && res.message) showToast(res.message, false, 2400);
    return res;
  }

  let quizList = null;
  let fileMeta = item;
  if (source === "mock") {
    const detail = await loadDetailViaActiveChannel("mock", { mockExamUid: item.mockUid });
    quizList = detail?.quizs || detail?.homeworkQuizList || [];
    if (Number(detail?.bizType) === 3 || detail?.examPaperFile) fileMeta = { ...item, ...detail };
  } else {
    const detail = await loadDetailViaActiveChannel("homework", { homeworkUid: item.homeworkUid });
    quizList = detail?.homeworkQuizList || detail?.quizs || [];
  }

  const res = await downloadPaperPdf({
    kind,
    bizType: fileMeta?.bizType ?? bizType,
    quizList,
    fileMeta,
    title,
    ownerLabel,
    date,
    totalScore,
    examHour,
  });
  if (!res.ok && res.message) showToast(res.message, false, 2400);
  return res;
}

function renderAnalyticsRowActions(type, row, siblings = []) {
  if (!row) return [];
  if (type === "feedback") {
    if (!row.feedbackId || row.status !== "已提交") return [];
    const sibs = (siblings || []).filter(x => x?.feedbackId && x.status === "已提交");
    return [createPureActionButton(htmlEl, { kind: "feedback", onTrigger: () => handleViewFeedback(row, sibs) })];
  }
  if (type === "homework") {
    if (!row.homeworkUid) return [];
    return [
      createPureActionButton(htmlEl, { kind: "qp", onTrigger: () => handleDownloadPaper({ source: "homework", kind: "qp", item: row }) }),
      createPureActionButton(htmlEl, { kind: "ms", onTrigger: () => handleDownloadPaper({ source: "homework", kind: "ms", item: row }) }),
    ];
  }
  if (type === "mock") {
    const btns = [];
    if (row.mockUid) {
      btns.push(
        createPureActionButton(htmlEl, { kind: "qp", onTrigger: () => handleDownloadPaper({ source: "mock", kind: "qp", item: row }) }),
        createPureActionButton(htmlEl, { kind: "ms", onTrigger: () => handleDownloadPaper({ source: "mock", kind: "ms", item: row }) }),
      );
    }
    const done = String(row.reportStatus || "").includes("已提交") || String(row.reportStatus || "").includes("正常");
    if (done && row.reportUid && row.studentUid && row.mockUid) {
      const sibs = (siblings || []).filter(x => x?.reportUid && x?.studentUid && x?.mockUid);
      btns.push(createPureActionButton(htmlEl, { kind: "report", onTrigger: () => handleViewMockReport(row, sibs) }));
    }
    return btns;
  }
  return [];
}

function displayWorkbench(now) {
  const input = document.activeElement;
  const restore = input?.matches(".wb-note-input,.wb-command") && dom.workbenchStage.contains(input);
  const topSlot = workbenchTabs();
  const top = dom.workbenchStage.querySelector(".wb-scroll")?.scrollTop || 0;
  const wb = getEffectiveWorkbench(now.ymd);
  renderWorkbenchView(dom.workbenchStage, {
    el: htmlEl,
    icon: createIconSvg,
    wb,
    bridgeInfo: state.bridgeInfo,
    viewState: state.workbenchUi,
    nowYmd: now.ymd,
    topSlot,
    onUpdateState: (patch) => {
      Object.assign(state.workbenchUi, patch);
      updateUI();
    },
    onRunOrca: handleRunOrca,
    onNoteInput: runs.syncNote,
    onRefreshBridge: handleRefreshBridge,
    mobileRefresh: desktopLayout.matches ? null : refreshMobileWorkbench,
    onOpenSetup: openSetupModal,
    onLoadDemo: loadDemoDatasets,
    onOpenStudentAnalytics: (studentName) => showAnalytics(studentName),
    onViewFeedback: handleViewFeedback,
    onDownloadPaper: handleDownloadPaper,
    onViewMockReport: handleViewMockReport,
    onReview: row => studio.review(row),
    homeworkResults: state.analyticsData?.homeworks || [],
    scanIssue: currentScanIssue(),
    snapshotAt: state.schedule?.generatedAt,
  });
  if (restore) {
    const next = dom.workbenchStage.querySelector(input.matches(".wb-command") ? ".wb-command" : ".wb-note-input");
    next.focus({preventScroll:true});
    next.setSelectionRange(input.selectionStart,input.selectionEnd);
  }
  if (!siteMode && !directGateway.isActive() && !state.guestMode && !wb?.isDemo) {
    const run = dom.workbenchStage.querySelector(".wb-run-btn");
    if (run) {
      run.disabled = true;
      run.classList.remove("is-live");
      run.title = run.ariaLabel = "离线只读。配对设备后可运行。";
      const labelEl = run.querySelector(".wb-run-text");
      if (labelEl) labelEl.textContent = "需认领设备";
    }
    const scrollBox = dom.workbenchStage.querySelector(".wb-scroll");
    if (scrollBox && !scrollBox.querySelector(".receipt-unclaimed")) {
      scrollBox.prepend(
        htmlEl("section", { class: "receipt receipt-unclaimed", role: "status", "aria-label": "设备未认领提示" }, [
          htmlEl("div", { class: "receipt-title" }, [
            htmlEl("b", { text: "设备未配对" }),
          ]),
          htmlEl("p", {
            text: "在 Mac 生成认领链接，打开链接配对。",
          }),
        ]),
      );
    }
  } else if (!wb?.isDemo) runs.mount(dom.workbenchStage);
  const scrollEl = dom.workbenchStage.querySelector(".wb-scroll");
  if (scrollEl) scrollEl.scrollTop = top;
}

function displayAnalytics(now) {
  const dataset = getEffectiveAnalytics(now.ymd);
  const top = dom.analyticsStage.querySelector(".wb-scroll")?.scrollTop || 0;
  renderAnalyticsView(dom.analyticsStage, {
    el: htmlEl,
    icon: createIconSvg,
    dataset,
    viewState: state.analyticsUi,
    topSlot: workbenchTabs(),
    embedded: !desktopLayout.matches,
    renderRowActions: renderAnalyticsRowActions,
    onReview: studio.review,
    onUpdateState: (patch) => {
      Object.assign(state.analyticsUi, patch);
      updateUI();
    },
    onOpenSetup: openSetupModal,
    onLoadDemo: loadDemoDatasets,
    onJumpWorkbench: (student) => showWorkbench(student),
    onImportAnalyticsFile: (parsed, fileName) => {
      state.analyticsData = parsed;
      dom.analyticsKey = "";
      dom.workbenchKey = "";
      showToast(`已导入学情 ${fileName}`, false, 2400);
      updateUI();
    },
  });
  const scrollEl = dom.analyticsStage.querySelector(".wb-scroll");
  if (scrollEl) scrollEl.scrollTop = top;
}

function pickDefaultDayLesson(dateYmd, dayLessons, nowMs) {
  if (!dayLessons || !dayLessons.length) return null;
  if (state.dayFocusLessonUid) {
    const existing = dayLessons.find(l => l.lessonUid === state.dayFocusLessonUid);
    if (existing) return existing;
  }
  const todayYmd = getBjtParts(nowMs).ymd;
  if (dateYmd === todayYmd) {
    const current = dayLessons.find(l => l.startMs <= nowMs && nowMs < l.endMs);
    if (current) return current;
    const upcoming = dayLessons.find(l => l.startMs > nowMs);
    if (upcoming) return upcoming;
    return dayLessons.at(-1);
  }
  return dayLessons[0];
}

function buildDayStudentInspector(container, lesson, { isMobileDrawer = false, onClose = null } = {}) {
  container.replaceChildren();
  if (!lesson) {
    container.append(htmlEl("div", { class: "day-insp-empty" }, [
      htmlEl("span", { class: "day-insp-empty-title", text: "当日无排课" }),
    ]));
    return;
  }

  const studentIds = lesson.studentIds || [];
  let activeSid = state.dayFocusStudentId;
  if (!studentIds.includes(activeSid)) {
    activeSid = (state.filterStudentId && studentIds.includes(state.filterStudentId))
      ? state.filterStudentId
      : studentIds[0] || null;
  }
  state.dayFocusStudentId = activeSid;

  const student = activeSid ? state.studentsById.get(activeSid) : null;
  const studentName = student?.name || lessonPrimaryName(lesson);
  const vMode = displayModeClass(lesson.mode);

  // Member switcher for group classes
  if (studentIds.length > 1) {
    container.append(htmlEl("div", { class: "day-insp-members", role: "tablist", "aria-label": "班课成员" },
      studentIds.map((sid) => {
        const st = state.studentsById.get(sid);
        if (!st) return null;
        const active = sid === activeSid;
        return htmlEl("button", {
          type: "button",
          role: "tab",
          class: "day-insp-member-pill" + (active ? " is-active" : ""),
          "aria-selected": String(active),
          onClick: () => {
            state.dayFocusStudentId = sid;
            buildDayStudentInspector(container, lesson, { isMobileDrawer, onClose });
          },
          text: st.name,
        });
      })
    ));
  }

  // Real hours info for the focused student (prefer per-lesson data; never let stale future warning override)
  let ringInfo = null;
  const lessonAlert = (lesson.studentAlerts || []).find(a => a.studentId === activeSid);
  if (lessonAlert && student) {
    ringInfo = getStudentHoursRingInfo({
      ...student,
      hoursRemaining: Number.isFinite(lessonAlert.hoursRemaining) ? lessonAlert.hoursRemaining : student.hoursRemaining,
      isFinalWarning: Boolean(lessonAlert.isFinalLesson),
    });
  } else if (!lesson.isGroup) {
    ringInfo = getLessonHoursRingInfo(lesson) || (student ? getStudentHoursRingInfo(student) : null);
  } else {
    ringInfo = student ? getStudentHoursRingInfo(student) : getLessonHoursRingInfo(lesson);
  }

  // 1. Top Summary Block
  const hoursBlock = ringInfo
    ? htmlEl("div", { class: `day-insp-hours is-${ringInfo.tone}` }, [
        createHoursRingSvg(ringInfo, 48, 4.2),
        htmlEl("div", { class: "day-insp-hours-copy tabular" }, [
          htmlEl("strong", {
            text: ringInfo.isFinal && (ringInfo.rem === null || ringInfo.rem <= 0)
              ? "末次课"
              : ringInfo.isPiecewiseDone
                ? "待续排"
                : `剩 ${formatHoursNum(ringInfo.rem)}h`,
          }),
          htmlEl("span", {
            text: ringInfo.tot
              ? `已排共 ${formatHoursNum(ringInfo.tot)}h${ringInfo.isFinal && ringInfo.rem > 0 ? " · 末次" : ""}`
              : (ringInfo.isFinal ? "课时将清零" : "真实课时"),
          }),
        ]),
      ])
    : htmlEl("div", { class: "day-insp-hours is-muted" }, [
        htmlEl("span", { class: "day-insp-hours-none", text: "暂无课时" }),
      ]);

  const headBlock = htmlEl("section", { class: "day-insp-head" }, [
    htmlEl("div", { class: "day-insp-identity" }, [
      htmlEl("h2", { class: "day-insp-name", text: studentName }),
      htmlEl("div", { class: "day-insp-tags" }, [
        htmlEl("span", { class: "day-insp-course", text: lesson.courseShort }),
        htmlEl("span", { class: "day-insp-type", text: lesson.isGroup ? `班课(${studentIds.length}人)` : "1v1" }),
        htmlEl("span", { class: `te-place is-${vMode}` }, [
          htmlEl("span", { text: lesson.roomId || "线上" }),
        ]),
      ]),
    ]),
    hoursBlock,
  ]);
  container.append(headBlock);

  // 2. Middle Block: Focused Student Lesson Progress Timeline (prev 1 -> current -> next 2-3)
  const series = (state.schedule?.lessons || [])
    .filter(l => activeSid ? l.studentIds.includes(activeSid) : l.lessonUid === lesson.lessonUid)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const curIdx = series.findIndex(l => l.lessonUid === lesson.lessonUid);
  const focusNodes = [];
  if (curIdx > 0) focusNodes.push({ kind: "prev", tag: "上一节", lesson: series[curIdx - 1] });
  if (curIdx >= 0) focusNodes.push({ kind: "current", tag: "本节", lesson: series[curIdx] });
  else focusNodes.push({ kind: "current", tag: "本节", lesson });
  if (curIdx >= 0) {
    const upcoming = series.slice(curIdx + 1, curIdx + 4);
    upcoming.forEach((l, i) => focusNodes.push({ kind: "next", tag: i === 0 ? "下节" : `+${i + 1}`, lesson: l }));
  }
  const moreAfter = curIdx >= 0 ? Math.max(0, series.length - (curIdx + 1) - 3) : 0;

  const progressList = htmlEl("ol", { class: "day-prog-list" }, focusNodes.map(({ kind, tag, lesson: l }) => {
    const lm = displayModeClass(l.mode);
    const isCur = kind === "current";
    return htmlEl("li", { class: `day-prog-item is-${kind}` }, [
      htmlEl("span", { class: "day-prog-rail", "aria-hidden": "true" }, [
        htmlEl("span", { class: "day-prog-dot" }),
      ]),
      htmlEl("button", {
        type: "button",
        class: "day-prog-btn",
        disabled: isCur,
        onClick: () => {
          if (isCur) return;
          state.dayFocusLessonUid = l.lessonUid;
          onClose?.();
          selectDate(l.date);
        },
      }, [
        htmlEl("div", { class: "day-prog-top" }, [
          htmlEl("span", { class: `day-prog-tag is-${kind}`, text: tag }),
          htmlEl("span", { class: "day-prog-date tabular", text: formatDateShort(l.date) }),
          htmlEl("span", { class: "day-prog-time tabular", text: `${l.startTime}–${l.endTime}` }),
        ]),
        htmlEl("div", { class: "day-prog-sub" }, [
          htmlEl("span", { class: `te-place is-${lm}` }, [
            htmlEl("span", { text: l.roomId || "线上" }),
          ]),
          htmlEl("span", { class: "day-prog-course", text: l.courseShort }),
        ]),
      ]),
    ]);
  }));

  container.append(htmlEl("section", { class: "day-insp-sec" }, [
    htmlEl("div", { class: "day-insp-sec-head" }, [
      htmlEl("h3", { text: "课时进度" }),
      htmlEl("span", {
        class: "day-insp-sec-meta tabular",
        text: curIdx >= 0
          ? `窗口内第 ${curIdx + 1}/${series.length} 节${moreAfter ? ` · 后续+${moreAfter}` : ""}`
          : `${series.length} 节`,
      }),
    ]),
    progressList,
  ]));

  // 3. Bottom Block: Recent Learning Analytics (作业 / 模考 / 反馈)
  const dataset = getEffectiveAnalytics(getBjtParts().ymd);
  const rosterEntry = dataset?.roster?.find(r => r.name === studentName) || null;
  const recentHw = (dataset?.homeworks || []).filter(h => h.student === studentName && h.formal).slice(0, 2);
  const recentMock = (dataset?.mocks || []).filter(m => m.student === studentName).slice(0, 1);
  const recentFb = (dataset?.feedbacks || []).filter(f => f.student === studentName && f.status !== "未核实").slice(0, 1);

  const recItems = [];
  for (const h of recentHw) {
    const scoreStr = h.acc !== null && h.acc !== undefined
      ? `${h.acc}%`
      : h.submitted ? (h.graded ? "已批" : "待批") : "未交";
    const tone = h.acc !== null && h.acc !== undefined
      ? (h.acc >= 80 ? "is-good" : h.acc >= 60 ? "is-mid" : "is-warn")
      : h.submitted ? "is-mid" : "is-warn";
    recItems.push(htmlEl("button", { type:"button", class: "day-rec-row",onClick:()=>studio.review(h) }, [
      htmlEl("div", { class: "day-rec-main" }, [
        htmlEl("span", { class: "day-rec-kind", text: "作业" }),
        htmlEl("strong", { text: h.name || "课后作业" }),
        htmlEl("span", { class: "day-rec-date tabular", text: h.date?.slice(5) || "" }),
      ]),
      htmlEl("span", { class: `ana-badge ${tone} tabular`, text: scoreStr }),
    ]));
  }
  for (const m of recentMock) {
    const scoreStr = m.acc !== null && m.acc !== undefined ? `${m.acc}%` : (m.reportStatus || "已记录");
    const tone = m.acc !== null && m.acc !== undefined
      ? (m.acc >= 80 ? "is-good" : m.acc >= 60 ? "is-mid" : "is-warn")
      : "is-mid";
    recItems.push(htmlEl("button", { type:"button", class: "day-rec-row",onClick:()=>studio.review(m) }, [
      htmlEl("div", { class: "day-rec-main" }, [
        htmlEl("span", { class: "day-rec-kind is-mock", text: "模考" }),
        htmlEl("strong", { text: m.name || "阶段模考" }),
        htmlEl("span", { class: "day-rec-date tabular", text: m.date?.slice(5) || "" }),
      ]),
      htmlEl("span", { class: `ana-badge ${tone} tabular`, text: scoreStr }),
    ]));
  }
  for (const f of recentFb) {
    recItems.push(htmlEl("div", { class: "day-rec-row" }, [
      htmlEl("div", { class: "day-rec-main" }, [
        htmlEl("span", { class: "day-rec-kind is-fb", text: "反馈" }),
        htmlEl("strong", { text: f.course || "课堂反馈" }),
        htmlEl("span", { class: "day-rec-date tabular", text: f.date?.slice(5) || "" }),
      ]),
      htmlEl("span", { class: `ana-badge ${f.status === "已提交" ? "is-good" : "is-warn"}`, text: f.status }),
    ]));
  }

  const statChips = [];
  if (rosterEntry?.subRate !== null && rosterEntry?.subRate !== undefined) {
    statChips.push(htmlEl("span", { class: "day-stat-chip tabular", text: `提交 ${rosterEntry.subRate}%` }));
  }
  if (rosterEntry?.avgAcc !== null && rosterEntry?.avgAcc !== undefined) {
    statChips.push(htmlEl("span", { class: "day-stat-chip tabular", text: `均分 ${rosterEntry.avgAcc}%` }));
  }

  container.append(htmlEl("section", { class: "day-insp-sec" }, [
    htmlEl("div", { class: "day-insp-sec-head" }, [
      htmlEl("h3", { text: "近期记录" }),
      statChips.length ? htmlEl("div", { class: "day-stat-chips" }, statChips) : null,
    ]),
    recItems.length
      ? htmlEl("div", { class: "day-rec-list" }, recItems)
      : htmlEl("p", { class: "day-rec-empty", text: "暂无近期记录" }),
  ]));

  // Footer CTA: locate room only (学情 entry removed per spec)
  const inspectorRoom = getEffectivePhysicalRoomForLesson(lesson.lessonUid, lesson.date);
  if (inspectorRoom) {
    container.append(htmlEl("div", { class: "day-insp-foot" }, [
      htmlEl("button", {
        type: "button",
        class: "day-insp-sub-btn",
        onClick: () => {
          onClose?.();
          state.timelineOpen = false;
          selectDate(lesson.date);
          openLessonDetail(lesson.lessonUid, { openMapOnMobile: !desktopLayout.matches });
        },
        text: `定位 ${inspectorRoom}`,
      }),
    ]));
  }
}

function displayTimeline(now) {
  const selected = state.selectedDate;
  const mode = state.timelineMode;
  const zoom = state.timelineZoom;
  const isDesktop = desktopLayout.matches;
  const key = [selected, mode, zoom, isDesktop, state.filterStudentId, now.ymd, state.schedule.generatedAt].join("|");
  if (dom.timelineKey === key) {
    updateTimelineClock(dom.timeline, now);
    return;
  }
  dom.timelineKey = key;
  const ym = selected.slice(0, 7);
  const days = mode === "month" ? getMonthGridDates(ym) : mode === "week" ? getWeekDates(selected) : [selected];
  const first = state.schedule.windowDays[0].date;
  const last = state.schedule.windowDays.at(-1).date;

  if (mode === "day") {
    const dayLessons = getDayLessons(selected, true);
    const chosen = pickDefaultDayLesson(selected, dayLessons, Date.now());
    state.dayFocusLessonUid = chosen?.lessonUid || null;
  }

  renderTimeline(dom.timeline, {
    el: htmlEl, icon: createIconSvg, selected, mode, zoom, now, first, last, days,
    isDesktop,
    dayFocusLessonUid: state.dayFocusLessonUid,
    onBack: showSchedule,
    onSelectDayLesson(lesson) {
      state.dayFocusLessonUid = lesson.lessonUid;
      if (!lesson.studentIds.includes(state.dayFocusStudentId)) {
        state.dayFocusStudentId = lesson.studentIds[0] || null;
      }
    },
    renderDayInspector: buildDayStudentInspector,
    setZoom(nextZoom) {
      state.timelineZoom = clampTimelineZoom(nextZoom);
      saveTimelineZoom(state.timelineZoom);
      dom.timelineKey = "";
      updateUI();
    },
    lessonsFor: date => getDayLessons(date, true),
    namesFor: lessonStudentNames,
    hoursRingFor: (lesson, opts) => createHoursRingElement(getLessonHoursRingInfo(lesson), opts),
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
  hideHoursPopover();
  closeEditorialReviewDrawer(appRoot);
  state.activeStage = null;
  state.timelineOpen = false;
  state.mobileMapOpen = false;
  state.mapOptionsOpen = false;
  stopSheetSpring();
  state.monthOpen = false;
  state.subView = null;
  closeSubView();
}

function toggleFavorite(id) {
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  if (state.authMode === "teacher_live" && state.liveSession) {
    try { localStorage.setItem(teacherStarsKey(state.liveSession.teacherUid), JSON.stringify([...favorites])); } catch { /* ignore */ }
  } else if (state.guestMode) {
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
      lite ? null : htmlEl("span", { class: `directory-status is-${av.status}`, text: status }),
    ]),
    favoriteButton(room),
  ]);
}

function selectDate(ymd, { userSelected = true, closeMonth = true } = {}) {
  if (state.selectedDate !== ymd) {
    clearStaySelection();
    state.stayNotice = null;
    state.stayExpanded = false;
    state.dayFocusLessonUid = null;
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
  const effRoom = getEffectivePhysicalRoomForLesson(lessonUid, lesson.date);
  state.subView = "lesson";
  state.selectedLessonUid = lessonUid;
  state.previewRouteUid = lessonUid;
  state.selectedRoomId = effRoom || null;
  state.expandedSignals = new Set();

  const dayLessons = getDayLessons(state.selectedDate, true);
  const stayData = getStayPlans();
  const effMap = getEffectiveRoomsMap(stayData, getSelectedStayPlan(stayData));
  state.detailGroupUids = effRoom
    ? dayLessons.filter((l) => {
      const r = effMap.get(l.lessonUid)?.effectiveRoomId || l.roomId;
      return r === effRoom;
    }).map((l) => l.lessonUid)
    : dayLessons.filter((l) => {
      const r = effMap.get(l.lessonUid)?.effectiveRoomId || l.roomId;
      return l.mode === "online" && (!r || r === DESK_ROOM_ID);
    }).map((l) => l.lessonUid);

  if (openMapOnMobile && !desktopLayout.matches) {
    state.mobileMapOpen = true;
    state.mobileSheetState = "peek";
  }

  updateUI();
  if (effRoom) focusRoomGentlyOnMap(effRoom);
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
    state.roomOpenedFrom = null;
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
  if (!studentId) {
    updateUI();
    return;
  }
  const todayYmd = getBjtParts().ymd;
  const currentMatches = getDayLessons(state.selectedDate, true);
  if (state.selectedDate >= todayYmd && currentMatches.length > 0) {
    updateUI();
    return;
  }
  // Prefer today if this student has a lesson today; otherwise jump to earliest lesson on/after today
  if (getDayLessons(todayYmd, true).length > 0) {
    selectDate(todayYmd);
    return;
  }
  const nextFutureLesson = (state.schedule?.lessons || [])
    .filter((l) => l.date >= todayYmd && l.studentIds.includes(studentId))
    .sort((a, b) => a.startMs - b.startMs)[0];
  if (nextFutureLesson) {
    selectDate(nextFutureLesson.date);
    return;
  }
  updateUI();
}

// ===== Master UI Render =====

function decorateStage(root,title) {
  if(root.querySelector(":scope > .landscape")) return;
  if(title) root.prepend(htmlEl("div",{class:"stage-title",text:title}));
  root.prepend(landscape("alt"));
}
function updateUI() {
  if (!state.unlocked || !state.schedule || !dom.shellEl) return;
  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;
  const fullDayLessons = getDayLessons(state.selectedDate, false);
  const visibleDayLessons = getDayLessons(state.selectedDate, true);
  const focusInfo = getFocusLessonInfo(state.selectedDate, visibleDayLessons, nowMs);

  lastClockBoundaryKey = `${todayYmd}|${state.selectedDate}|${focusInfo.kind}|${focusInfo.lesson?.lessonUid || ""}|${focusInfo.nextLesson?.lessonUid || ""}`;

  const priorityUid = state.selectedLessonUid || focusInfo.lesson?.lessonUid || null;
  const stayData = getStayPlans();
  const selectedPlan = getSelectedStayPlan(stayData);
  const effectiveRooms = getEffectiveRoomsMap(stayData, selectedPlan);
  const fullItinerary = buildDayItinerary(fullDayLessons, priorityUid, effectiveRooms);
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
  syncUrlHashState();
  if (state.activeStage === "homework") {
    const dataset=getEffectiveAnalytics(todayYmd);
    if(dom.libraryData!==dataset || dom.libraryDay!==todayYmd || dom.libraryDesktop!==desktopLayout.matches || !dom.libraryStage.childElementCount) {
      studio.library(dom.libraryStage,dataset,state.schedule,todayYmd,workbenchTabs());
      dom.libraryData=dataset;dom.libraryDay=todayYmd;dom.libraryDesktop=desktopLayout.matches;
    }
    return;
  }
  if (state.activeStage === "settings") {
    studio.settings(dom.settingsStage);
    return;
  }
  if (state.activeStage === "workbench") {
    displayWorkbench(getBjtParts(nowMs));
    decorateStage(dom.workbenchStage, "");
    renderToastBar();
    return;
  }
  if (state.activeStage === "analytics") {
    displayAnalytics(getBjtParts(nowMs));
    decorateStage(dom.analyticsStage, "");
    renderToastBar();
    return;
  }
  if (state.timelineOpen) {
    displayTimeline(getBjtParts(nowMs));
    decorateStage(dom.timeline, "");
    renderToastBar();
    return;
  }
  renderCalendarChrome(nowMs);
  renderTopbarStudentSlot();
  renderToastBar();
  renderStayAlert();
  renderPanelStage(fullItinerary, visibleDayLessons, focusInfo, nowMs);
  if (!dom.svg && (desktopLayout.matches || state.mobileMapOpen)) {
    dom.svg = createStaticFloorplanSvg();
    dom.mapTransform.append(dom.svg);
    applyMapOrientation();
    if (!lite) {
      dom.occupancy = createOccupancyChart();
      dom.workspaceStage.append(dom.occupancy.card);
    }
  }
  if (!dom.svg) return;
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

  const [, month, day] = state.selectedDate.split("-").map(Number);
  const weekday = formatDateShort(state.selectedDate).split(" ")[1].slice(1);
  dom.monthTitle.textContent = formatMonthTitle(state.selectedDate.slice(0, 7));
  dom.monthLabel.replaceChildren(
    ...[
      Number.isFinite(month) ? String(month) : "",
      htmlEl("small", { text: "月" }),
      Number.isFinite(day) ? String(day) : "",
      htmlEl("small", { text: "日" }),
      !desktopLayout.matches && weekday ? htmlEl("span", { class: "sy-wd-inline", text: "周" + weekday }) : null,
    ].filter(Boolean),
  );
  dom.dayHeading.textContent = "星期" + weekday;
  if (state.selectedDate === todayYmd) {
    dom.monthLabel.append(htmlEl("b", { class: "sy-today-tag", text: desktopLayout.matches ? "今天" : "今" }));
  }
  dom.monthTrigger.setAttribute("aria-expanded", String(state.monthOpen));
  dom.mobileMonthTrigger.setAttribute("aria-expanded", String(state.monthOpen));
  dom.todayPill.hidden = state.selectedDate === todayYmd;
  if (dom.monthTodayBtn) {
    dom.monthTodayBtn.hidden = state.selectedDate === todayYmd && activeMonth === todayYmd.slice(0, 7);
  }

  popoverVisibility(dom.monthPopover, state.monthOpen);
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
    const isPastDay = dateYmd < todayYmd;
    const [, mm, dd] = dateYmd.split("-").map(Number);
    const wdIdx = new Date(`${dateYmd}T00:00:00Z`).getUTCDay();

    const loadDots = [];
    const totalCount = counts.offline + counts.online;
    const overflow = totalCount > 4;
    const visibleCount = overflow ? 3 : Math.min(4, totalCount);
    let remOffline = counts.offline;
    for (let i = 0; i < visibleCount; i++) {
      const isOff = remOffline > 0;
      if (isOff) remOffline -= 1;
      const dotCls = ["day-load-dot"];
      if (!isOff) dotCls.push("is-online");
      if (isPastDay) dotCls.push("is-past");
      loadDots.push(htmlEl("span", { class: dotCls.join(" ") }));
    }
    if (overflow) {
      loadDots.push(htmlEl("span", { class: isPastDay ? "day-load-dot is-overflow is-past" : "day-load-dot is-overflow" }));
    }

    const btn = bindPress(htmlEl("button", {
      type: "button",
      class: showWeekday ? "day-cell sy-day" : "day-cell",
      "data-date": dateYmd,
      disabled: unavailable,
      "data-today": String(isToday),
      "data-past": String(isPastDay),
      "data-empty": String(counts.total === 0),
      "data-outside-month": String(isOutside),
      "aria-pressed": String(isSelected),
      "aria-current": isToday ? "date" : null,
      "aria-label": unavailable ? `${mm}月${dd}日，未同步` : `${mm}月${dd}日 周${wdNames[wdIdx]}，${counts.total}节课${isToday ? "，今天" : ""}`,
      onClick: event => {
        const keyboard = !event.detail;
        selectDate(dateYmd);
        const selected = dom.weekStrip.querySelector('[aria-pressed="true"]');
        if (keyboard) selected?.focus({preventScroll:true});
      },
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
    const isMobile = !desktopLayout.matches;
    const btn = htmlEl("button", {
      type: "button",
      class: (state.subView === "students" ? "topbar-student-btn is-open" : "topbar-student-btn") + (isMobile ? " is-icon-only" : ""),
      "aria-label": "按学生筛选",
      title: "按学生筛选",
      "aria-pressed": String(state.subView === "students"),
      onClick: () => {
        state.subView = state.subView === "students" ? null : "students";
        updateUI();
      },
    }, isMobile ? [createIconSvg("user", 16)] : [
      createIconSvg("user", 13),
      htmlEl("span", { text: "学生" }),
    ]);
    dom.studentFilterSlot.replaceChildren(btn);
  }
  if (!desktopLayout.matches) {
    dom.studentFilterSlot.prepend(htmlEl("button", {
      type: "button",
      class: "topbar-student-btn is-icon-only",
      "data-nav-id": "timeline",
      "aria-label": "时间轴",
      title: "时间轴",
      onClick: showTimeline,
    }, [createIconSvg("timeline", 16)]));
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
  const wrap = htmlEl("div", { class: "stage-view day-stream" });

  wrap.appendChild(buildScheduleHeroCard(itinerary, focusInfo, nowMs));

  // 2. Day route and classroom alternatives
  const routeChainCard = buildRouteChainCard(itinerary, visibleDayLessons, focusInfo);
  if (routeChainCard) wrap.appendChild(routeChainCard);

  const isMobile = !desktopLayout.matches;
  const isToday = state.selectedDate === getBjtParts(nowMs).ymd;
  const heading = isMobile
    ? htmlEl("div", {
        class: "sy-section is-mobile-section tabular",
        text: `${isToday ? "今日" : "当日"} · ${visibleDayLessons.length}`,
      })
    : htmlEl("div", { class: "sy-section" }, [
        isToday ? "今日课程" : "当日课程",
        htmlEl("small", { class: "tabular", text: visibleDayLessons.length + " 节" }),
      ]);
  if (visibleDayLessons.length > 0) {
    wrap.appendChild(htmlEl("div", { class: isMobile ? "lesson-card-group is-frameless" : "lesson-card-group" }, [
      heading, buildLessonList(itinerary, visibleDayLessons, focusInfo),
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
  const effRoomId = item?.effectivePhysicalRoomId || lesson.roomId || null;
  const progress = getLessonProgressRatio(focusInfo, nowMs);
  const room = getRoomById(effRoomId);
  const online = lesson.mode === "online";
  const place = online ? [effRoomId || "工位", "线上"].join(" · ") : effRoomId || "待定";
  const statusText = isLive ? "进行中" : focusInfo.kind === "upcoming" ? "下一节" : "首节课";
  const name = lessonPrimaryName(lesson);
  const members = lesson.isGroup ? lessonStudentNames(lesson) : "";
  const course = name.includes(lesson.courseShort) ? "" : lesson.courseShort;
  const nextRoom = itinerary.byUid.get(nextLesson?.lessonUid)?.effectivePhysicalRoomId;
  const gapMinutes = nextLesson ? Math.round((nextLesson.startMs - lesson.endMs) / 60000) : null;
  const transfer = isLive
    ? (nextRoom && effRoomId && nextRoom !== effRoomId && gapMinutes <= 20
      ? { fromRoomId: effRoomId, toRoomId: nextRoom, gapMinutes } : null)
    : item?.tightTransferFrom;
  const openFocus = () => openLessonDetail(lesson.lessonUid, { openMapOnMobile: !desktopLayout.matches });
  const locateFocus = (ev) => {
    ev.stopPropagation();
    state.selectedLessonUid = lesson.lessonUid;
    state.previewRouteUid = lesson.lessonUid;
    const roomId = getEffectivePhysicalRoomForLesson(lesson.lessonUid);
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

  return bindPress(htmlEl("div", {
    class: "sy-focus", role:"button", tabIndex:0,
    "data-mode": online ? "online" : "offline",
    "aria-label": [statusText, lesson.startTime, lesson.endTime, name, course, place].filter(Boolean).join("，"),
    "data-long": lesson.isGroup || name.length + course.length > 9,
    onClick: openFocus,
    onKeydown: ev => {
      if (ev.target === ev.currentTarget && ["Enter"," "].includes(ev.key)) {
        ev.preventDefault();
        openFocus();
      }
    },
  }, [
    htmlEl("div", {class:"sy-focus-body"}, [
      htmlEl("div", {class:"sy-focus-note"}, [
        desktopLayout.matches
          ? htmlEl("span", {class:"sy-focus-key", text:lesson.mode === "omo" ? statusText + " · " + displayModeLabel(lesson.mode) : statusText})
          : htmlEl("span", {class: online ? "sy-focus-dot is-online" : "sy-focus-dot", "aria-hidden": "true"}),
        htmlEl("span", {class:"sy-focus-time tabular", text:lesson.startTime + "–" + lesson.endTime}),
      ]),
      htmlEl("div", {class:"sy-name"}, [htmlEl("strong",{text:name}), course ? " · " + course : ""]),
      members && !name.includes(members) ? htmlEl("small",{text:members}) : null,
      htmlEl(effRoomId ? "button" : "span", {
        class:"sy-location", onClick:effRoomId ? locateFocus : null,
        "aria-label":effRoomId ? "定位 " + place + " 到平面图" : null,
      }, [createIconSvg(online ? "video" : "pin",15), htmlEl("b",{text:place}), room?.name || "", effRoomId ? "↗" : ""]),
      transfer ? htmlEl("small", {class:"sy-transfer", text:`紧转场 ${transfer.fromRoomId} → ${transfer.toRoomId}（${transfer.gapMinutes}分）`}) : null,
    ]),
    createDial(focusInfo.kind,progress),
    htmlEl("i", {class:"hero-strip","aria-hidden":"true"}),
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
  const summaryClass = "route-chain-badge";

  const hasOnlineOnlyOptions = stayPlan.status === "online_only" && stayPlan.plans.length > 0;
  const hasOnlineConflicts = Boolean(stayPlan.onlineConflicts?.length);
  const options = (stayPlan.baseline?.switches > 0 || hasOnlineConflicts || hasOnlineOnlyOptions)
    ? stayPlan.plans.filter((plan) => plan.seq.join("|") !== stayPlan.baseline.seq.join("|")).slice(0, 3)
    : [];
  if (selected && !options.includes(selected)) options.push(selected);
  const canSwitch = !state.filterStudentId && (
    stayPlan.baseline?.switches > 0 ||
    hasOnlineConflicts ||
    hasOnlineOnlyOptions ||
    selected ||
    state.stayExpanded
  );

  const isMobile = !desktopLayout.matches;
  if (isMobile) {
    if (!switches && !hasOnlineConflicts && !selected) return null;
    const stripNodes = [];
    items.forEach((it, idx) => {
      if (idx > 0) {
        stripNodes.push(htmlEl("span", {
          class: "sy-link" + (it.lesson.mode === "online" ? " is-online" : it.effectivePhysicalRoomId !== items[idx - 1].effectivePhysicalRoomId ? " is-change" : ""),
          "aria-hidden": "true",
        }));
      }
      const isLive = focusInfo.lesson?.lessonUid === it.lesson.lessonUid && ["current", "upcoming"].includes(focusInfo.kind);
      const isOnline = it.lesson.mode === "online";
      const effRoom = it.effectivePhysicalRoomId;
      const cls = ["route-chain-pill", "tabular"];
      if (isLive) cls.push("is-live", "sy-route-current");
      else if (it.lesson.endMs <= Date.now()) cls.push("sy-past");
      else if (isOnline) cls.push("is-online");
      stripNodes.push(htmlEl("span", { class: cls.join(" ") }, [
        htmlEl("span", { class: "sy-route-label" }, [effRoom || (isOnline ? "工位" : "待定")]),
      ]));
    });
    return bindPress(htmlEl("button", {
      type: "button",
      class: "route-chain-card is-mobile-strip",
      "aria-label": `当日换房 ${switches} 次，打开 12F 平面图`,
      onClick: openMobileMap,
    }, [
      htmlEl("div", { class: "route-chain-row" }, stripNodes),
      htmlEl("span", { class: "route-strip-meta tabular", text: `${switches}次 ↗` }),
    ]));
  }

  const headRight = [];
  if (!desktopLayout.matches) {
    headRight.push(htmlEl("button", {
      type: "button", class: "route-action-chip", text: "全图", onClick: openMobileMap,
    }));
  }
  if (!canSwitch) headRight.push(htmlEl("span", { class: summaryClass, text: summaryText }));

  if (canSwitch) {
    headRight.push(htmlEl("button", {
      type: "button",
      class: state.stayExpanded || selected ? "route-action-chip is-active" : "route-action-chip",
      "aria-expanded": String(state.stayExpanded),
      "data-action": "stay-compare-toggle", "aria-label": "比较", title: summaryText + "，比较方案",
      onClick: () => {
        state.stayExpanded = !state.stayExpanded;
        updateUI();
        if (state.stayExpanded) void checkStayRoute();
      },
    }, [summaryText, " ›"]));
  }

  const nodes = [];
  items.forEach((it, idx) => {
    if (idx > 0) {
      nodes.push(htmlEl("span", { class: "sy-link" + (it.lesson.mode === "online" ? " is-online" : it.effectivePhysicalRoomId !== items[idx-1].effectivePhysicalRoomId ? " is-change" : ""), "aria-hidden": "true",
        "data-stay": it.lesson.mode === "online" && it.effectivePhysicalRoomId === items[idx-1].effectivePhysicalRoomId,
        "data-past": it.lesson.startMs <= Date.now() }));
    }
    const isLive = focusInfo.lesson?.lessonUid === it.lesson.lessonUid && ["current", "upcoming"].includes(focusInfo.kind);
    const isSelected = state.selectedLessonUid === it.lesson.lessonUid;
    const isTight = Boolean(it.tightTransferFrom);
    const isOnline = it.lesson.mode === "online";
    const effRoom = it.effectivePhysicalRoomId;
    const hasConflictMove = Boolean(isOnline && it.effectiveRoomConflictFrom && !selected);
    const cls = ["route-chain-pill", "tabular"];
    if (isLive) cls.push("is-live", "sy-route-current");
    else if (it.lesson.endMs <= Date.now()) cls.push("sy-past");
    else if (isTight || hasConflictMove) cls.push("is-tight");
    else if (isOnline) cls.push("is-online");
    if (isSelected) cls.push("is-selected");
    const label = isOnline
      ? (effRoom ? `${effRoom} · 线上` : "工位 · 线上")
      : (effRoom || "待定");

    nodes.push(bindPress(htmlEl("button", {
      type: "button",
      class: cls.join(" "),
      "aria-label": `第 ${it.seq} 节 ${it.lesson.startTime} ${label}${hasConflictMove ? `（原 ${it.effectiveRoomConflictFrom} 被占）` : ""}`,
      "aria-pressed": String(isSelected),
      onClick: () => {
        if (desktopLayout.matches && state.selectedLessonUid === it.lesson.lessonUid) {
          openLessonDetail(it.lesson.lessonUid);
          return;
        }
        state.selectedLessonUid = it.lesson.lessonUid;
        state.previewRouteUid = it.lesson.lessonUid;
        state.selectedRoomId = effRoom || null;
        if (!desktopLayout.matches) {
          state.mobileMapOpen = true;
          state.mobileSheetState = "peek";
        }
        updateUI();
        if (effRoom) focusRoomGentlyOnMap(effRoom);
        if (!desktopLayout.matches) {
          requestAnimationFrame(() => {
            updateSvgBaseScale();
            syncMobileSheetPosition(false);
          });
        }
      },
    }, [htmlEl("span",{class:"sy-route-label"}, [effRoom || (isOnline ? "工位" : label), isOnline ? createIconSvg("video",14) : null])])));
  });

  const cardChildren = [
    htmlEl("div", { class: "route-chain-head" }, [
      htmlEl("span", { class: "route-chain-title" }, [createIconSvg("route",15), "当日动线"]),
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
  for (const lesson of visibleDayLessons) {
    const item = itinerary.byUid.get(lesson.lessonUid);
    if (!item) continue;
    const effRoomId = item.effectivePhysicalRoomId;
    const room = getRoomById(effRoomId || lesson.roomId);
    const isOnline = displayModeClass(lesson.mode) === "online";
    const modeClass = isOnline ? "online" : "offline";
    const placeCode = isOnline ? "线上" : (room?.id || "待定");
    const onlineRoomChipText = isOnline ? (effRoomId || "工位") : null;
    const names = lessonStudentNames(lesson);
    const primaryName = lessonPrimaryName(lesson);
    const isCurrent = focusInfo.kind === "current" && focusInfo.lesson?.lessonUid === lesson.lessonUid;
    const isSelected = state.selectedLessonUid === lesson.lessonUid;
    const ringEl = createHoursRingElement(getLessonHoursRingInfo(lesson), { size: 28 });

    const prevVisible = item.chainedWithPrev &&
      itinerary.lessons[item.seq - 2] &&
      visibleUidSet.has(itinerary.lessons[item.seq - 2].lesson.lessonUid);

    const placeBadge = htmlEl("span", { class: `te-place is-${modeClass}` }, [
      createIconSvg(isOnline ? "video" : "pin",14), htmlEl("span", { text: placeCode }),
    ]);

    const isPast = Boolean(lesson.endMs && lesson.endMs <= Date.now());
    const row = htmlEl("button", {
      type: "button",
      class: `lesson-row is-${modeClass}${isPast ? " is-past" : ""}`,
      "data-lesson-uid": lesson.lessonUid,
      "aria-current": isCurrent ? "true" : null,
      "aria-selected": isSelected ? "true" : null,
      onClick: () => openLessonDetail(lesson.lessonUid, { openMapOnMobile: !desktopLayout.matches }),
    }, [
      htmlEl("div", { class: "lesson-times tabular" }, [
        htmlEl("span", { class: "lesson-start", text: lesson.startTime }),
        htmlEl("span", { class: "lesson-end", text: lesson.endTime }),
      ]),
      htmlEl("span", { class:"sy-node", "aria-hidden":"true" }, [htmlEl("i",{class:"sy-course-node","data-online":isOnline})]),
      htmlEl("div", { class: "lesson-main" }, [
        htmlEl("div", { class: "lesson-top-line" }, [
          htmlEl("span", { class: "lesson-title", text: primaryName }),
          htmlEl("span", { class: "lesson-course-pill", text: lesson.courseShort }),
        ]),
        htmlEl("div", { class: "lesson-sub-line" }, [
          placeBadge,
          onlineRoomChipText ? htmlEl("span", {
            class: item.effectiveRoomConflictFrom ? "te-online-room is-recommended tabular" : "te-online-room tabular",
            title: item.effectiveRoomConflictFrom ? `原 ${item.effectiveRoomConflictFrom} 此时段被占，已推荐 ${onlineRoomChipText}` : null,
            text: onlineRoomChipText,
          }) : null,
          lesson.isGroup && names ? htmlEl("span", { class: "lesson-students", text: names }) : null,
          !isOnline && !lesson.isGroup && room?.name ? htmlEl("span", { class: "lesson-alias", text: room.name }) : null,
        ]),
      ]),
      htmlEl("div", { class: "lesson-right" }, [
        isCurrent
          ? htmlEl("span", { class: "sy-indicator is-live-eq", "aria-hidden": "true" }, [
              htmlEl("span", { class: "sy-eq" }, [htmlEl("i"), htmlEl("i"), htmlEl("i")]),
            ])
          : isPast
            ? htmlEl("span", { class: "sy-indicator", "aria-hidden": "true", text: "✓" })
            : null,
        ringEl,
        htmlEl("span", {class:"sy-chevron", "aria-hidden":"true", text:"›"}),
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
  const effRoomId = item.effectivePhysicalRoomId || lesson.roomId || null;
  const roomObj = effRoomId ? getRoomById(effRoomId) : null;
  const onlineSourceLabel = lesson.mode === "online"
    ? (item.effectiveRoomSource === "stay_prev" ? "留室"
      : item.effectiveRoomSource === "early_next" ? "提前进下节"
        : item.effectiveRoomSource === "recommended_large" ? "推荐大教室"
          : item.effectiveRoomSource === "recommended" ? "方案教室"
            : item.effectiveRoomSource === "recommended_small" ? "推荐教室"
              : "工位")
    : "";
  const placeText = lesson.mode === "online"
    ? (roomObj
      ? `线上课 · ${onlineSourceLabel} ${roomObj.id}${roomObj.name ? `（${roomObj.name}）` : ""}`
      : "线上课 · 工位")
    : (lesson.roomId
      ? (roomObj?.name ? `${lesson.roomId} · ${roomObj.name}` : lesson.roomId)
      : "线上课");
  const modeLabel = displayModeLabel(lesson.mode);
  const modeClass = displayModeClass(lesson.mode);

  const pane = htmlEl("div", { class: "detail-pane" });
  const previousEnd = Math.max(...itinerary.lessons.slice(0, item.seq - 1).map(it => it.lesson.endMs));
  const gap = Math.round((lesson.startMs - previousEnd) / 60000);

  if (!compact) {
    pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", { type: "button", class: "detail-back-btn", text: "‹ 返回课表", onClick: () => closeSubView() }),
      htmlEl("span", { class: "detail-seq-pill", text: `第 ${item.seq} 节` + (Number.isFinite(gap) && gap > 0 ? ` · 间隔 ${gap} 分` : "") }),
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

  // Group members with real remaining hours
  if (lesson.isGroup && lesson.studentIds.length > 0) {
    const alertsBySid = new Map((lesson.studentAlerts || []).map(a => [a.studentId, a]));
    card.appendChild(htmlEl("div", { class: "detail-members" }, lesson.studentIds.map((sid) => {
      const st = state.studentsById.get(sid);
      if (!st) return null;
      const alert = alertsBySid.get(sid);
      const info = getStudentHoursRingInfo({
        ...st,
        hoursRemaining: Number.isFinite(alert?.hoursRemaining) ? alert.hoursRemaining : st.hoursRemaining,
        isFinalWarning: alert ? Boolean(alert.isFinalLesson) : Boolean(st.isFinalWarning),
      });
      return htmlEl("button", {
        type: "button",
        class: "detail-member-btn",
        onClick: () => selectStudentFilter(sid),
      }, [
        htmlEl("span", { text: st.name }),
        info ? createHoursRingSvg(info, 15, 2.2) : null,
        info ? htmlEl("span", {
          class: `detail-member-hours${info.tone === "final" ? " is-final" : info.tone === "normal" ? " is-calm" : ""}`,
          text: info.shortText,
        }) : null,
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

  // Transfer / real remaining hours 360° ring
  const extras = [];
  if (item.tightTransferFrom) {
    const tf = item.tightTransferFrom;
    extras.push(htmlEl("span", { class: "detail-transfer-pill", text: `紧转场 ${tf.fromRoomId} → ${tf.toRoomId} · ${tf.gapMinutes} 分` }));
  }
  if (!lesson.isGroup) {
    const ringInfo = getLessonHoursRingInfo(lesson);
    if (ringInfo) {
      extras.push(htmlEl("span", {
        class: `detail-hours-pill${ringInfo.tone === "final" ? " is-final" : ringInfo.tone === "normal" ? " is-calm" : ""}`,
      }, [
        createHoursRingSvg(ringInfo, 17, 2.4),
        htmlEl("span", { text: ringInfo.lines[0]?.text || ringInfo.shortText }),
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
      onClick: () => {
        state.selectedRoomId = roomObj.id;
        if (!desktopLayout.matches) {
          state.mobileMapOpen = true;
          state.mobileSheetState = "peek";
        }
        updateUI();
        focusRoomGentlyOnMap(roomObj.id);
      },
    }, [
      htmlEl("span", { text: `在平面图定位 ${roomObj.id}` }),
      htmlEl("span", { "aria-hidden": "true", text: "›" }),
    ]));
    card.appendChild(htmlEl("button", {
      type: "button",
      class: "detail-action-link",
      onClick: () => openRoomDetail(roomObj.id),
    }, [
      htmlEl("span", { text: lite ? `查看 ${roomObj.id} 我的课程` : `查看 ${roomObj.id} 全天闲忙（08:00–22:00）` }),
      htmlEl("span", { "aria-hidden": "true", text: "›" }),
    ]));
  }
  if (lesson.mode === "online") {
    const roomSuffix = roomObj ? ` (${roomObj.id})` : "";
    const infoText = `${lesson.date} ${lesson.startTime}–${lesson.endTime} ${lesson.courseShort} 线上课${roomSuffix}`;
    card.appendChild(htmlEl("button", {
      type: "button",
      class: "detail-action-link",
      onClick: async event => {
        const label = event.currentTarget.firstElementChild;
        const copied = await copyTextSafe(infoText);
        label.textContent = copied ? "已复制课程信息" : "复制失败，重试";
        clearTimeout(label.restore);
        label.restore = setTimeout(() => { label.textContent = "复制线上课信息"; }, 1100);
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
    pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
      htmlEl("button", { type: "button", class: "detail-back-btn", text: "‹ 返回课表", onClick: () => closeSubView() }),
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
  if (!lite) card.appendChild(htmlEl("div", {
    class: `room-status-banner is-${av.status}`,
    "data-live-free-text": "true",
    text: formatRoomDetailStatus(av, queryMin),
  }));

  // Effective teaching timeline axis: 08:00–22:00 (480–1320 min)
  if (av.status === "free" || av.status === "busy" || entries.length > 0) {
    const axisBar = htmlEl("div", {
      class: "day-axis-bar",
      role: "img",
      "aria-label": lite ? "我的课程时间轴" : "08:00 至 22:00 教学时段占用轴",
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
  const nowMs = Date.now();
  const todayYmd = getBjtParts(nowMs).ymd;

  // Strictly include ONLY students with lessons on or after today (lesson.date >= today)
  const futureByStudent = new Map();
  for (const l of state.schedule.lessons) {
    if (l.date < todayYmd) continue;
    for (const sid of l.studentIds) {
      if (!futureByStudent.has(sid)) futureByStudent.set(sid, []);
      futureByStudent.get(sid).push(l);
    }
  }

  const entries = [];
  for (const st of state.schedule.students) {
    const list = futureByStudent.get(st.id);
    if (!list || !list.length) continue;
    list.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    const nextLesson = list.find(l => l.endMs > nowMs) || list[0];
    entries.push({
      student: st,
      count: list.length,
      nextLesson,
      sortMs: nextLesson.startMs,
    });
  }
  entries.sort((a, b) => a.sortMs - b.sortMs || a.student.name.localeCompare(b.student.name, "zh-CN"));

  const pane = htmlEl("div", { class: "detail-pane" });
  pane.appendChild(htmlEl("div", { class: "detail-nav-row" }, [
    htmlEl("button", { type: "button", class: "detail-back-btn", text: "‹ 返回课表", onClick: () => { state.subView = null; updateUI(); } }),
    htmlEl("span", { class: "detail-seq-pill", text: `今日及后续 · ${entries.length} 人` }),
    state.filterStudentId
      ? htmlEl("button", { type: "button", class: "stay-reset-btn", text: "清除筛选", onClick: () => { state.filterStudentId = null; state.subView = null; updateUI(); } })
      : null,
  ]));

  if (!entries.length) {
    pane.appendChild(htmlEl("div", { class: "lesson-card-group" }, [
      htmlEl("p", { class: "empty-message", text: "今日及之后暂无已排课学生" }),
    ]));
    return pane;
  }

  const ul = htmlEl("ul", { class: "student-picker-list" });
  for (const { student: st, count, nextLesson } of entries) {
    const ringEl = createHoursRingElement(getStudentHoursRingInfo(st), { size: 17 });
    const nextTag = nextLesson.date === todayYmd
      ? `今日 ${nextLesson.startTime}`
      : `${Number(nextLesson.date.slice(5, 7))}/${Number(nextLesson.date.slice(8))} ${nextLesson.startTime}`;
    ul.appendChild(htmlEl("li", {}, [
      htmlEl("button", {
        type: "button",
        class: "student-picker-btn",
        "aria-pressed": String(state.filterStudentId === st.id),
        onClick: () => selectStudentFilter(st.id),
      }, [
        htmlEl("span", { class: "student-picker-name" }, [
          htmlEl("strong", { text: st.name }),
          htmlEl("span", { class: "student-picker-next tabular", text: nextTag }),
        ]),
        htmlEl("span", { class: "student-picker-right" }, [
          ringEl,
          htmlEl("span", { class: "student-picker-count tabular", text: `${count} 节` }),
        ]),
      ]),
    ]));
  }
  pane.appendChild(htmlEl("div", { class: "lesson-card-group" }, [ul]));
  return pane;
}

// ===== Dynamic Map Layers (63-Room Relief, Occupied Protagonist, Soft Empty, Routes) =====

function renderMapDynamicLayers(itinerary, focusInfo, nowMs) {
  if (!dom.svg) return;
  const pillParent = desktopLayout.matches ? dom.mapHeader : dom.mapStage;
  if (dom.routePill.parentNode !== pillParent) pillParent.append(dom.routePill);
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
  const liveRoomId = itinerary.byUid.get(liveLesson?.lessonUid)?.effectivePhysicalRoomId || null;
  const next = isToday && state.occupancyMinute === null
    ? (liveLesson ? focusInfo.nextLesson : focusInfo.kind === "upcoming" ? focusInfo.lesson : null) : null;
  const nextRoom = itinerary.byUid.get(next?.lessonUid)?.effectivePhysicalRoomId;
  const selectedItem = state.selectedLessonUid ? itinerary.byUid.get(state.selectedLessonUid) || null : null;
  const selectedRoomId = selectedItem && state.subView !== "room"
    ? selectedItem.effectivePhysicalRoomId : state.selectedRoomId;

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
      "data-next": room.id === nextRoom ? "true" : null,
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
        "data-state": isLive ? "live" : room.id === nextRoom && !isSelected ? "next" : "today",
        "data-favorite": String(favorites.has(room.id)),
        x: x + 1.5, y: y + 1.5, width: w - 3, height: h - 3, rx: 6,
      }));
    }

    if (room.name) {
      const land = isMapLandscape();
      const [lx, ly] = room.labelPos;
      gLabels.appendChild(svgEl("text", {
        class: `fp-room-alias ${labelCls}`,
        "data-scheduled": isMyScheduled && w >= 95 && h >= 130 ? "true" : null,
        "data-favorite": String(favorites.has(room.id)),
        x: land ? lx - 29 : lx,
        y: land ? ly : ly + 29,
        "data-base-px": desktopLayout.matches ? "7.5" : "7",
      }, room.name));
    }
    if (favorites.has(room.id)) {
      const land = isMapLandscape();
      const padX = Math.min(16, Math.max(10, w * 0.18));
      const padY = Math.min(16, Math.max(10, h * 0.18));
      const sx = land ? x + w - padX : x + padX;
      const sy = y + padY;
      gLabels.appendChild(svgEl("path", {
        class: "fp-favorite-star",
        "data-favorite-star": room.id,
        "data-star-cx": sx.toFixed(1),
        "data-star-cy": sy.toFixed(1),
        d: "M0,-10 L2.8,-3.5 L9.8,-3.1 L4.4,1.5 L6.1,8.4 L0,4.6 L-6.1,8.4 L-4.4,1.5 L-9.8,-3.1 L-2.8,-3.5 Z",
        transform: `translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`,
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
    // Draw consecutive legs of the compared stay plan (physical + online)
    let curNode = navGraph.homeDeskNode;
    for (const rid of comparePlan.seq) {
      const targetNode = nodeForRoomId(rid);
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
  const effRoomsForSingle = getEffectiveRoomsMap(stayData, comparePlan);
  const singleRoute = computeSingleRoute(fullDayLessons, routeTargetUid, effRoomsForSingle);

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

  if (singleRoute.kind === "none" || (desktopLayout.matches && !next && !showPreview && state.occupancyMinute === null)) {
    dom.routePill.hidden = true;
    dom.routePill.innerHTML = "";
  } else {
    dom.routePill.hidden = false;
    dom.routePill.className = "route-pill";
    const text = singleRoute.kind === "online" ? "工位 · 线上课"
      : singleRoute.kind === "same-room"
        ? (singleRoute.isOnline ? `${singleRoute.toRoomId} · 留室线上课` : `${singleRoute.toRoomId} · 原教室连堂`)
        : `${singleRoute.label}${singleRoute.isOnline ? " · 线上课" : ""}${singleRoute.gapMinutes !== null && singleRoute.gapMinutes <= 15 ? ` · ${singleRoute.gapMinutes}分` : ""}`;
    const pillNodes = [
      htmlEl("span", { class: "route-pill-dot", "aria-hidden": "true" }),
      desktopLayout.matches && !showPreview && next
        ? htmlEl("span", {class:"sy-leg"}, [createIconSvg("route",15), "下一节", htmlEl("strong",{text:next.startTime}),
          htmlEl("b",{text}), getRoomById(nextRoom)?.name || ""])
        : htmlEl("span", { text: showPreview ? `预览 · ${text}` : text }),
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

const occupancyX = minute => (minute - AXIS_START_MIN) * 10 / 15;

function createOccupancyChart() {
  const graph = svgEl("svg", {
    viewBox: `0 0 ${occupancyX(OCCUPANCY_END_MIN)} 63`, preserveAspectRatio: "none",
    "aria-hidden": "true", class: "occupancy-tiles",
  });
  const bands = [
    [8, "上午", "morning"], [12, "午间", "midday"],
    [16, "下午", "afternoon"], [19, "晚间", "evening"],
  ];
  for (const [start, end] of REGULAR_LESSON_SLOTS) {
    graph.append(svgEl("rect", { class: "occupancy-slot", x: occupancyX(start), y: 0, width: occupancyX(end) - occupancyX(start), height: 63 }));
  }
  const columns = [];
  for (let i = 0; i < OCCUPANCY_SPAN_MIN / 15; i++) {
    const minute = AXIS_START_MIN + i * 15;
    const group = svgEl("g", { class: `occupancy-column is-${bands.findLast(([hour]) => minute >= hour * 60)[2]}` });
    for (let row = 0; row < 7; row++) {
      const tile = svgEl("rect", { x: i * 10 + 1, y: 55 - row * 9, width: 7.8, height: 6.8, rx: 1.3 });
      group.appendChild(tile);
    }
    const fills = svgEl("g");
    group.append(fills);
    graph.appendChild(group);
    columns.push({ minute, group, fills });
  }

  for (const minute of REGULAR_LESSON_SLOTS.flat()) {
    const x = occupancyX(minute);
    graph.append(svgEl("line", { class: "occupancy-slot-edge", x1: x, x2: x, y1: 0, y2: 63 }));
  }
  const clock = htmlEl("span");
  const needle = htmlEl("div", { class: "occupancy-needle", "aria-hidden": "true" }, [clock]);
  const scrubber = htmlEl("input", {
    type: "range", min: AXIS_START_MIN, max: OCCUPANCY_END_MIN, step: 1,
    class: "occupancy-input", "aria-label": "查看时段占用",
    "aria-description": "常规排课时段 " + REGULAR_LESSON_SLOTS.map(slot => slot.map(formatMinToHhmm).join("–")).join("、"),
    onInput: (event) => selectOccupancyMinute(Number(event.currentTarget.value)),
  });
  const scrubArea = htmlEl("div", { class: "occupancy-graph" }, [graph, needle, scrubber]);
  const minuteFromPointer = event => {
    const bounds = scrubArea.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    return AXIS_START_MIN + Math.round(fraction * OCCUPANCY_SPAN_MIN / 5) * 5;
  };
  scrubArea.addEventListener("pointerdown", event => {
    if (event.button !== 0 || scrubber.disabled) return;
    event.preventDefault();
    scrubber.focus({ preventScroll: true });
    scrubArea.setPointerCapture(event.pointerId);
    selectOccupancyMinute(minuteFromPointer(event));
  });
  scrubArea.addEventListener("pointermove", event => {
    if (scrubArea.hasPointerCapture(event.pointerId)) selectOccupancyMinute(minuteFromPointer(event));
  });

  const stats = htmlEl("span", { class: "occupancy-stats" });
  const nowBtn = htmlEl("button", {
    type: "button", class: "occupancy-now", title: "回到当前时刻", "aria-label": "回到当前时刻",
    onClick: () => {
      state.previewRouteUid = null;
      jumpToToday();
    },
  }, [createIconSvg("clock", 17)]);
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
      [480, 600, 720, 840, 960, 1080, 1200, OCCUPANCY_END_MIN].map(minute => htmlEl("span", {
        text: formatMinToHhmm(minute), style: `--tick:${100 * (minute - AXIS_START_MIN) / OCCUPANCY_SPAN_MIN}%`,
      }))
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
  const stayData = getStayPlans();
  const effectiveRooms = getEffectiveRoomsMap(stayData, getSelectedStayPlan(stayData));
  const itinerary = buildDayItinerary(day, state.selectedLessonUid || focus.lesson?.lessonUid, effectiveRooms);
  renderMapDynamicLayers(itinerary, focus, nowMs);
  updateDynamicLabelSizes();
  renderOccupancyChart(nowMs);
  if (state.mapOptionsOpen && state.mapTab === "rooms") renderMapOptionsPopover();
  if (state.subView === "room") {
    renderPanelStage(itinerary, filtered, focus, nowMs);
    if (state.mobileMapOpen) renderMobileSheet(itinerary, nowMs);
  }
}

function renderOccupancyChart(nowMs) {
  const chart = dom.occupancy;
  if (!chart) return;
  const available = hasOccupancyData();
  const queryMin = getOccupancyMinute(nowMs);
  const chartMin = Math.max(AXIS_START_MIN, Math.min(OCCUPANCY_END_MIN, queryMin));
  lastMapMinute = queryMin;
  const counts = getLargeRoomCounts(queryMin);
  const activeRooms = counts.free + counts.busy;
  chart.card.dataset.date = state.selectedDate;
  dom.workspaceStage.toggleAttribute("data-no-occupancy", !available);
  chart.scrubber.disabled = !available;
  const today = state.selectedDate === getBjtParts(nowMs).ymd;
  const dateLabel = today ? "" : `${state.selectedDate.slice(5).replace("-", "/")} · `;
  chart.stats.textContent = desktopLayout.matches
    ? dateLabel + (activeRooms
        ? `大教室 · 占用 ${counts.busy}/${activeRooms} · 空 ${counts.free}`
        : "大教室暂无数据")
    : activeRooms
      ? `分时 · 占 ${counts.busy} 空 ${counts.free}`
      : "分时 · 暂无数据";
  chart.stats.title = available ? `启用大教室 ${activeRooms} 间，停用 ${counts.disabled} 间` : "";
  chart.nowBtn.setAttribute("aria-pressed", String(state.occupancyMinute === null && today));
  chart.scrubber.value = chartMin;
  chart.scrubber.setAttribute("aria-valuetext", `${formatDateShort(state.selectedDate)} ${formatMinToHhmm(queryMin)} · ${chart.stats.textContent}`);
  chart.needle.hidden = !available;
  const fraction = (chartMin - AXIS_START_MIN) / OCCUPANCY_SPAN_MIN;
  chart.needle.style.left = `${fraction * 100}%`;
  chart.needle.classList.toggle("at-start", fraction < 0.05);
  chart.needle.classList.toggle("at-end", fraction > 0.95);
  chart.clock.textContent = formatMinToHhmm(queryMin);

  const refreshTiles = chart.lastDate !== state.selectedDate || chart.occupancy !== state.schedule.classroomOccupancy;
  let segments = [];
  if (refreshTiles && available) {
    const transitions = new Set([AXIS_START_MIN, OCCUPANCY_END_MIN]);
    for (const room of largeRooms) {
      for (const [start, end] of getRoomOccupancyForDate(room.id, state.selectedDate).busy) {
        if (start > AXIS_START_MIN && start < OCCUPANCY_END_MIN) transitions.add(start);
        if (end > AXIS_START_MIN && end < OCCUPANCY_END_MIN) transitions.add(end);
      }
    }
    const times = [...transitions].sort((a, b) => a - b);
    segments = times.slice(0, -1).map((start, i) => {
      const busy = getLargeRoomCounts(start).busy;
      return { start, end: times[i + 1], rows: busy ? Math.max(1, Math.round(7 * busy / activeRooms)) : 0 };
    });
  }
  const activeColumn = Math.floor((Math.min(chartMin, OCCUPANCY_END_MIN - 1) - AXIS_START_MIN) / 15);
  for (const [index, column] of chart.columns.entries()) {
    column.group.classList.toggle("is-active", available && index === activeColumn);
    if (refreshTiles) {
      const x = occupancyX(column.minute) + 1;
      const fills = [];
      for (const { start, end, rows } of segments) {
        const left = Math.max(occupancyX(start), x);
        const right = Math.min(occupancyX(end), x + 7.8);
        if (!rows || right <= left) continue;
        for (let row = 0; row < rows; row++) {
          fills.push(svgEl("rect", { class: "is-lit", x: left, y: 55 - row * 9,
            width: right - left, height: 6.8, rx: Math.min(1.3, (right - left) / 3) }));
        }
      }
      column.fills.replaceChildren(...fills);
    }
  }
  chart.lastDate = state.selectedDate;
  chart.occupancy = state.schedule.classroomOccupancy;
}

function buildMapLegend() {
  const items = lite ? [["is-large","大教室"],["is-small","小教室"],["is-live","已选"]] : [
    ["is-live", "当前"], ["is-next", "下节"], ["is-busy", "占用"], ["is-large", "空闲"],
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
  dom.mapHeader.dataset.showRoutes = String(state.showRoutes);
  dom.mapStage.dataset.showRoutes = String(state.showRoutes);
}

function renderMapOptionsPopover() {
  if (!dom.mapOptionsPopover || !dom.mapOptionsBtn) return;
  dom.mapOptionsBtn.setAttribute("aria-expanded", String(state.mapOptionsOpen));
  popoverVisibility(dom.mapOptionsPopover, state.mapOptionsOpen);
  if (!state.mapOptionsOpen) return;

  const land = isMapLandscape();
  const tabs = htmlEl("div", { class: "map-display-tabs", role: "group", "aria-label": "地图显示" },
    [["layers", "图层"], ["rooms", "教室"]].map(([tab, label]) =>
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

  dom.mapOptionsPopover.replaceChildren(
    ...[
      tabs,
      !desktopLayout.matches ? htmlEl("div", { class: "map-popover-legend" }, [
        htmlEl("span", { class: "map-popover-legend-title", text: "图例" }),
        buildMapLegend(),
      ]) : null,
      ...layerOptions.map(([key, label]) =>
      htmlEl("button", {
        type: "button", class: "map-layer-switch", role: "switch",
        "aria-checked": String(state[key]),
        onClick: event => {
          state[key] = !state[key];
          if (state.authMode === "owner_offline") preferences.set(key, state[key]);
          event.currentTarget.setAttribute("aria-checked", String(state[key]));
          applyMapDisplay();
        },
      }, [label, htmlEl("span", { "aria-hidden": "true" })])
    ), htmlEl("div", { class: "map-opt-row" }, [
      htmlEl("div", { class: "map-opt-group", role: "group", "aria-label": "视图方向" }, [
        htmlEl("button", {
          type: "button", class: "map-opt-btn", "aria-pressed": String(land), text: "横版",
          onClick: () => setMapOrientation("landscape"),
        }),
        htmlEl("button", {
          type: "button", class: "map-opt-btn", "aria-pressed": String(!land), text: "竖版",
          onClick: () => setMapOrientation("portrait"),
        }),
      ]),
    ]), preferenceStatus(),
    ].filter(Boolean),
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

  // Only show the workstation floating island when an online lesson is actually at DESK
  // (e.g. all-day online only or zero free rooms). When staying in a room, the room itself highlights!
  const deskList = Array.isArray(itinerary.onlineDeskItems)
    ? itinerary.onlineDeskItems
    : itinerary.onlineItems.filter((it) => !it.effectivePhysicalRoomId);
  const onlineItems = deskList.filter(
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
  for (const el of dom.svg.querySelectorAll("[data-star-cx]")) {
    const cx = Number(el.getAttribute("data-star-cx"));
    const cy = Number(el.getAttribute("data-star-cy"));
    const targetPx = desktopLayout.matches ? 7.5 : 6.8;
    const sc = Math.max(0.48, Math.min(1.45, (targetPx / effScale) / 10));
    el.setAttribute(
      "transform",
      `translate(${cx}, ${cy}) ${land ? "rotate(90) " : ""}scale(${sc.toFixed(3)})`
    );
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

function interruptMapMotion() {
  if (!dom.mapTransform?.classList.contains("is-animating")) return;
  const m = new DOMMatrixReadOnly(getComputedStyle(dom.mapTransform).transform);
  setMapTransform(m.a, m.m41, m.m42);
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
    interruptMapMotion();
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
    interruptMapMotion();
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

  if (typeof requestAnimationFrame !== "function") {
    dom.mobileSheet.classList.add("is-css-fallback");
    sheetSpring.x = target;
    setSheetTranslateY(target);
    return;
  }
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
    if (desktopLayout.matches || ev.button !== 0 || ev.target.closest(".sheet-peek-action,.sy-focus")) return;
    stopSheetSpring();
    sheetSpring.dragging = true;
    startY = ev.clientY;
    startX = sheetSpring.x;
    delta = 0;
    metrics = computeMobileSheetMetrics();
    samples = [{ y: ev.clientY, t: performance.now() }];
    (ev.target.closest(".sheet-grabber-btn") || ev.currentTarget).setPointerCapture?.(ev.pointerId);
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

  header.addEventListener("click", ev => {
    if (ev.detail && Math.abs(delta) > 6) ev.stopImmediatePropagation();
  }, true);
  for (const el of [header, peekBar]) {
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  }
}

function renderMobileMapDatePopover() {
  if (!dom.mobileMapDatePopover || !state.schedule) return;
  const todayYmd = getBjtParts().ymd;
  const weekDates = getWeekDates(state.selectedDate || todayYmd);
  const wdNames = ["日", "一", "二", "三", "四", "五", "六"];
  const items = weekDates.map((d) => {
    const [, m, day] = d.split("-").map(Number);
    const wd = wdNames[new Date(`${d}T00:00:00Z`).getUTCDay()];
    const active = d === state.selectedDate;
    return htmlEl("button", {
      type: "button",
      class: "mobile-map-date-opt tabular" + (active ? " is-active" : ""),
      "aria-pressed": String(active),
      text: `${m}/${day} 周${wd}${d === todayYmd ? " · 今" : ""}`,
      onClick: () => {
        dom.mobileMapDatePopover.hidden = true;
        dom.mobileMapCapsule?.setAttribute("aria-expanded", "false");
        selectDate(d);
      },
    });
  });
  dom.mobileMapDatePopover.replaceChildren(...items);
}

function renderMobileSheet(fullItinerary = null, nowMs = Date.now()) {
  if (!dom.mobileSheet || !state.schedule) return;
  const focus = getFocusLessonInfo(state.selectedDate, getDayLessons(state.selectedDate, true), nowMs);
  const stayData = getStayPlans();
  const selectedPlan = getSelectedStayPlan(stayData);
  const itin = fullItinerary || buildDayItinerary(
    getDayLessons(state.selectedDate, false),
    state.selectedLessonUid,
    getEffectiveRoomsMap(stayData, selectedPlan)
  );

  // Update mobile map topbar compact date/route capsule (e.g. "1/2 · D9→D7")
  if (dom.mobileMapCapsule) {
    const [, mm, dd] = state.selectedDate.split("-").map(Number);
    const roomsSeq = itin.lessons
      .map((it) => it.effectivePhysicalRoomId)
      .filter(Boolean)
      .filter((r, i, arr) => i === 0 || arr[i - 1] !== r);
    const routeTag = roomsSeq.length >= 2 ? `${roomsSeq[0]}→${roomsSeq[1]}` : (roomsSeq[0] || "平面图");
    dom.mobileMapCapsule.replaceChildren(
      htmlEl("span", { class: "mobile-map-capsule-dot", "aria-hidden": "true" }),
      htmlEl("span", { text: `${mm}/${dd} · ${routeTag}` }),
    );
  }

  const showClock = !state.selectedRoomId && !state.selectedLessonUid && ["current","upcoming"].includes(focus.kind);
  // On mobile map: NEVER render the giant duplicate hero card! Show a slim 34px single-line status strip instead.
  if (dom.mobileMapStatusStrip) {
    if (showClock && focus.lesson) {
      const lesson = focus.lesson;
      const curItem = itin.byUid.get(lesson.lessonUid);
      const effRoomId = curItem?.effectivePhysicalRoomId || lesson.roomId || "线上";
      const roomObj = getRoomById(effRoomId);
      const roomShort = roomObj?.name ? roomObj.name.replace(/大学$/, "") : "";
      const prog = getLessonProgressRatio(focus, nowMs);
      const mins = prog && Number.isFinite(prog.minutes) ? `${Math.max(0, Math.ceil(prog.minutes))}分` : "";
      const nextRoomId = focus.nextLesson ? itin.byUid.get(focus.nextLesson.lessonUid)?.effectivePhysicalRoomId : null;
      const parts = [
        roomShort ? `${effRoomId} ${roomShort}` : effRoomId,
        mins,
      ].filter(Boolean).join(" · ") + (nextRoomId && nextRoomId !== effRoomId ? ` → ${nextRoomId}` : "");
      dom.mobileMapStatusStrip.hidden = false;
      dom.mobileMapStatusStrip.replaceChildren(
        htmlEl("span", { class: "mobile-map-status-dot", "aria-hidden": "true" }),
        htmlEl("span", { class: "mobile-map-status-text", text: parts }),
      );
      dom.mobileMapStatusStrip.onclick = () => {
        if (effRoomId && effRoomId !== "线上") {
          focusRoomGentlyOnMap(effRoomId);
        } else {
          closeMobileMap();
        }
      };
    } else {
      dom.mobileMapStatusStrip.hidden = true;
      dom.mobileMapStatusStrip.replaceChildren();
    }
  }

  dom.mobileSheet.hidden = !state.selectedLessonUid && !state.selectedRoomId;
  dom.workspaceStage.toggleAttribute("data-clock", false);
  dom.sheetPeekBar.classList.toggle("is-clock", false);
  dom.sheetHeader.hidden = false;
  dom.sheetPeekBar.inert = false;
  dom.mobileSheet.dataset.state = state.mobileSheetState;
  dom.workspaceStage.dataset.sheet = dom.mobileSheet.hidden ? "none" : state.mobileSheetState;
  dom.sheetBody.inert = state.mobileSheetState !== "expanded";
  if (dom.mobileSheet.hidden) {
    dom.sheetBody.replaceChildren();
    dom.sheetPeekBar.replaceChildren();
    return;
  }
  const queryMin = getOccupancyMinute(nowMs);
  let title = "苏悦 12F 平面图";
  let sub = formatDateShort(state.selectedDate);
  let bodyContent = null;

  if (state.selectedRoomId && state.subView === "room") {
    const room = getRoomById(state.selectedRoomId);
    const av = getRoomAvailabilityAt(state.selectedRoomId, state.selectedDate, queryMin);
    title = room?.name ? `${room.id} · ${room.name}` : state.selectedRoomId;
    sub = lite || state.mobileSheetState === "expanded" ? formatDateShort(state.selectedDate) : formatRoomHeadlineStatus(av, queryMin);
    bodyContent = buildRoomDetailView(state.selectedRoomId, itin, nowMs, { compact: true });
  } else if (state.selectedLessonUid && itin.byUid.has(state.selectedLessonUid)) {
    const it = itin.byUid.get(state.selectedLessonUid);
    const placeLbl = it.lesson.mode === "online"
      ? (it.effectivePhysicalRoomId ? `${it.effectivePhysicalRoomId} · 线上` : "工位 · 线上")
      : (it.effectivePhysicalRoomId || "线上课");
    title = `${placeLbl} · ${it.lesson.startTime}–${it.lesson.endTime}`;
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

// ===== Bootstrap =====

async function init() {
  window.addEventListener("scroll", () => {
    if (performance.now() - hoursPopoverShownAt > 150) hideHoursPopover();
  }, true);
  window.addEventListener("resize", hideHoursPopover);
  window.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.defaultPrevented || document.querySelector("dialog[open]")) return;
    hideHoursPopover();
    if (!state.unlocked) return;
    if (state.moreMenuOpen) { closeMoreMenu(); dom.moreBtn.focus(); }
    else if (state.mapOptionsOpen) { state.mapOptionsOpen = false; renderMapOptionsPopover(); }
    else if (state.monthOpen) {
      state.monthOpen = false;
      updateUI();
      (desktopLayout.matches ? dom.monthTrigger : dom.mobileMonthTrigger).focus();
    }
    else if (state.mobileMapOpen && state.mobileSheetState === "expanded") setMobileSheetState("peek");
  });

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
    dom.workbenchKey = "";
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

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" && state.unlocked) {
      concealDirectView();
      if (officialDirectStartup && state.authMode === "direct_gateway") gradeUpdates.stop();
      sheetSpring.dragging = false;
      stopSheetSpring();
      syncMobileSheetPosition(false);
      return;
    }
    if (document.visibilityState === "visible" && state.unlocked) {
      if (directLock()) {
        await lockApp(false);
        return;
      }
      const revalidating = officialDirectStartup && state.authMode === "direct_gateway" &&
        (directNeedsRevalidate || state.directOffline || state.directDelayed);
      if (revalidating) void revalidateDirectView();
      void runs.query();
      const nowBjt = getBjtParts().ymd;
      if (state.selectedDate !== nowBjt && !state.userSelectedDate && state.schedule.windowDays.some((d) => d.date === nowBjt)) {
        selectDate(nowBjt, { userSelected: false, closeMonth: false });
      }
      state.lastKnownBjtDate = nowBjt;
      const now = Date.now();
      const focus = getFocusLessonInfo(state.selectedDate, getDayLessons(state.selectedDate, true), now);
      const key = [nowBjt, state.selectedDate, focus.kind, focus.lesson?.lessonUid || "", focus.nextLesson?.lessonUid || ""].join("|");
      if (key === lastClockBoundaryKey) patchLiveClockNodes(focus, now, true);
      else updateUI();
      if (liveGrades()) {
        if (!revalidating) void gradeUpdates.trigger();
      }
      else refreshCiphertextInBackground();
    }
  });

  async function resumeSession() {
    if (!state.unlocked) return;
    if (directLock()) {
      await lockApp(false);
      return;
    }
    const revalidating = officialDirectStartup && state.authMode === "direct_gateway" &&
      (directNeedsRevalidate || state.directOffline || state.directDelayed);
    if (revalidating) void revalidateDirectView();
    void runs.query();
    if (liveGrades()) {
      if (!revalidating) void gradeUpdates.trigger();
    }
    else if (workspace && state.liveSession) void refreshLiveTeacherSession({silentToast:true});
    else refreshCiphertextInBackground();
  }
  window.addEventListener("focus", resumeSession);

  window.addEventListener("pagehide", () => {
    concealDirectView();
    const link = document.getElementById("pair-link");
    if (link) link.value = "";
    if (pagesGateway && (state.unlocked || state.unlocking)) void lockApp(false);
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) resumeSession();
  });

  window.addEventListener("online", () => {
    state.isOffline = false;
    resumeSession();
  });

  window.addEventListener("offline", () => {
    state.isOffline = true;
    updateDirectFreshness();
    gradeUpdates.stop();
    runs.offline();
    if (state.selectedStayPlan?.date === state.selectedDate) {
      state.refreshError = "刷新失败（设备离线），已保留当前课表与动线";
      showToast(state.refreshError, true, 4200);
    }
  });

  window.addEventListener("hashchange", () => {
    if (directShell && location.hash.startsWith("#claim=")) {
      const claim = parseAndStripClaimHash();
      if (claim) void runDirectClaimFlow(claim);
      return;
    }
    if (!state.unlocked) return;
    const parsed = parseUrlHashState();
    if (parsed.route === "homework") showStudio("homework");
    else if (parsed.route === "run" || parsed.route === "workbench") {
      if (parsed.wtab) state.workbenchUi.sectionTab = parsed.wtab;
      showWorkbench();
    } else if (parsed.route === "analytics") {
      if (parsed.atab) state.analyticsUi.activeTab = parsed.atab;
      if (parsed.aclass) state.analyticsUi.classFilter = parsed.aclass;
      showAnalytics();
    } else if (parsed.route === "timeline") {
      if (parsed.tmode) state.timelineMode = parsed.tmode;
      if (parsed.date && state.schedule?.windowDays?.some(d => d.date === parsed.date)) state.selectedDate = parsed.date;
      showTimeline();
    } else if (parsed.route === "settings") showStudio("settings");
    else if (parsed.route === "schedule" || (workspace && !location.hash)) {
      if (parsed.date && state.schedule?.windowDays?.some(d => d.date === parsed.date)) state.selectedDate = parsed.date;
      showSchedule();
    }
  });

  if (directShell) {
    const claim = parseAndStripClaimHash();
    if (claim) {
      await runDirectClaimFlow(claim);
      return;
    }
    // Fast cold-start: read local encrypted snapshot first (<300ms visible)
    // and silently revalidate/sync with the gateway in the background.
    const found = await directGateway.hasDevice();
    if (found) {
      if (directLock()) {
        renderUnlockScreen("", "teacher");
        return;
      }
      const generation = ++state.unlockGeneration;
      state.unlocking = true;
      const cached = officialDirectStartup
        ? await (preparedDirect ? preparedDirect.cache : directGateway.readCachedSchedule()).catch(() => null)
        : null;
      if (generation !== state.unlockGeneration || directLock()) return;

      const bgPromise = preparedDirect
        ? preparedDirect.result.then((r) => {
            if (r?.error) throw r.error;
            return r?.value;
          })
        : directGateway.bootstrap();

      if (cached?.schedule && directGateway.isActive()) {
        const isOnline = navigator.onLine !== false;
        applyUnlockedSchedule(cached.schedule, null, null, false, {
          directGateway: true,
          offline: !isOnline,
          syncing: isOnline,
        });
        void bgPromise.then((res) => {
          if (generation !== state.unlockGeneration || !state.unlocked || directLock()) return;
          state.directSyncing = false;
          if (res && !res.offline && res.schedule) {
            state.directOffline = false;
            state.directDelayed = false;
            state.bridgeInfo.reachable = state.bridgeInfo.authenticated = true;
            applyUnlockedSchedule(res.schedule, null, null, true, {
              directGateway: true,
              offline: false,
              syncing: false,
              delayed: false,
              automatic: true,
            });
            updateDirectFreshness();
          } else if (res?.offline) {
            state.directOffline = true;
            state.directDelayed = Boolean(res.delayed);
            updateDirectFreshness();
          } else {
            updateDirectFreshness();
          }
        }).catch(async (err) => {
          if (generation !== state.unlockGeneration || !state.unlocked) return;
          state.directSyncing = false;
          if (isDirectAuthRejection(err)) {
            await directGateway.wipeLocal();
            await lockApp(false, err.message || "本机设备绑定已解除，请使用新的认领链接");
            return;
          }
          // Network timeout / offline / 5xx: keep cached schedule, never kick back.
          state.directOffline = true;
          state.directDelayed = navigator.onLine !== false;
          updateDirectFreshness();
        });
        return;
      }

      try {
        const res = await bgPromise;
        if (generation !== state.unlockGeneration || directLock()) return;
        applyUnlockedSchedule(res.schedule, null, null, false, {
          directGateway: true,
          offline: res.offline,
          delayed: Boolean(res.delayed),
        });
        return;
      } catch (err) {
        if (generation !== state.unlockGeneration) return;
        state.unlocking = false;
        if (isDirectAuthRejection(err)) {
          await directGateway.wipeLocal();
          renderUnlockScreen(err.message || "本机设备绑定已解除，请使用新的认领链接", unclaimedMode());
          return;
        }
        renderUnlockScreen(err?.message || "本机工作台离线且暂无本地缓存", "teacher");
        return;
      }
    }
    // A fresh Home Screen app has no owner key. Do not make it wait for
    // the encrypted offline snapshot, or bypass a remembered sign-in.
    if (standalone && !loadProxySession(LIVE_SESSION_KEY) && !await hasRememberedKey()) {
      renderUnlockScreen("", "pair");
      return;
    }
  }

  if (pagesGateway) {
    // v4.1.3 shared a single remembered owner key and live teacher cache across
    // both paths. A rollback must not silently sign a different user back in.
    clearProxySession("suyue-12f-live-session-v1", "suyue-12f-live-cache-v1");
    try { indexedDB.deleteDatabase("suyue-12f-auth"); } catch {}
    renderUnlockScreen("", "teacher");
    return;
  }
  if (workspace) {
    let session;
    try {session=JSON.parse(sessionStorage.getItem(tabSession));} catch {}
    if (session?.teacherUid && session?.token) {
      try {await loadTeacherWorkspace(session, {}, false);return;}
      catch (err) {
        if(err.code==="session_expired") sessionStorage.removeItem(tabSession);
        renderUnlockScreen(err.message,"teacher");
        return;
      }
    }
    // Until an explicit owner unlock, no teacher needs to fetch even an encrypted owner snapshot.
    let remembered=false;
    try {remembered=localStorage.getItem(resumeOwner)==="yes";} catch {}
    if (!remembered) {
      renderUnlockScreen("", "teacher");
      return;
    }
  }
  // 1. Attempt auto-unlock with remembered owner CryptoKey (seamless mobile reopen)
  const gen = ++state.unlockGeneration;
  let envelope = null;
  try {
    envelope = await loadStartupEnvelope();
    state.envelope = envelope;
  } catch {
    envelope = null;
  }

  if (gen !== state.unlockGeneration) return;
  if (envelope) {
    if (siteMode==="sample" && location.hostname==="127.0.0.1") {
      const key=await deriveAesKey("suyue-v4-sample",envelope);
      const schedule=await decryptSchedule(envelope,key);
      if(gen!==state.unlockGeneration)return;
      const hashRoute = parseUrlHashState().route;
      state.activeStage = !hashRoute ? "homework" : hashRoute === "schedule" || hashRoute === "timeline" ? null : hashRoute === "run" ? "workbench" : hashRoute;
      applyUnlockedSchedule(schedule,envelope,key);
      return;
    }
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
          renderUnlockScreen("发现新版本，正在更新，请重开页面", "owner");
          return;
        }
      }
    }
  }

  // 2. Attempt auto-resume saved teacher live session
  const savedLiveSession = siteMode ? null : loadProxySession(LIVE_SESSION_KEY);
  if (gen !== state.unlockGeneration) return;
  if (savedLiveSession) {
    const cached = loadProxyCache(LIVE_CACHE_KEY, savedLiveSession.teacherUid);
    if (cached?.schedule) {
      applyLiveTeacherWorkspace(savedLiveSession, cached, { preserveSelection: false });
      void refreshLiveTeacherSession({ silentToast: true });
      return;
    }
    try {
      await loadTeacherWorkspace(savedLiveSession, { proxyUrl: resolveProxyUrl(PROXY_URL_KEY) }, false);
      return;
    } catch (err) {
      if (gen !== state.unlockGeneration) return;
      clearProxySession(LIVE_SESSION_KEY, LIVE_CACHE_KEY);
      renderUnlockScreen(err?.code === "session_expired" ? "登录会话已过期，请重新登录" : "", "teacher");
      return;
    }
  }

  // 3. Default login screen: Teacher Workbench Account + Password (with quiet Owner Passphrase option)
  renderUnlockScreen("", siteMode && !workspace ? "owner" : unclaimedMode());
}

init();
