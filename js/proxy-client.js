/* suyue-shell-v3.0.0 */
// Stateless VisionESchool proxy client for teacher account + password live login.
// Security: NEVER stores plaintext passwords; stores only session token + profile.
// Supports both Official Edition (includeOccupancy: true) and Lite Edition (includeOccupancy: false).

export const DEFAULT_PROXY_URL = "https://suyue-12f-proxy.suyue-12f-lvfan.workers.dev";
const SESSION_MAX_AGE_MS = 6.5 * 24 * 3600_000;
const BJT_OFFSET_MS = 8 * 3600_000;
const ROOM_RE = /(?<![A-Z0-9])(A[1-6]|B(?:1[0-6]|[1-9])|C(?:2[0-4]|1[0-9]|[1-9])|D[1-9]|E[1-8])(?![A-Z0-9])/;
const SUBJECT_WHITELIST = [
  "进阶数学", "计算机科学", "计算机", "化学", "物理", "数学", "生物", "经济",
  "商务", "商业", "会计", "金融", "英语", "雅思", "托福", "文学", "历史",
  "地理", "政治", "哲学", "艺术", "音乐", "科学", "竞赛", "面试", "统计",
  "机械", "电子", "心理", "数据", "编程", "物理碗", "UKChO", "BPhO", "ESAT",
  "TMUA", "AMC", "CCC", "PAT", "MAT",
];
const LEVEL_TOKENS = ["AS", "A2", "IGCSE", "IG", "AL", "IB", "AP", "GCSE"];
const RECORDING_MARKERS = ["勿进班", "视频录制用", "录制占位"];
const CANCEL_KEYWORDS = ["取消", "停课", "作废", "已删", "已取消", "请假取消"];

export function resolveProxyUrl(storageKey = "suyue-12f-proxy-url-v1") {
  try {
    if (typeof location !== "undefined") {
      const q = new URLSearchParams(location.search).get("proxy");
      if (q && /^https?:\/\//i.test(q)) return q.replace(/\/+$/, "");
    }
  } catch { /* ignore */ }
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(storageKey);
      if (saved && /^https?:\/\//i.test(saved.trim())) return saved.trim().replace(/\/+$/, "");
    }
  } catch { /* ignore */ }
  return DEFAULT_PROXY_URL.replace(/\/+$/, "");
}

export function saveCustomProxyUrl(storageKey, url) {
  try {
    const clean = String(url || "").trim().replace(/\/+$/, "");
    if (!clean) localStorage.removeItem(storageKey);
    else if (/^https?:\/\//i.test(clean)) localStorage.setItem(storageKey, clean);
  } catch { /* ignore */ }
}

export function loadProxySession(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || !s.teacherUid || !s.portalToken || !s.contracts) return null;
    if (Date.now() - (s.savedAt || 0) > SESSION_MAX_AGE_MS) {
      localStorage.removeItem(storageKey);
      return null;
    }
    // Strip any accidental secret fields if ever present
    const { teacherUid, teacherName, portalToken, contracts, savedAt } = s;
    return { teacherUid, teacherName: teacherName || teacherUid, portalToken, contracts, savedAt };
  } catch {
    return null;
  }
}

export function saveProxySession(storageKey, session) {
  try {
    const safe = {
      teacherUid: String(session.teacherUid || ""),
      teacherName: String(session.teacherName || session.teacherUid || ""),
      portalToken: String(session.portalToken || ""),
      contracts: session.contracts && typeof session.contracts === "object" ? { ...session.contracts } : {},
      savedAt: Number(session.savedAt || Date.now()),
    };
    localStorage.setItem(storageKey, JSON.stringify(safe));
  } catch { /* ignore */ }
}

export function clearProxySession(storageKey, cacheKey = "") {
  try {
    localStorage.removeItem(storageKey);
    if (cacheKey) localStorage.removeItem(cacheKey);
  } catch { /* ignore */ }
}

export function loadProxyCache(cacheKey, teacherUid) {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || c.teacherUid !== teacherUid || !c.schedule) return null;
    return c;
  } catch {
    return null;
  }
}

export function saveProxyCache(cacheKey, teacherUid, payload) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify({
      teacherUid,
      schedule: payload.schedule,
      workbench: payload.workbench || null,
      cachedAt: Date.now(),
    }));
  } catch { /* ignore */ }
}

function getBjtParts(nowMs = Date.now()) {
  const d = new Date(nowMs + BJT_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return {
    year,
    month,
    day,
    ymd: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    hhmm: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`,
  };
}

function addDaysYmd(ymd, delta) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function buildThreeMonthWindow(todayYmd = getBjtParts().ymd) {
  const [y, m] = todayYmd.split("-").map(Number);
  const startDt = new Date(Date.UTC(y, m - 2, 1));
  const endDt = new Date(Date.UTC(y, m + 1, 0));
  const start = `${String(startDt.getUTCFullYear()).padStart(4, "0")}-${String(startDt.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const end = `${String(endDt.getUTCFullYear()).padStart(4, "0")}-${String(endDt.getUTCMonth() + 1).padStart(2, "0")}-${String(endDt.getUTCDate()).padStart(2, "0")}`;
  const startMs = Date.parse(`${start}T00:00:00+08:00`);
  const endNext = addDaysYmd(end, 1);
  const endMs = Date.parse(`${endNext}T00:00:00+08:00`);
  return {
    start,
    end,
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(endMs).toISOString(),
    startMs,
    endMs,
  };
}

export function isCancelledOrInactiveRow(row) {
  if (!row || typeof row !== "object") return true;
  if (Number(row.isAvailable) === 1) return true;
  for (const flag of ["isCancel", "cancelFlag", "isDelete", "delFlag", "isDeleted"]) {
    const v = row[flag];
    if (v === true || Number(v) === 1 || String(v || "").toLowerCase() === "true") return true;
  }
  const ls = row.lessonStatus;
  if (ls !== null && ls !== undefined && ls !== "") {
    const n = Number(ls);
    if (Number.isFinite(n) && ![0, 1, 2].includes(n)) return true;
  }
  const title = `${row.lessonStatusTitle || ""} ${row.statusTitle || ""}`;
  if (CANCEL_KEYWORDS.some((kw) => title.includes(kw))) return true;
  return false;
}

function parseHours(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 9999) return null;
  return Number.isInteger(n) ? n : Math.round(n * 100) / 100;
}

function extractRoomId(raw, { strict12f = false } = {}) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const m = raw.toUpperCase().match(ROOM_RE);
  if (m) return m[1];
  return strict12f ? null : raw.trim().slice(0, 24);
}

function extractMode(row) {
  const n = Number(row.lessonTeachType);
  if (n === 1) return "online";
  if (n === 2) return "offline";
  if (n === 3) return "omo";
  const t = String(row.lessonTeachTypeTitle || "").toUpperCase();
  if (t.includes("OMO")) return "omo";
  if (t.includes("线上")) return "online";
  if (t.includes("线下")) return "offline";
  return null;
}

function extractCourseShort(courseName, className) {
  const text = `${courseName || ""} ${className || ""}`;
  const subj = SUBJECT_WHITELIST.find((s) => text.includes(s)) || "课程";
  const lvl = LEVEL_TOKENS.find((t) => new RegExp(`(?<![A-Za-z0-9])${t}(?![A-Za-z0-9])`, "i").test(text));
  const out = lvl ? `${lvl}${subj}` : subj;
  return out.length <= 16 ? out : subj;
}

function contractKeyForPath(path) {
  if (path.includes("/workbench/feedback-detail")) {
    return "va.study.service.appraise";
  }
  if (
    path.includes("/students") ||
    path.includes("/workbench/homework") ||
    path.includes("/workbench/mock")
  ) {
    return "va.study.service.homework";
  }
  if (path.includes("/classroom")) return "va.biz.service.education";
  return "va.study.service.course";
}

export async function proxyPost(path, body, session = null, { proxyUrl = DEFAULT_PROXY_URL, timeoutMs = 18000, fetcher = fetch } = {}) {
  const base = String(proxyUrl || DEFAULT_PROXY_URL).replace(/\/+$/, "");
  if (!base) throw new Error("proxy_unconfigured");
  const headers = { "Content-Type": "application/json;charset=UTF-8" };
  if (session) {
    headers["X-Portal-Token"] = session.portalToken;
    const key = contractKeyForPath(path);
    headers.Authorization = `JWT ${session.contracts?.[key] || ""}`;
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetcher(`${base}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined,
      cache: "no-store",
      credentials: "omit",
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("request_timeout");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readPage(response) {
  const raw = response?.data;
  if (!response?.ok || raw?.success === false ||
      (raw?.code != null && !["success", "0", "200"].includes(String(raw.code)))) return null;
  const value = raw?.data;
  const list = value?.records ?? value?.dataList ?? value?.list ?? value;
  return Array.isArray(list) ? list : null;
}

async function runPool(items, limit, worker) {
  let idx = 0;
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await worker(cur);
    }
  }));
}

function cleanHours(v) {
  const n = Math.max(0, Number(v) || 0);
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? r : r;
}

function subHours(a, b) {
  return cleanHours(Math.max(0, Math.round((Number(a) - Number(b)) * 100) / 100));
}

function addHours(a, b) {
  return cleanHours(Math.round((Number(a) + Number(b)) * 100) / 100);
}

function isPiecewiseOrder(rawTotal, durHours, distinctClassCount) {
  if (rawTotal === null || rawTotal === undefined || durHours <= 0) return false;
  if (rawTotal <= durHours + 1e-6) return true;
  if (distinctClassCount >= 2 && rawTotal <= durHours * 2 + 1e-6) return true;
  return false;
}

const lessonMetaMap = new WeakMap();

export function reconcileRealScheduleHours(schedule, {
  studentScheduledCourses = null,
  teacherUid = "",
  nowMs = Date.now(),
} = {}) {
  const lessons = Array.isArray(schedule?.lessons) ? schedule.lessons : [];
  const existingStudentsById = new Map((schedule?.students || []).map((s) => [s.id, s]));
  const tid = String(teacherUid || "").trim();

  // Build authoritative map (studentUid::courseUid -> { total, consumed, remaining })
  const scMap = new Map();
  if (studentScheduledCourses && typeof studentScheduledCourses === "object") {
    for (const [sidRaw, entry] of Object.entries(studentScheduledCourses)) {
      const sid = String(sidRaw || "").trim();
      if (!sid) continue;
      const rows = Array.isArray(entry) ? entry : (entry?.ok && Array.isArray(entry.rows) ? entry.rows : null);
      if (!rows) continue;
      for (const r of rows) {
        if (!r || typeof r !== "object") continue;
        const rTid = String(r.teacherUid || "").trim();
        if (tid && rTid && rTid !== tid) continue;
        const cuid = String(r.courseUid || "").trim();
        if (!cuid) continue;
        const tot = parseHours(r.totalCsHour);
        const consumed = parseHours(r.scheduledConsumeCsHour);
        let notConsumed = parseHours(r.scheduledNotConsumeCsHour);
        if (tot === null || tot <= 0) continue;
        if (notConsumed === null) notConsumed = subHours(tot, consumed ?? 0);
        const consVal = consumed ?? subHours(tot, notConsumed);
        const key = `${sid}::${cuid}`;
        const prev = scMap.get(key);
        if (!prev) {
          scMap.set(key, {
            total: cleanHours(tot),
            consumed: cleanHours(consVal),
            remaining: cleanHours(notConsumed),
          });
        } else {
          prev.total = addHours(prev.total, tot);
          prev.consumed = addHours(prev.consumed, consVal);
          prev.remaining = addHours(prev.remaining, notConsumed);
        }
      }
    }
  }

  const byStudentCourse = new Map();
  const studentCourseUids = new Map();
  const metaOf = (l) => {
    const m = lessonMetaMap.get(l);
    if (m) return m;
    const dur = Math.round(((l.endMs || 0) - (l.startMs || 0)) / 3600000 * 10000) / 10000;
    return {
      courseUid: "",
      lessonStatus: null,
      durationHours: dur,
      rawHoursArranged: parseHours(l.hoursArranged),
      rawHoursTotal: parseHours(l.hoursTotal),
    };
  };

  for (const l of lessons) {
    const m = metaOf(l);
    const ckey = m.courseUid ? `uid:${m.courseUid}` : `short:${l.courseShort}:${l.isGroup ? "g" : "s"}`;
    for (const sid of l.studentIds || []) {
      const k = `${sid}||${ckey}`;
      if (!byStudentCourse.has(k)) byStudentCourse.set(k, { sid, ckey, courseUid: m.courseUid, seq: [] });
      byStudentCourse.get(k).seq.push(l);
      if (m.courseUid) {
        if (!studentCourseUids.has(sid)) studentCourseUids.set(sid, new Set());
        studentCourseUids.get(sid).add(m.courseUid);
      }
    }
  }

  const perStudentLesson = new Map();
  for (const { sid, courseUid, seq } of byStudentCourse.values()) {
    seq.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.lessonUid.localeCompare(b.lessonUid));
    const distinctClasses = new Set(seq.filter((l) => metaOf(l).rawHoursTotal !== null).map((l) => l.classUid)).size;
    const sc = courseUid ? scMap.get(`${sid}::${courseUid}`) : null;

    if (sc && sc.total > 0) {
      const tot = sc.total;
      const remNow = Math.min(tot, sc.remaining);
      const consumedSeq = [];
      const unconsumedSeq = [];
      for (const l of seq) {
        const m = metaOf(l);
        const isDone = m.lessonStatus !== null ? m.lessonStatus === 2 : l.endMs <= nowMs;
        if (isDone) consumedSeq.push(l);
        else unconsumedSeq.push(l);
      }
      let cumU = 0;
      for (const l of unconsumedSeq) {
        const m = metaOf(l);
        cumU = Math.round((cumU + m.durationHours) * 10000) / 10000;
        const rem = subHours(remNow, cumU);
        const arr = subHours(tot, rem);
        const piecewise = isPiecewiseOrder(m.rawHoursTotal, m.durationHours, distinctClasses);
        const isFinal = Boolean(tot > 0 && rem === 0 && tot > m.durationHours + 1e-6 && !piecewise);
        perStudentLesson.set(`${sid}::${l.lessonUid}`, {
          hoursTotal: tot,
          hoursArranged: arr,
          hoursRemaining: rem,
          isFinal,
        });
      }
      let cumC = 0;
      for (let i = consumedSeq.length - 1; i >= 0; i--) {
        const l = consumedSeq[i];
        const m = metaOf(l);
        const rem = cleanHours(Math.min(tot, remNow + cumC));
        const arr = subHours(tot, rem);
        const piecewise = isPiecewiseOrder(m.rawHoursTotal, m.durationHours, distinctClasses);
        const isFinal = Boolean(tot > 0 && rem === 0 && tot > m.durationHours + 1e-6 && !piecewise);
        perStudentLesson.set(`${sid}::${l.lessonUid}`, {
          hoursTotal: tot,
          hoursArranged: arr,
          hoursRemaining: rem,
          isFinal,
        });
        cumC = Math.round((cumC + m.durationHours) * 10000) / 10000;
      }
      continue;
    }

    const maxTotByClass = new Map();
    for (const l of seq) {
      const rt = metaOf(l).rawHoursTotal;
      if (rt !== null && rt > (maxTotByClass.get(l.classUid) ?? -1)) {
        maxTotByClass.set(l.classUid, rt);
      }
    }
    for (let i = 0; i < seq.length; i++) {
      const l = seq[i];
      const m = metaOf(l);
      if (m.rawHoursTotal === null || m.rawHoursArranged === null) continue;
      const rawRem = subHours(m.rawHoursTotal, m.rawHoursArranged);
      const laterOtherCids = new Set();
      let extraFuture = 0;
      for (let j = i + 1; j < seq.length; j++) {
        const other = seq[j];
        if (other.classUid !== l.classUid && metaOf(other).rawHoursTotal !== null) {
          laterOtherCids.add(other.classUid);
          extraFuture = Math.round((extraFuture + metaOf(other).durationHours) * 10000) / 10000;
        }
      }
      let tot = m.rawHoursTotal;
      let rem = rawRem;
      if (extraFuture > 0) {
        let otherTot = 0;
        for (const cid of laterOtherCids) otherTot += maxTotByClass.get(cid) ?? 0;
        tot = addHours(m.rawHoursTotal, otherTot);
        rem = cleanHours(Math.min(tot, rawRem + extraFuture));
      }
      const arr = subHours(tot, rem);
      const piecewise = isPiecewiseOrder(m.rawHoursTotal, m.durationHours, distinctClasses);
      const isFinal = Boolean(tot > 0 && rem === 0 && tot > m.durationHours + 1e-6 && !piecewise);
      perStudentLesson.set(`${sid}::${l.lessonUid}`, {
        hoursTotal: tot,
        hoursArranged: arr,
        hoursRemaining: rem,
        isFinal,
      });
    }
  }

  const studentTimeline = new Map();
  for (const l of lessons) {
    for (const sid of l.studentIds || []) {
      const rec = perStudentLesson.get(`${sid}::${l.lessonUid}`);
      if (rec) {
        if (!studentTimeline.has(sid)) studentTimeline.set(sid, []);
        studentTimeline.get(sid).push({ startMs: l.startMs, rec });
      }
    }
  }
  const snapshotAsOf = (sid, tsMs) => {
    const tl = studentTimeline.get(sid);
    if (!tl || !tl.length) return null;
    let chosen = null;
    for (const item of tl) {
      if (item.startMs <= tsMs) chosen = item.rec;
      else break;
    }
    return chosen || tl[0].rec;
  };

  for (const l of lessons) {
    const m = metaOf(l);
    if (!l.isGroup && l.studentIds.length === 1) {
      const rec = perStudentLesson.get(`${l.studentIds[0]}::${l.lessonUid}`);
      if (rec) {
        l.hoursTotal = rec.hoursTotal;
        l.hoursArranged = rec.hoursArranged;
        l.hoursRemaining = rec.hoursRemaining;
        l.isFinalLesson = rec.isFinal;
      }
      l.studentAlerts = [];
    } else if (l.isGroup) {
      if (m.rawHoursTotal !== null && m.rawHoursArranged !== null) {
        const rem = subHours(m.rawHoursTotal, m.rawHoursArranged);
        l.hoursTotal = m.rawHoursTotal;
        l.hoursArranged = m.rawHoursArranged;
        l.hoursRemaining = rem;
        l.isFinalLesson = Boolean(m.rawHoursTotal > 0 && rem === 0 && m.rawHoursTotal > m.durationHours + 1e-6);
      }
      const alerts = [];
      for (const sid of l.studentIds || []) {
        const rec = perStudentLesson.get(`${sid}::${l.lessonUid}`) || snapshotAsOf(sid, l.startMs);
        const rem = rec ? rec.hoursRemaining : null;
        const isFinal = Boolean(rec?.isFinal);
        if (isFinal || (rem !== null && rem <= 2)) {
          alerts.push({ studentId: sid, hoursRemaining: rem, isFinalLesson: isFinal });
        }
      }
      l.studentAlerts = alerts;
    } else {
      l.studentAlerts = [];
    }
  }

  for (const stu of schedule.students || []) {
    const cuids = [...(studentCourseUids.get(stu.id) || [])];
    const matched = cuids.map((cid) => scMap.get(`${stu.id}::${cid}`)).filter(Boolean);
    if (matched.length > 0) {
      const tot = cleanHours(matched.reduce((a, x) => a + x.total, 0));
      const rem = cleanHours(Math.min(tot, matched.reduce((a, x) => a + x.remaining, 0)));
      const anyRealFinal = lessons.some(
        (l) => l.studentIds.includes(stu.id) && perStudentLesson.get(`${stu.id}::${l.lessonUid}`)?.isFinal
      );
      stu.hoursTotal = tot;
      stu.hoursRemaining = rem;
      stu.hoursArranged = subHours(tot, rem);
      stu.isFinalWarning = Boolean(tot > 0 && rem === 0 && anyRealFinal);
    } else {
      const snap = snapshotAsOf(stu.id, nowMs);
      if (snap) {
        stu.hoursTotal = snap.hoursTotal;
        stu.hoursRemaining = snap.hoursRemaining;
        stu.hoursArranged = snap.hoursArranged;
        stu.isFinalWarning = Boolean(snap.isFinal);
      } else if (existingStudentsById.has(stu.id)) {
        stu.isFinalWarning = false;
      }
    }
  }

  return schedule;
}

export function buildScheduleFromTimetableList(list, win, todayYmd = getBjtParts().ymd, { strict12fRoom = false } = {}) {
  const seen = new Set();
  const lessons = [];
  const studentsMap = new Map();

  for (const r of Array.isArray(list) ? list : []) {
    if (!r || typeof r !== "object") continue;
    if (isCancelledOrInactiveRow(r)) continue;
    const cn = String(r.className || "").trim();
    if (!cn || RECORDING_MARKERS.some((m) => cn.includes(m))) continue;
    const lessonUid = String(r.lessonUid || "").trim();
    const classUid = String(r.classUid || "").trim();
    if (!lessonUid || !classUid || seen.has(lessonUid)) continue;
    const startMs = Number(r.startTime);
    const endMs = Number(r.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    if (startMs < win.startMs || startMs >= win.endMs) continue;
    const mode = extractMode(r);
    if (!mode) continue;

    const sp = getBjtParts(startMs);
    const ep = getBjtParts(endMs);
    if (sp.ymd !== ep.ymd) continue;

    const rawRoom = mode === "online" ? null : String(r.classroomName || "").trim() || null;
    const roomId = rawRoom ? extractRoomId(rawRoom, { strict12f: strict12fRoom }) : null;
    const isGroup = /1v[2-9]/.test(cn);
    const durHours = Math.round((endMs - startMs) / 3600000 * 10000) / 10000;

    const hoursArranged = parseHours(r.arrangeClassHourNum);
    const hoursTotal = parseHours(r.totalClassHourNum);
    let hoursRemaining = null;
    if (hoursArranged !== null && hoursTotal !== null) {
      hoursRemaining = subHours(hoursTotal, hoursArranged);
    }
    const isFinalLesson = Boolean(
      hoursTotal !== null && hoursTotal > 0 && hoursRemaining === 0 && hoursTotal > durHours + 1e-6
    );

    // Fallback synthetic student entry until /course/students enriches exact UIDs
    const fallbackStuId = `cls:${classUid}`;
    const cleanStuName = cn.split(/[-–—_\s(（]/)[0].trim() || cn;
    if (!isGroup && !studentsMap.has(fallbackStuId)) {
      studentsMap.set(fallbackStuId, {
        id: fallbackStuId,
        name: cleanStuName,
        shortName: cleanStuName,
        hoursArranged: hoursArranged ?? null,
        hoursTotal: hoursTotal ?? null,
        hoursRemaining: hoursRemaining ?? null,
        isFinalWarning: isFinalLesson,
      });
    }

    seen.add(lessonUid);
    const lessonObj = {
      lessonUid,
      classUid,
      date: sp.ymd,
      startTime: sp.hhmm,
      endTime: ep.hhmm,
      startMs,
      endMs,
      roomId,
      rawRoomName: rawRoom,
      mode,
      displayName: isGroup ? cn : cleanStuName,
      courseShort: extractCourseShort(r.courseName, cn),
      studentIds: isGroup ? [] : [fallbackStuId],
      isGroup,
      hoursArranged: hoursArranged ?? null,
      hoursTotal: hoursTotal ?? null,
      hoursRemaining: hoursRemaining ?? null,
      isFinalLesson,
      studentAlerts: [],
      lastTopic: null,
      signals: { submitted: null, pendingMark: false, pendingFeedback: false, pendingMock: false },
    };
    const lsRaw = r.lessonStatus;
    const lsNum = lsRaw !== null && lsRaw !== undefined && lsRaw !== "" && Number.isFinite(Number(lsRaw))
      ? Number(lsRaw) : null;
    lessonMetaMap.set(lessonObj, {
      courseUid: String(r.courseUid || "").trim(),
      lessonStatus: lsNum,
      durationHours: durHours,
      rawHoursArranged: hoursArranged,
      rawHoursTotal: hoursTotal,
    });
    lessons.push(lessonObj);
  }

  lessons.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.lessonUid.localeCompare(b.lessonUid));

  const windowDays = [];
  const wdLabels = ["日", "一", "二", "三", "四", "五", "六"];
  let cur = win.start;
  while (cur <= win.end) {
    const [y, m, d] = cur.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    windowDays.push({ date: cur, weekday: wd === 0 ? 7 : wd, label: wdLabels[wd] });
    cur = addDaysYmd(cur, 1);
  }

  const schedule = {
    version: 1,
    generatedAt: `${todayYmd}T${getBjtParts().hhmm}:00+08:00`,
    timezone: "Asia/Shanghai",
    windowDays,
    students: [...studentsMap.values()],
    lessons,
  };
  return reconcileRealScheduleHours(schedule, { nowMs: Date.parse(`${todayYmd}T12:00:00+08:00`) });
}

export function normalizeClassroomOccupancy(roomsRaw, schedulesRaw, windowDatesSet) {
  const uidToRoom = new Map();
  const activeRooms = new Set();
  const labNotes = {};
  for (const r of roomsRaw || []) {
    if (!r || Number(r.status) !== 1) continue;
    const name = String(r.classroomName || "").trim();
    const uid = String(r.classroomUid || "").trim();
    const rid = extractRoomId(name, { strict12f: true });
    if (!rid || !uid) continue;
    uidToRoom.set(uid, rid);
    activeRooms.add(rid);
    if (name.includes("实验室")) {
      const idx = name.indexOf("实验室");
      labNotes[rid] = name.slice(Math.max(0, idx - 2), idx + 3).trim().slice(0, 24) || "实验室";
    }
  }
  if (!activeRooms.size) return null;
  const slots = {};
  for (const rec of schedulesRaw || []) {
    if (!rec) continue;
    const uid = String(rec.classroomUid || "").trim();
    const rid = uidToRoom.get(uid) || extractRoomId(String(rec.classroomName || ""), { strict12f: true });
    if (!rid || !activeRooms.has(rid)) continue;
    for (const dayItem of rec.scheduleDateList || []) {
      const d = String(dayItem?.scheduleDate || "").slice(0, 10);
      if (!windowDatesSet.has(d)) continue;
      if (!slots[d]) slots[d] = {};
      if (!slots[d][rid]) slots[d][rid] = [];
      for (const s of dayItem?.scheduleList || []) {
        const st = String(s?.startTime || "").slice(11, 16);
        const et = String(s?.endTime || "").slice(11, 16);
        if (!/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(et) || st >= et) continue;
        const kind = Number.isFinite(Number(s?.type)) ? Number(s.type) : 0;
        if (!slots[d][rid].some((x) => x[0] === st && x[1] === et && x[2] === kind)) {
          slots[d][rid].push([st, et, kind]);
        }
      }
      slots[d][rid].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    }
  }
  return {
    source: "visioneschool",
    campus: "苏悦校区 12F",
    activeRooms: [...activeRooms].sort(),
    labNotes,
    slots,
  };
}

function fmtEpochYmd(val, fallback) {
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val)) return val.slice(0, 10);
  const n = Number(val);
  if (Number.isFinite(n) && n > 1e11) return getBjtParts(n).ymd;
  return fallback;
}

function shortClassStudentName(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return s.split(/[-–—_\s(（]/)[0].trim() || s;
}

function isSubmittedMockReport(row) {
  if (!row || typeof row !== "object") return false;
  const title = String(row.reportSubmitStatusTitle || "").trim();
  const statusNum = Number(row.reportSubmitStatus);
  if (title.includes("正常提交") || title.includes("已提交")) return true;
  if (title.includes("待") || title.includes("未")) return false;
  return statusNum === 1 || statusNum === 3;
}

export function buildWorkbenchFromLiveResponses({
  schedule,
  feedbacks = [],
  homeworks = [],
  preCorrectHomework = [],
  preCorrectMocks = [],
  mockExams = [],
  mockReports = [],
  mockWait = [],
  nowYmd = getBjtParts().ymd,
  nowHhmm = getBjtParts().hhmm,
}) {
  const stuById = new Map((schedule?.students || []).map((s) => [s.id, s.name]));
  const lessonByUid = new Map((schedule?.lessons || []).map((l) => [l.lessonUid, l]));
  const classStudentsByClassUid = new Map();
  for (const l of schedule?.lessons || []) {
    if (!l.classUid) continue;
    const names = (l.studentIds || []).map(id => stuById.get(id)).filter(Boolean);
    if (names.length && !classStudentsByClassUid.has(l.classUid)) {
      classStudentsByClassUid.set(l.classUid, names.join("、"));
    }
  }

  const pendingFb = [];
  const completedFb = [];
  const fbPendingLessonUids = new Set();
  const seenCompletedFb = new Set();

  for (const r of feedbacks || []) {
    if (!r || typeof r !== "object") continue;
    const cname = String(r.className || "").trim();
    if (cname && RECORDING_MARKERS.some(m => cname.includes(m))) continue;
    if (r.delFeedback !== undefined && r.delFeedback !== null && Number(r.delFeedback) === 0) continue;
    const fbType = Number(r.feedbackType);
    const isPending = fbType === 4;
    const isSubmitted = fbType === 1 || fbType === 2 || fbType === 3;
    const luid = String(r.lessonUid || "");
    const lesson = lessonByUid.get(luid);
    const sname = String(r.studentName || stuById.get(String(r.studentUid || "")) || lesson?.displayName || "").trim();
    if (!sname) continue;
    const dateStr = lesson?.date || fmtEpochYmd(r.startTime, nowYmd);
    const timeStr = lesson ? `${lesson.startTime}–${lesson.endTime}` : "";
    const fbId = r.feedbackId != null && String(r.feedbackId).trim() ? String(r.feedbackId).trim() : "";
    const ctNum = Number(r.classType);
    const ctLabel = ctNum === 1 ? "1v1" : ctNum === 3 ? "小班(1v3)" : ctNum === 4 ? "班课" : (lesson?.isGroup ? "班课" : "1v1");
    const item = {
      key: `fb:${fbId || luid || `${dateStr}:${sname}`}`,
      feedbackId: fbId,
      lessonUid: luid,
      studentUid: String(r.studentUid || "").trim(),
      classTypeCode: Number.isFinite(ctNum) ? ctNum : (lesson?.isGroup ? 4 : 1),
      className: cname,
      date: dateStr,
      time: timeStr,
      student: sname,
      classType: ctLabel,
      course: String(r.courseName || lesson?.courseShort || "课程"),
      hasWhiteboard: false,
      status: isPending ? "待提交" : "已提交",
    };
    if (isPending) {
      if (luid) fbPendingLessonUids.add(luid);
      if (!pendingFb.some((x) => x.key === item.key)) pendingFb.push(item);
    } else if (isSubmitted) {
      const dedupKey = fbId || `${dateStr}:${sname}:${luid}`;
      if (!seenCompletedFb.has(dedupKey)) {
        seenCompletedFb.add(dedupKey);
        completedFb.push(item);
      }
    }
  }
  completedFb.sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.time || "").localeCompare(a.time || ""));

  const assignedLessonUids = new Set();
  const hwPublished = [];
  const seenHwUids = new Set();
  for (const h of homeworks || []) {
    if (!h || typeof h !== "object") continue;
    const cname = String(h.className || "").trim();
    if (cname && RECORDING_MARKERS.some(m => cname.includes(m))) continue;
    if (h.lessonUid) assignedLessonUids.add(String(h.lessonUid));
    const hwUid = String(h.homeworkUid || "").trim();
    if (!hwUid || seenHwUids.has(hwUid)) continue;
    seenHwUids.add(hwUid);
    const lesson = h.lessonUid ? lessonByUid.get(String(h.lessonUid)) : null;
    const studentLabel =
      (lesson ? (lesson.studentIds.map(id => stuById.get(id)).filter(Boolean).join("、") || lesson.displayName) : "") ||
      classStudentsByClassUid.get(String(h.classUid || "")) ||
      shortClassStudentName(cname) ||
      "班级作业";
    const dateStr = lesson?.date || fmtEpochYmd(h.publishTime || h.createTime || h.startTime, nowYmd);
    const title = String(h.volName || h.homeworkName || "课后作业").trim();
    hwPublished.push({
      key: `hwp:${hwUid}`,
      homeworkUid: hwUid,
      lessonUid: String(h.lessonUid || ""),
      classUid: String(h.classUid || ""),
      className: cname,
      student: studentLabel,
      name: title,
      volName: title,
      course: String(h.courseName || lesson?.courseShort || ""),
      date: dateStr,
      bizType: Number(h.bizType || 1),
      quizCount: Number(h.quizCount || 0),
      totalScore: parseHours(h.totalScore),
      studentCount: Number(h.studentCount || 0),
      submittedCount: Number(h.submittedCount || 0),
      examPaperFile: h.examPaperFile || null,
      examPaperFileList: Array.isArray(h.examPaperFileList) ? h.examPaperFileList : null,
      fileDTOS: Array.isArray(h.fileDTOS) ? h.fileDTOS : null,
    });
  }
  hwPublished.sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.homeworkUid.localeCompare(a.homeworkUid));

  const hwToAssign = [];
  for (const l of schedule?.lessons || []) {
    if (fbPendingLessonUids.has(l.lessonUid)) {
      l.signals.pendingFeedback = true;
    }
    if (l.date === nowYmd && l.endTime <= nowHhmm && !assignedLessonUids.has(l.lessonUid)) {
      const names = l.studentIds.map((id) => stuById.get(id)).filter(Boolean).join("、") || l.displayName;
      hwToAssign.push({
        key: `hwa:${l.lessonUid}`,
        lessonUid: l.lessonUid,
        date: l.date,
        time: `${l.startTime}–${l.endTime}`,
        student: names,
        classType: l.isGroup ? "班课" : "1v1",
        course: l.courseShort,
        hasWhiteboard: false,
      });
    }
  }

  const hwToGrade = [];
  const pendingMarkStudentNames = new Set();
  for (let i = 0; i < (preCorrectHomework || []).length; i++) {
    const row = preCorrectHomework[i];
    if (!row) continue;
    let sname = String(row.studentName || stuById.get(String(row.studentUid || "")) || "").trim();
    if (!sname && Array.isArray(row.studentList)) {
      sname = row.studentList.map((s) => s?.studentName).filter(Boolean).join("、");
    }
    if (!sname) continue;
    pendingMarkStudentNames.add(sname);
    const hwUid = String(row.homeworkUid || "").trim();
    const matchedPub = hwUid ? hwPublished.find(x => x.homeworkUid === hwUid) : null;
    hwToGrade.push({
      key: `hwg:${hwUid || i}:${sname}`,
      homeworkUid: hwUid,
      bizType: matchedPub?.bizType ?? Number(row.bizType || 1),
      totalScore: matchedPub?.totalScore ?? parseHours(row.totalScore),
      examPaperFile: matchedPub?.examPaperFile ?? row.examPaperFile ?? null,
      examPaperFileList: matchedPub?.examPaperFileList ?? row.examPaperFileList ?? null,
      fileDTOS: matchedPub?.fileDTOS ?? row.fileDTOS ?? null,
      date: fmtEpochYmd(row.submitTime || row.startTime, nowYmd),
      student: sname,
      classType: "课后作业",
      name: String(row.volName || row.homeworkName || row.name || matchedPub?.name || "待批改学生答卷").slice(0, 60),
    });
  }

  const mkToGrade = [];
  const pendingMockStudentNames = new Set();
  for (let i = 0; i < (preCorrectMocks || []).length; i++) {
    const row = preCorrectMocks[i];
    if (!row) continue;
    let sname = String(row.studentName || stuById.get(String(row.studentUid || "")) || "").trim();
    if (!sname && Array.isArray(row.studentList)) {
      sname = row.studentList.map((s) => s?.studentName).filter(Boolean).join("、");
    }
    if (!sname) continue;
    pendingMockStudentNames.add(sname);
    mkToGrade.push({
      key: `mkg:${row.mockUid || row.mockExamUid || i}:${sname}`,
      mockUid: String(row.mockUid || row.mockExamUid || "").trim(),
      date: fmtEpochYmd(row.submitTime, nowYmd),
      student: sname,
      name: String(row.volName || row.name || "待批改阶段模考").slice(0, 60),
      examHour: row.examHour || "",
    });
  }

  const mkToReport = [];
  const reportsByMockUid = new Map();
  const normalizedReports = [];
  for (let i = 0; i < (mockReports || []).length; i++) {
    const row = mockReports[i];
    if (!row) continue;
    const submitted = isSubmittedMockReport(row);
    const sname = String(row.studentName || stuById.get(String(row.studentUid || "")) || "").trim();
    if (!sname) continue;
    const score = Number(row.score);
    const total = Number(row.totalScore);
    const scoreText = Number.isFinite(score) && Number.isFinite(total) && total > 0
      ? `${score}/${total} (${Math.round((score / total) * 100)}%)`
      : "";
    const muid = String(row.mockUid || "").trim();
    const repObj = {
      uid: String(row.uid || "").trim(),
      mockUid: muid,
      studentUid: String(row.studentUid || "").trim(),
      student: sname,
      name: String(row.volName || row.name || "阶段模考报告").slice(0, 60),
      date: fmtEpochYmd(row.studentSubmitTime || row.submitTime, nowYmd),
      score: Number.isFinite(score) ? score : null,
      totalScore: Number.isFinite(total) && total > 0 ? total : null,
      scoreText,
      examHour: row.examHour || "",
      bizType: Number(row.bizType || 1),
      submitted,
      reportSubmitStatus: Number(row.reportSubmitStatus ?? (submitted ? 1 : 0)),
      reportSubmitStatusTitle: String(row.reportSubmitStatusTitle || (submitted ? "已提交" : "待填写")),
    };
    normalizedReports.push(repObj);
    if (muid) {
      if (!reportsByMockUid.has(muid)) reportsByMockUid.set(muid, []);
      reportsByMockUid.get(muid).push(repObj);
    }
    if (!submitted) {
      pendingMockStudentNames.add(sname);
      mkToReport.push({
        key: `mkr:${muid || i}:${sname}`,
        reportUid: repObj.uid,
        mockUid: muid,
        studentUid: repObj.studentUid,
        date: repObj.date,
        student: sname,
        name: repObj.name,
        scoreText,
        examHour: repObj.examHour,
        bizType: repObj.bizType,
      });
    }
  }

  // Merge published mock exams (listTeacherMockExam) with mock reports
  const mkPublished = [];
  const seenMockUids = new Set();
  for (const m of mockExams || []) {
    if (!m || typeof m !== "object") continue;
    const muid = String(m.uid || m.mockExamUid || "").trim();
    if (!muid || seenMockUids.has(muid)) continue;
    seenMockUids.add(muid);
    const reps = reportsByMockUid.get(muid) || [];
    const submittedRep = reps.find(r => r.submitted) || null;
    const classList = Array.isArray(m.classNameList) ? m.classNameList : [];
    const stuFromClass = classList.map(shortClassStudentName).filter(Boolean).join("、");
    const studentLabel = reps.map(r => r.student).filter(Boolean).join("、") || stuFromClass || "阶段模考";
    const dateStr = fmtEpochYmd(m.publishTime || submittedRep?.date || reps[0]?.date, nowYmd);
    mkPublished.push({
      key: `mkp:${muid}`,
      mockUid: muid,
      name: String(m.name || m.volName || "阶段模考").trim(),
      volName: String(m.volName || m.name || "阶段模考").trim(),
      student: studentLabel,
      className: classList[0] || "",
      date: dateStr,
      bizType: Number(m.bizType || 1),
      quizCount: Number(m.quizCount || 0),
      totalScore: parseHours(m.totalScore),
      examHour: Number(m.examHour || 0) || null,
      submittedCount: Number(m.submittedCount || 0),
      studentCount: Number(m.studentCount || 0),
      examPaperFile: m.examPaperFile || null,
      examPaperFileList: Array.isArray(m.examPaperFileList) ? m.examPaperFileList : null,
      fileDTOS: Array.isArray(m.fileDTOS) ? m.fileDTOS : null,
      reportUid: submittedRep?.uid || "",
      studentUid: submittedRep?.studentUid || "",
      scoreText: submittedRep?.scoreText || reps[0]?.scoreText || "",
      reportStatus: submittedRep ? "已提交" : reps.length ? "待填写" : "",
      reports: reps,
    });
  }
  for (const rep of normalizedReports) {
    if (rep.mockUid && seenMockUids.has(rep.mockUid)) continue;
    if (rep.mockUid) seenMockUids.add(rep.mockUid);
    mkPublished.push({
      key: `mkp:${rep.mockUid || rep.uid}:${rep.student}`,
      mockUid: rep.mockUid,
      name: rep.name,
      volName: rep.name,
      student: rep.student,
      className: "",
      date: rep.date,
      bizType: rep.bizType,
      quizCount: 0,
      totalScore: rep.totalScore,
      examHour: rep.examHour || null,
      submittedCount: 1,
      studentCount: 1,
      examPaperFile: null,
      examPaperFileList: null,
      fileDTOS: null,
      reportUid: rep.submitted ? rep.uid : "",
      studentUid: rep.studentUid,
      scoreText: rep.scoreText,
      reportStatus: rep.submitted ? "已提交" : "待填写",
      reports: [rep],
    });
  }
  mkPublished.sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.mockUid || "").localeCompare(a.mockUid || ""));

  const mkToAssign = [];
  for (let i = 0; i < (mockWait || []).length; i++) {
    const row = mockWait[i];
    if (!row) continue;
    if (row.waitStatus !== undefined && row.waitStatus !== null && Number(row.waitStatus) !== 0 && Number(row.waitStatus) !== 1) continue;
    let sname = String(row.studentName || stuById.get(String(row.studentUid || "")) || "").trim();
    if (!sname && Array.isArray(row.studentList)) {
      sname = row.studentList.map((s) => s?.studentName).filter(Boolean).join("、");
    }
    if (!sname) continue;
    pendingMockStudentNames.add(sname);
    mkToAssign.push({
      key: `mka:${row.uid || i}:${sname}`,
      student: sname,
      due: fmtEpochYmd(row.deadlineTime || row.endTime || row.pubEndTime, "待安排"),
      className: String(row.className || row.mockName || "阶段模考").slice(0, 60),
    });
  }

  for (const l of schedule?.lessons || []) {
    const names = l.studentIds.map((id) => stuById.get(id)).filter(Boolean);
    if (names.some((n) => pendingMarkStudentNames.has(n))) l.signals.pendingMark = true;
    if (names.some((n) => pendingMockStudentNames.has(n))) l.signals.pendingMock = true;
  }

  // Build studentMatrix from schedule students + any task students
  const nameSet = new Set([...stuById.values()]);
  for (const grp of [pendingFb, hwToAssign, hwToGrade, mkToAssign, mkToGrade, mkToReport]) {
    for (const t of grp) {
      for (const n of String(t.student || "").split("、")) {
        if (n.trim()) nameSet.add(n.trim());
      }
    }
  }
  const lastLessonByName = new Map();
  const courseByName = new Map();
  for (const l of schedule?.lessons || []) {
    for (const sid of l.studentIds) {
      const nm = stuById.get(sid);
      if (!nm) continue;
      if (!courseByName.has(nm)) courseByName.set(nm, l.courseShort);
      if (l.date <= nowYmd && (!lastLessonByName.has(nm) || l.date > lastLessonByName.get(nm))) {
        lastLessonByName.set(nm, l.date);
      }
    }
  }

  const studentMatrix = [...nameSet].map((nm) => {
    const pFb = pendingFb.filter((x) => x.student.split("、").includes(nm)).length;
    const pHwa = hwToAssign.filter((x) => x.student.split("、").includes(nm)).length;
    const pHwg = hwToGrade.filter((x) => x.student.split("、").includes(nm)).length;
    const pMk =
      mkToAssign.filter((x) => x.student.split("、").includes(nm)).length +
      mkToGrade.filter((x) => x.student.split("、").includes(nm)).length +
      mkToReport.filter((x) => x.student.split("、").includes(nm)).length;
    return {
      name: nm,
      classType: "1v1",
      system: courseByName.get(nm) || "课表",
      lastLesson: lastLessonByName.get(nm) || "",
      subRate: null,
      recentAcc: null,
      pendingFb: pFb,
      pendingHwAssign: pHwa,
      pendingHwGrade: pHwg,
      unsubmittedHw: 0,
      pendingMock: pMk,
      whiteboardReady: false,
      totalPending: pFb + pHwa + pHwg + pMk,
    };
  }).sort((a, b) => b.totalPending - a.totalPending || a.name.localeCompare(b.name, "zh-CN"));

  return {
    updatedAt: `${nowYmd} ${nowHhmm}`,
    sourceLabel: "教学工作台实时同步",
    isDemo: false,
    pendingFeedbacks: pendingFb,
    completedFeedbacks: completedFb,
    recentFeedbacks: completedFb.slice(0, 12),
    homeworks: { toAssign: hwToAssign, toGrade: hwToGrade, unsubmitted: [], published: hwPublished },
    mocks: { toAssign: mkToAssign, toGrade: mkToGrade, toReport: mkToReport, published: mkPublished },
    studentMatrix,
  };
}

export async function loginWithTeacherAccount({
  userName,
  password,
  proxyUrl = DEFAULT_PROXY_URL,
  storageKey = "",
  fetcher = fetch,
}) {
  const todayYmd = getBjtParts().ymd;
  const win = buildThreeMonthWindow(todayYmd);
  const res = await proxyPost(
    "/auth/bootstrap",
    {
      userName: String(userName || "").trim(),
      password: String(password || ""),
      // Timetable and room schedules share one parallel batch after authentication.
    },
    null,
    { proxyUrl, timeoutMs: 20000, fetcher }
  );
  if (!res.ok || !res.data?.ok) {
    const err = new Error(res.data?.message || res.data?.error || "登录失败，请检查账号和密码");
    err.code = res.data?.error || `http_${res.status}`;
    throw err;
  }
  const session = {
    teacherUid: res.data.teacherUid,
    teacherName: res.data.teacherName || res.data.teacherUid,
    portalToken: res.data.portalToken,
    contracts: res.data.contracts || {},
    savedAt: Date.now(),
  };
  if (storageKey) saveProxySession(storageKey, session);
  return {
    session,
    initialTimetable: res.data.timetable || null,
    win,
  };
}

const MAX_BATCH_SIZE = 20;

export async function proxyBatch(items, session, { proxyUrl = DEFAULT_PROXY_URL, timeoutMs = 18000, fetcher = fetch } = {}) {
  if (!Array.isArray(items) || !items.length) return [];
  const allResults = new Array(items.length);

  const offsets = Array.from({ length: Math.ceil(items.length / MAX_BATCH_SIZE) }, (_, i) => i * MAX_BATCH_SIZE);
  await runPool(offsets, 3, async (offset) => {
    const slice = items.slice(offset, offset + MAX_BATCH_SIZE);
    const payload = {
      requests: slice.map((it, idx) => {
        const key = contractKeyForPath(it.path);
        const token = session?.contracts?.[key] || "";
        return {
          id: String(offset + idx),
          path: it.path,
          body: it.body || {},
          authorization: token ? `JWT ${token}` : "",
        };
      }),
    };
    let batchRes = null;
    try {
      batchRes = await proxyPost("/batch", payload, session, { proxyUrl, timeoutMs, fetcher });
    } catch {
      batchRes = null;
    }
    if (batchRes?.ok && batchRes.data?.ok && Array.isArray(batchRes.data.results) && batchRes.data.results.length === slice.length) {
      for (let i = 0; i < slice.length; i++) {
        allResults[offset + i] = batchRes.data.results[i];
      }
      return;
    }
    // Older proxy deployments only support individual requests.
    await runPool(
      slice.map((it, i) => ({ it, targetIdx: offset + i })),
      6,
      async ({ it, targetIdx }) => {
        try {
          const r = await proxyPost(it.path, it.body || {}, session, {
            proxyUrl,
            timeoutMs: it.timeoutMs || timeoutMs,
            fetcher,
          });
          allResults[targetIdx] = { id: String(targetIdx), ok: r.ok, status: r.status, data: r.data };
        } catch {
          allResults[targetIdx] = { id: String(targetIdx), ok: false, status: 0, data: null };
        }
      }
    );
  });
  return allResults;
}

function buildTimetableSlices(windowInfo) {
  const slices = [];
  const interval = 28 * 86400_000;
  for (let s = windowInfo.startMs; s < windowInfo.endMs; s += interval) {
    const e = Math.min(s + interval, windowInfo.endMs);
    slices.push([new Date(s).toISOString(), new Date(e).toISOString()]);
  }
  return slices;
}

function buildOccupancyDateChunks(startDate, endDate) {
  const chunks = [];
  let cur = startDate;
  while (cur <= endDate) {
    const chEnd = addDaysYmd(cur, 13) > endDate ? endDate : addDaysYmd(cur, 13);
    chunks.push([`${cur} 00:00:00`, `${chEnd} 23:59:59`]);
    cur = addDaysYmd(chEnd, 1);
  }
  return chunks;
}

export async function fetchLiveTeacherWorkspace(session, {
  includeOccupancy = false,
  strict12fRoom = false,
  proxyUrl = DEFAULT_PROXY_URL,
  initialTimetable = null,
  win = null,
  existingWorkbench = null,
  progressive = false,
  onProgress = null,
  fetcher = fetch,
} = {}) {
  const nowParts = getBjtParts();
  const todayYmd = nowParts.ymd;
  const windowInfo = win || buildThreeMonthWindow(todayYmd);
  const callOpts = { proxyUrl, timeoutMs: 15000, fetcher };
  const windowDatesSet = new Set();
  {
    let c = windowInfo.start;
    while (c <= windowInfo.end) {
      windowDatesSet.add(c);
      c = addDaysYmd(c, 1);
    }
  }

  let cachedRoomsRaw = null;
  let fastOccRecords = null;

  // Helper to fetch full 3-month timetable via 4x28-day slices (prevents 92-day truncation bug)
  const fetchFullTimetableRows = async () => {
    const slices = buildTimetableSlices(windowInfo);
    const batchItems = slices.map(([startTime, endTime]) => ({
      path: "/course/timetable",
      body: { teacherUid: session.teacherUid, startTime, endTime },
    }));
    const results = await proxyBatch(batchItems, session, callOpts);
    for (const r of results) {
      if (r?.status === 401 || r?.data?.code === "7000") {
        const err = new Error("登录会话已过期，请重新登录");
        err.code = "session_expired";
        throw err;
      }
    }
    const allOk = results.length === slices.length && results.every((r) => r?.ok && Array.isArray(r.data?.data?.teacherLessonList));
    if (allOk) {
      return results.flatMap((r) => r.data.data.teacherLessonList);
    }
    const err = new Error("课表拉取失败，请稍后重试");
    err.code = "timetable_failed";
    throw err;
  };

  // Stage 1 (Fast First Paint): ±7d timetable + near 7d occupancy (Official only)
  let fastSchedule = null;
  const nearStart = todayYmd;
  const nearEnd = addDaysYmd(todayYmd, 6);
  if (progressive) {
    const fastStartYmd = addDaysYmd(todayYmd, -7);
    const fastEndYmd = addDaysYmd(todayYmd, 8);
    const fastStartUtc = new Date(Date.parse(`${fastStartYmd}T00:00:00+08:00`)).toISOString();
    const fastEndUtc = new Date(Date.parse(`${fastEndYmd}T00:00:00+08:00`)).toISOString();

    const stage1Reqs = [];
    const needFastTt = !Array.isArray(initialTimetable?.data?.teacherLessonList);
    if (needFastTt) {
      stage1Reqs.push({
        tag: "tt",
        path: "/course/timetable",
        body: { teacherUid: session.teacherUid, startTime: fastStartUtc, endTime: fastEndUtc },
      });
    }
    const canOcc = Boolean(includeOccupancy && session.contracts?.["va.biz.service.education"]);
    if (canOcc) {
      stage1Reqs.push({ tag: "rooms", path: "/classroom/list", body: {} });
      stage1Reqs.push({
        tag: "occNear",
        path: "/classroom/schedule",
        body: { startTime: `${nearStart} 00:00:00`, endTime: `${nearEnd} 23:59:59` },
      });
    }

    const s1Res = stage1Reqs.length ? await proxyBatch(stage1Reqs, session, callOpts) : [];
    let fastRows = Array.isArray(initialTimetable?.data?.teacherLessonList) ? initialTimetable.data.teacherLessonList : null;

    for (let i = 0; i < stage1Reqs.length; i++) {
      const req = stage1Reqs[i];
      const r = s1Res[i];
      if (req.tag === "tt") {
        if (r?.status === 401 || r?.data?.code === "7000") {
          const err = new Error("登录会话已过期，请重新登录");
          err.code = "session_expired";
          throw err;
        }
        if (r?.ok && Array.isArray(r.data?.data?.teacherLessonList)) {
          fastRows = r.data.data.teacherLessonList;
        }
      } else if (req.tag === "rooms" && r?.ok && Array.isArray(r.data?.data?.records)) {
        cachedRoomsRaw = r.data.data.records;
      } else if (req.tag === "occNear" && readPage(r)) {
        fastOccRecords = r.data.data.records;
      }
    }

    if (!fastRows) {
      const err = new Error("课表拉取失败，请稍后重试");
      err.code = "timetable_failed";
      throw err;
    }

    fastSchedule = buildScheduleFromTimetableList(fastRows, windowInfo, todayYmd, { strict12fRoom });
    if (canOcc && cachedRoomsRaw?.length && fastOccRecords) {
      const nearOcc = normalizeClassroomOccupancy(cachedRoomsRaw, fastOccRecords, windowDatesSet);
      if (nearOcc) {
        nearOcc.coveredDates = [...windowDatesSet].filter(d => d >= nearStart && d <= nearEnd);
        fastSchedule.classroomOccupancy = nearOcc;
      }
    } else {
      delete fastSchedule.classroomOccupancy;
    }
    fastSchedule.recentRange = [fastStartYmd, fastEndYmd];
    if (existingWorkbench) {
      fastSchedule.workbench = existingWorkbench;
    }
    if (typeof onProgress === "function") {
      onProgress({ stage: "fast", schedule: fastSchedule, workbench: existingWorkbench || null });
    }
  }

  // Stage 2 (Complete Hydration): 4x28d full timetable + classUid-deduped students + student-hours + workbench + remaining occupancy
  const runStage2 = async () => {
    const fullRowsPromise = fetchFullTimetableRows();

    // Concurrently fetch workbench tasks (pending + recent historical feedbacks, homeworks, mock list & reports)
    const workbenchPromise = (async () => {
      const requests = [
        { path: "/workbench/feedbacks", body: { pageSize: 80, teacherUid: session.teacherUid, pageNumber: 1 } },
        { path: "/workbench/homeworks", body: { pageSize: 150, bizType: 2, pageNumber: 1 } },
        { path: "/workbench/homework-pre-correct", body: { pageSize: 50, pageNumber: 1 } },
        { path: "/workbench/mock-pre-correct", body: { pageSize: 50, pageNumber: 1 } },
        { path: "/workbench/mock-reports", body: { systemType: 0, pageSize: 80, pageNumber: 1 } },
        { path: "/workbench/mock-wait", body: { pageSize: 50, pageNumber: 1 } },
        { path: "/workbench/mock-list", body: { systemType: 0, pageSize: 80, pageNumber: 1 }, optional: true },
      ];
      const wbBatch = await proxyBatch(requests, session, callOpts);
      const fbCutoffYmd = addDaysYmd(todayYmd, -60);
      async function readAll(req, first) {
        const rows = readPage(first);
        if (!rows) return req.optional ? [] : null;
        const data = first.data.data;
        const total = Number(data.totalCount ?? data.total ?? rows.length);
        const pageSize = Number(data.pageSize) || req.body.pageSize;
        if (total <= rows.length) return rows;
        if (req.path === "/workbench/homeworks" && rows.length) {
          const dates = rows.map(r => Number(r.publishTime));
          if (dates.every((t, i) => t > 1e11 && (!i || dates[i - 1] >= t)) &&
              dates.at(-1) < windowInfo.startMs - 14 * 86400000) return rows;
        }
        if (req.path === "/workbench/feedbacks" && rows.length) {
          const lastYmd = fmtEpochYmd(rows.at(-1)?.startTime, todayYmd);
          if (lastYmd < fbCutoffYmd) return rows;
          // Cap eager feedback hydration at 3 pages (240 records) to keep refresh fast
          const cap = Math.min(3, Math.ceil(total / pageSize));
          if (cap <= 1) return rows;
          const more = await proxyBatch(Array.from({ length: cap - 1 }, (_, i) => ({
            path: req.path, body: { ...req.body, pageNumber: i + 2 },
          })), session, callOpts);
          const pages = more.map(readPage).filter(Boolean);
          return rows.concat(...pages);
        }
        const count = Math.ceil(total / pageSize);
        if (!rows.length || !Number.isSafeInteger(count) || count > 80) return req.optional ? rows : null;
        const more = await proxyBatch(Array.from({ length: count - 1 }, (_, i) => ({
          path: req.path, body: { ...req.body, pageNumber: i + 2 },
        })), session, callOpts);
        const pages = more.map(readPage);
        if (pages.some(p => !p)) return req.optional ? rows : null;
        const all = rows.concat(...pages);
        return all.length >= total ? all : (req.optional ? all : null);
      }
      const [feedbacks, homeworks, preCorrectHomework, preCorrectMocks, mockReports, mockWait, mockExams] =
        await Promise.all(requests.map((req, i) => readAll(req, wbBatch[i])));
      return { feedbacks, homeworks, preCorrectHomework, preCorrectMocks, mockReports, mockWait, mockExams };
    })().catch(() => null);

    // ONLY fetch 12F classroom occupancy in Official Edition (NEVER in Lite!)
    const occupancyPromise = (async () => {
      if (!includeOccupancy || !session.contracts?.["va.biz.service.education"]) return null;
      try {
        let roomsRaw = cachedRoomsRaw;
        if (!Array.isArray(roomsRaw) || !roomsRaw.length) {
          const roomRes = await proxyPost("/classroom/list", {}, session, callOpts);
          roomsRaw = roomRes.data?.data?.records;
          if (!roomRes.ok || !Array.isArray(roomsRaw) || !roomsRaw.length) return null;
        }
        const chunks = fastOccRecords
          ? [...buildOccupancyDateChunks(windowInfo.start, addDaysYmd(nearStart, -1)),
             ...buildOccupancyDateChunks(addDaysYmd(nearEnd, 1), windowInfo.end)]
          : buildOccupancyDateChunks(windowInfo.start, windowInfo.end);
        const chunkResults = await proxyBatch(
          chunks.map(([startTime, endTime]) => ({ path: "/classroom/schedule", body: { startTime, endTime } })),
          session,
          callOpts
        );
        const schedulesRaw = [...(fastOccRecords || [])];
        for (const sr of chunkResults) {
          const recs = sr?.data?.data?.records;
          if (!readPage(sr) || !Array.isArray(recs)) return fastSchedule?.classroomOccupancy || null;
          schedulesRaw.push(...recs);
        }
        if (!schedulesRaw.length) return null;
        return normalizeClassroomOccupancy(roomsRaw, schedulesRaw, windowDatesSet);
      } catch {
        return null;
      }
    })();

    const fullRows = await fullRowsPromise;
    const schedule = buildScheduleFromTimetableList(fullRows, windowInfo, todayYmd, { strict12fRoom });

    // Deduplicate student roster lookups strictly by classUid (major reduction in round-trips!)
    const stuMap = new Map();
    const lessonsByClass = new Map();
    const repByClass = new Map();
    for (const l of schedule.lessons) {
      if (!lessonsByClass.has(l.classUid)) lessonsByClass.set(l.classUid, []);
      lessonsByClass.get(l.classUid).push(l);
      const prev = repByClass.get(l.classUid);
      if (!prev || l.startMs >= prev.startMs) repByClass.set(l.classUid, l);
    }
    const classReps = [...repByClass.values()];

    if (session.contracts?.["va.study.service.homework"] && classReps.length) {
      const stuResults = await proxyBatch(
        classReps.map((l) => ({
          path: "/course/students",
          body: { classUid: l.classUid, lessonUid: l.lessonUid },
          timeoutMs: 8000,
        })),
        session,
        { proxyUrl, timeoutMs: 12000, fetcher }
      );
      const work = await workbenchPromise;
      const counts = new Map(classReps.map((l, i) => [l.classUid, stuResults[i]?.data?.data?.studentList?.length]));
      const changed = new Set((work?.homeworks || [])
        .filter(h => Number(h.studentCount) > 0 && counts.has(h.classUid) &&
          Number(h.studentCount) !== counts.get(h.classUid)).map(h => h.classUid));
      const exceptions = schedule.lessons.filter(l => changed.has(l.classUid) && repByClass.get(l.classUid) !== l);
      const extra = await proxyBatch(exceptions.map(l => ({
        path: "/course/students", body: { classUid: l.classUid, lessonUid: l.lessonUid }
      })), session, callOpts);
      classReps.push(...exceptions);
      stuResults.push(...extra);
      for (let i = 0; i < classReps.length; i++) {
        const rep = classReps[i];
        const stList = stuResults[i]?.data?.data?.studentList;
        if (!Array.isArray(stList) || !stList.length) continue;
        const ids = [];
        const names = [];
        for (const st of stList) {
          const sid = String(st?.studentUid || "").trim();
          const sname = String(st?.studentName || "").trim();
          if (!sid || !sname) continue;
          ids.push(sid);
          names.push(sname);
          if (!stuMap.has(sid)) {
            stuMap.set(sid, {
              id: sid,
              name: sname,
              shortName: sname,
              hoursArranged: rep.hoursArranged,
              hoursTotal: rep.hoursTotal,
              hoursRemaining: rep.hoursRemaining,
              isFinalWarning: false,
            });
          }
        }
        if (ids.length) {
          for (const lesson of changed.has(rep.classUid) ? [rep] : lessonsByClass.get(rep.classUid) || []) {
            lesson.studentIds = ids;
            lesson.isGroup = ids.length > 1 || lesson.isGroup;
            if (!lesson.isGroup && names.length === 1) lesson.displayName = names[0];
          }
        }
      }
      if (stuMap.size > 0) {
        const merged = new Map(stuMap);
        for (const s of schedule.students) {
          if (!merged.has(s.id) && schedule.lessons.some((l) => l.studentIds.includes(s.id))) {
            merged.set(s.id, s);
          }
        }
        schedule.students = [...merged.values()];
      }

      // Fetch real cross-order remaining hours per unique student via batched /course/student-hours
      const studentScheduledCourses = {};
      const realSids = [...stuMap.keys()];
      if (session.contracts?.["va.study.service.course"] && realSids.length) {
        const hourResults = await proxyBatch(
          realSids.map((sid) => ({
            path: "/course/student-hours",
            body: { studentUid: sid, pageNumber: 1, pageSize: 50 },
            timeoutMs: 8000,
          })),
          session,
          { proxyUrl, timeoutMs: 12000, fetcher }
        );
        for (let i = 0; i < realSids.length; i++) {
          const hr = hourResults[i];
          const list = hr?.data?.data?.dataList || hr?.data?.data?.records;
          if (hr?.ok && Array.isArray(list)) {
            studentScheduledCourses[realSids[i]] = { ok: true, rows: list };
          }
        }
      }
      reconcileRealScheduleHours(schedule, {
        studentScheduledCourses,
        teacherUid: session.teacherUid,
        nowMs: Date.now(),
      });
    }

    const [wbData, occupancy] = await Promise.all([workbenchPromise, occupancyPromise]);

    if (includeOccupancy && occupancy) {
      schedule.classroomOccupancy = occupancy;
    } else {
      delete schedule.classroomOccupancy;
    }

    if (!wbData || !wbData.feedbacks || !wbData.homeworks || !wbData.preCorrectHomework || !wbData.preCorrectMocks || !wbData.mockReports || !wbData.mockWait) {
      throw new Error("工作台数据不完整，请稍后重试");
    }
    const workbench = buildWorkbenchFromLiveResponses({
      schedule,
      feedbacks: wbData.feedbacks,
      homeworks: wbData.homeworks,
      preCorrectHomework: wbData.preCorrectHomework,
      preCorrectMocks: wbData.preCorrectMocks,
      mockExams: wbData.mockExams || [],
      mockReports: wbData.mockReports,
      mockWait: wbData.mockWait,
      nowYmd: todayYmd,
      nowHhmm: nowParts.hhmm,
    });

    schedule.workbench = workbench;
    if (typeof onProgress === "function") {
      onProgress({ stage: "complete", schedule, workbench });
    }
    return { schedule, workbench };
  };

  if (progressive) {
    const backgroundPromise = runStage2();
    return {
      schedule: fastSchedule,
      workbench: existingWorkbench || null,
      stage: "fast",
      backgroundPromise,
    };
  }
  return runStage2();
}

const detailCache = new Map();

export function clearWorkbenchDetailCache() {
  detailCache.clear();
}

function unwrapUpstreamData(res) {
  const raw = res?.data;
  if (!res?.ok || !raw) return null;
  if (raw.success === false) return null;
  if (raw.code != null && !["success", "0", "200"].includes(String(raw.code))) return null;
  return raw.data !== undefined ? raw.data : raw;
}

export async function fetchFeedbackDetail(session, { feedbackId }, { proxyUrl = DEFAULT_PROXY_URL, fetcher = fetch } = {}) {
  const id = String(feedbackId || "").trim();
  if (!id) throw new Error("missing_feedback_id");
  const key = `fb:${id}`;
  if (detailCache.has(key)) return detailCache.get(key);
  const res = await proxyPost("/workbench/feedback-detail", { feedbackId: id }, session, { proxyUrl, timeoutMs: 15000, fetcher });
  const data = unwrapUpstreamData(res);
  if (!data) throw new Error(res?.data?.message || "feedback_detail_failed");
  detailCache.set(key, data);
  return data;
}

export async function fetchHomeworkQuizAnswers(session, { homeworkUid }, { proxyUrl = DEFAULT_PROXY_URL, fetcher = fetch } = {}) {
  const uid = String(homeworkUid || "").trim();
  if (!uid) throw new Error("missing_homework_uid");
  const key = `hw:${uid}`;
  if (detailCache.has(key)) return detailCache.get(key);
  const res = await proxyPost("/workbench/homework-quiz-answers", { homeworkUid: uid }, session, { proxyUrl, timeoutMs: 18000, fetcher });
  const data = unwrapUpstreamData(res);
  if (!data) throw new Error(res?.data?.message || "homework_detail_failed");
  detailCache.set(key, data);
  return data;
}

export async function fetchMockVolDetail(session, { mockExamUid }, { proxyUrl = DEFAULT_PROXY_URL, fetcher = fetch } = {}) {
  const uid = String(mockExamUid || "").trim();
  if (!uid) throw new Error("missing_mock_uid");
  const key = `mkvol:${uid}`;
  if (detailCache.has(key)) return detailCache.get(key);
  const res = await proxyPost("/workbench/mock-vol-detail", { mockExamUid: uid }, session, { proxyUrl, timeoutMs: 18000, fetcher });
  const data = unwrapUpstreamData(res);
  if (!data) throw new Error(res?.data?.message || "mock_vol_detail_failed");
  detailCache.set(key, data);
  return data;
}

export async function fetchMockReportDetail(session, { uid, studentUid, mockUid }, { proxyUrl = DEFAULT_PROXY_URL, fetcher = fetch } = {}) {
  const rUid = String(uid || "").trim();
  const sUid = String(studentUid || "").trim();
  const mUid = String(mockUid || "").trim();
  if (!rUid || !sUid || !mUid) throw new Error("missing_report_params");
  const key = `mkrep:${rUid}:${sUid}:${mUid}`;
  if (detailCache.has(key)) return detailCache.get(key);
  const res = await proxyPost("/workbench/mock-report-detail", { uid: rUid, studentUid: sUid, mockUid: mUid }, session, { proxyUrl, timeoutMs: 15000, fetcher });
  const data = unwrapUpstreamData(res);
  if (!data) throw new Error(res?.data?.message || "mock_report_detail_failed");
  detailCache.set(key, data);
  return data;
}
