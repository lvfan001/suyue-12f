/* suyue-shell-v5.4.5 */
const DB_NAME = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-auth";
const DB_VERSION = 1;
const STORE_NAME = "keys";
const KEY_RECORD_ID = "current";
const LOCK_CHANNEL_NAME = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-lock";
const LOCK_STORAGE_KEY = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-lock-ts";

const ENVELOPE_KEYS = [
  "alg",
  "ct_b64",
  "iter",
  "iv_b64",
  "kdf",
  "salt_b64",
  "updated_at",
  "v",
];

const SCHEDULE_REQUIRED_KEYS = [
  "generatedAt",
  "lessons",
  "students",
  "timezone",
  "version",
  "windowDays",
];

const SCHEDULE_OPTIONAL_KEYS = ["classroomOccupancy", "preferenceSync", "workbench", "analytics", "localBridge", "privateSiteUrl"];
const PRIVATE_SITE_URL_RE = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\/?$/;

function hasAllowedKeys(obj, requiredKeys, optionalKeys = []) {
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  const keys = Object.keys(obj);
  for (const k of keys) {
    if (!allowed.has(k)) return false;
  }
  for (const k of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) return false;
  }
  return true;
}

const OCC_END_TIME_RE = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

function validateClassroomOccupancy(occ, dateSet) {
  if (!isPlainObject(occ) || !hasExactKeys(occ, ["activeRooms", "campus", "labNotes", "slots", "source"])) {
    throw new Error("invalid_occupancy_root");
  }
  if (typeof occ.source !== "string" || !occ.source || typeof occ.campus !== "string" || !occ.campus) {
    throw new Error("invalid_occupancy_meta");
  }
  if (!Array.isArray(occ.activeRooms)) {
    throw new Error("invalid_occupancy_rooms");
  }
  const seen = new Set();
  for (const rid of occ.activeRooms) {
    if (typeof rid !== "string" || !ROOM_ID_RE.test(rid) || seen.has(rid)) {
      throw new Error("invalid_occupancy_room_id");
    }
    seen.add(rid);
  }
  if (!isPlainObject(occ.labNotes)) {
    throw new Error("invalid_occupancy_labs");
  }
  for (const [rid, note] of Object.entries(occ.labNotes)) {
    if (!ROOM_ID_RE.test(rid) || typeof note !== "string" || !note || note.length > 24) {
      throw new Error("invalid_occupancy_lab_item");
    }
  }
  if (!isPlainObject(occ.slots)) {
    throw new Error("invalid_occupancy_slots");
  }
  for (const [dateStr, roomsMap] of Object.entries(occ.slots)) {
    if (!DATE_RE.test(dateStr) || !dateSet.has(dateStr) || !isPlainObject(roomsMap)) {
      throw new Error("invalid_occupancy_date");
    }
    for (const [rid, tuples] of Object.entries(roomsMap)) {
      if (!ROOM_ID_RE.test(rid) || !Array.isArray(tuples)) {
        throw new Error("invalid_occupancy_room_slots");
      }
      for (const t of tuples) {
        if (
          !Array.isArray(t) ||
          t.length !== 3 ||
          typeof t[0] !== "string" ||
          !TIME_RE.test(t[0]) ||
          typeof t[1] !== "string" ||
          !OCC_END_TIME_RE.test(t[1]) ||
          t[0] >= t[1] ||
          !Number.isInteger(t[2]) ||
          t[2] < 0 ||
          t[2] > 99
        ) {
          throw new Error("invalid_occupancy_tuple");
        }
      }
    }
  }
}

const ROOM_ID_RE = /^(A[1-6]|B([1-9]|1[0-6])|C([1-9]|1[0-9]|2[0-4])|D[1-9]|E[1-8])$/;
const ISO_BJT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasExactKeys(obj, expectedSorted) {
  const keys = Object.keys(obj).sort();
  if (keys.length !== expectedSorted.length) return false;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== expectedSorted[i]) return false;
  }
  return true;
}

export function decodeStrictBase64(str) {
  if (typeof str !== "string" || str.length === 0 || str.length % 4 !== 0) {
    throw new Error("invalid_base64");
  }
  if (!BASE64_RE.test(str)) {
    throw new Error("invalid_base64");
  }
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function validateEnvelope(envelope) {
  if (!isPlainObject(envelope) || !hasExactKeys(envelope, ENVELOPE_KEYS)) {
    throw new Error("invalid_envelope");
  }
  if (
    envelope.v !== 1 ||
    envelope.alg !== "AES-256-GCM" ||
    envelope.kdf !== "PBKDF2-SHA256" ||
    envelope.iter !== 210000
  ) {
    throw new Error("invalid_envelope_params");
  }
  if (typeof envelope.updated_at !== "string" || !ISO_BJT_RE.test(envelope.updated_at)) {
    throw new Error("invalid_envelope_time");
  }
  const salt = decodeStrictBase64(envelope.salt_b64);
  const iv = decodeStrictBase64(envelope.iv_b64);
  const ct = decodeStrictBase64(envelope.ct_b64);
  if (salt.byteLength !== 16 || iv.byteLength !== 12 || ct.byteLength < 16) {
    throw new Error("invalid_envelope_lengths");
  }
  return { salt, iv, ct };
}

function addDaysYmd(ymd, offsetDays) {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = String(utc.getUTCFullYear()).padStart(4, "0");
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  const isoDay = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay();
  return { date: `${yy}-${mm}-${dd}`, weekday: isoDay, label: WEEKDAY_LABELS[isoDay - 1] };
}

function isValidHours(v) {
  return v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);
}

export function validateSchedule(data, expectedGeneratedAt) {
  if (!isPlainObject(data) || !hasAllowedKeys(data, SCHEDULE_REQUIRED_KEYS, SCHEDULE_OPTIONAL_KEYS)) {
    throw new Error("invalid_schedule_root");
  }
  if (data.version !== 1 || data.timezone !== "Asia/Shanghai") {
    throw new Error("invalid_schedule_version");
  }
  if (
    typeof data.generatedAt !== "string" ||
    !ISO_BJT_RE.test(data.generatedAt) ||
    data.generatedAt !== expectedGeneratedAt
  ) {
    throw new Error("generated_at_mismatch");
  }
  if (!Array.isArray(data.windowDays) || data.windowDays.length < 7 || data.windowDays.length > 92) {
    throw new Error("invalid_window_days");
  }
  const baseDate = data.generatedAt.slice(0, 10);
  const startDate = data.windowDays[0] && data.windowDays[0].date;
  if (typeof startDate !== "string" || !DATE_RE.test(startDate)) {
    throw new Error("invalid_window_day_item");
  }
  const dateSet = new Set();
  for (let i = 0; i < data.windowDays.length; i++) {
    const day = data.windowDays[i];
    const expected = addDaysYmd(startDate, i);
    if (
      !isPlainObject(day) ||
      day.date !== expected.date ||
      day.weekday !== expected.weekday ||
      day.label !== expected.label
    ) {
      throw new Error("invalid_window_day_item");
    }
    dateSet.add(day.date);
  }
  const endDate = data.windowDays[data.windowDays.length - 1].date;
  if (baseDate < startDate || baseDate > endDate) {
    throw new Error("generated_at_outside_window");
  }

  if (!Array.isArray(data.students)) {
    throw new Error("invalid_students");
  }
  const studentIds = new Set();
  for (const s of data.students) {
    if (
      !isPlainObject(s) ||
      typeof s.id !== "string" ||
      !s.id ||
      studentIds.has(s.id) ||
      typeof s.name !== "string" ||
      !s.name ||
      typeof s.shortName !== "string" ||
      !s.shortName ||
      !isValidHours(s.hoursRemaining) ||
      !isValidHours(s.hoursTotal) ||
      typeof s.isFinalWarning !== "boolean"
    ) {
      throw new Error("invalid_student_item");
    }
    studentIds.add(s.id);
  }

  if (!Array.isArray(data.lessons)) {
    throw new Error("invalid_lessons");
  }
  const lessonUids = new Set();
  let prevStartMs = -1;
  for (const l of data.lessons) {
    if (
      !isPlainObject(l) ||
      typeof l.lessonUid !== "string" ||
      !l.lessonUid ||
      lessonUids.has(l.lessonUid) ||
      typeof l.classUid !== "string" ||
      !l.classUid ||
      typeof l.date !== "string" ||
      !DATE_RE.test(l.date) ||
      !dateSet.has(l.date) ||
      typeof l.startTime !== "string" ||
      !TIME_RE.test(l.startTime) ||
      typeof l.endTime !== "string" ||
      !TIME_RE.test(l.endTime) ||
      !Number.isInteger(l.startMs) ||
      !Number.isInteger(l.endMs) ||
      l.startMs < 0 ||
      l.startMs >= l.endMs ||
      l.startMs < prevStartMs ||
      typeof l.displayName !== "string" ||
      !l.displayName ||
      typeof l.courseShort !== "string" ||
      !l.courseShort ||
      l.courseShort.length > 16 ||
      /[\r\n]/.test(l.courseShort) ||
      typeof l.isGroup !== "boolean" ||
      !isValidHours(l.hoursArranged) ||
      !isValidHours(l.hoursTotal) ||
      !isValidHours(l.hoursRemaining) ||
      typeof l.isFinalLesson !== "boolean"
    ) {
      throw new Error("invalid_lesson_item");
    }
    prevStartMs = l.startMs;
    lessonUids.add(l.lessonUid);

    if (l.mode === "online") {
      if (l.roomId !== null || l.rawRoomName !== null) {
        throw new Error("invalid_online_room");
      }
    } else if (l.mode === "offline" || l.mode === "omo") {
      if (typeof l.roomId !== "string" || !ROOM_ID_RE.test(l.roomId)) {
        throw new Error("invalid_physical_room");
      }
      if (l.rawRoomName !== null && (typeof l.rawRoomName !== "string" || !l.rawRoomName)) {
        throw new Error("invalid_raw_room_name");
      }
    } else {
      throw new Error("invalid_lesson_mode");
    }

    if (!Array.isArray(l.studentIds)) {
      throw new Error("invalid_lesson_students");
    }
    const memberSet = new Set();
    for (const sid of l.studentIds) {
      if (typeof sid !== "string" || !studentIds.has(sid) || memberSet.has(sid)) {
        throw new Error("invalid_lesson_student_ref");
      }
      memberSet.add(sid);
    }

    if (!Array.isArray(l.studentAlerts)) {
      throw new Error("invalid_student_alerts");
    }
    for (const alert of l.studentAlerts) {
      if (
        !isPlainObject(alert) ||
        typeof alert.studentId !== "string" ||
        !memberSet.has(alert.studentId) ||
        !isValidHours(alert.hoursRemaining) ||
        typeof alert.isFinalLesson !== "boolean"
      ) {
        throw new Error("invalid_student_alert_item");
      }
    }

    if (
      l.lastTopic !== null &&
      (typeof l.lastTopic !== "string" || l.lastTopic.length < 3 || l.lastTopic.length > 6)
    ) {
      throw new Error("invalid_last_topic");
    }

    if (
      !isPlainObject(l.signals) ||
      (l.signals.submitted !== null && typeof l.signals.submitted !== "boolean") ||
      typeof l.signals.pendingMark !== "boolean" ||
      typeof l.signals.pendingFeedback !== "boolean" ||
      typeof l.signals.pendingMock !== "boolean"
    ) {
      throw new Error("invalid_signals");
    }
  }

  if (Object.prototype.hasOwnProperty.call(data, "preferenceSync")) {
    const config = data.preferenceSync;
    if (!isPlainObject(config) || !hasExactKeys(config, ["key", "token"]) ||
        config.key === config.token || decodeStrictBase64(config.key).length !== 32 ||
        decodeStrictBase64(config.token).length !== 32) {
      throw new Error("invalid_preference_config");
    }
  }
  if (Object.prototype.hasOwnProperty.call(data, "classroomOccupancy")) {
    validateClassroomOccupancy(data.classroomOccupancy, dateSet);
  }
  if (Object.prototype.hasOwnProperty.call(data, "workbench") && !isPlainObject(data.workbench)) {
    throw new Error("invalid_workbench");
  }
  if (Object.prototype.hasOwnProperty.call(data, "analytics") && !isPlainObject(data.analytics)) {
    throw new Error("invalid_analytics");
  }
  if (Object.prototype.hasOwnProperty.call(data, "localBridge")) {
    const lb = data.localBridge;
    if (
      !isPlainObject(lb) ||
      !hasAllowedKeys(lb, ["port", "token"], ["privateSiteUrl"]) ||
      !Number.isInteger(lb.port) ||
      lb.port < 1024 ||
      lb.port > 65535 ||
      typeof lb.token !== "string" ||
      lb.token.length < 16 ||
      (Object.prototype.hasOwnProperty.call(lb, "privateSiteUrl") &&
        (typeof lb.privateSiteUrl !== "string" || !PRIVATE_SITE_URL_RE.test(lb.privateSiteUrl)))
    ) {
      throw new Error("invalid_local_bridge");
    }
  }
  if (Object.prototype.hasOwnProperty.call(data, "privateSiteUrl")) {
    if (typeof data.privateSiteUrl !== "string" || !PRIVATE_SITE_URL_RE.test(data.privateSiteUrl)) {
      throw new Error("invalid_private_site_url");
    }
  }

  return data;
}

export async function deriveAesKey(passphrase, envelope) {
  const { salt } = validateEnvelope(envelope);
  const rawBytes = new TextEncoder().encode(passphrase);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    rawBytes,
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: envelope.iter,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
}

export async function decryptSchedule(envelope, aesKey) {
  const { iv, ct } = validateEnvelope(envelope);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    aesKey,
    ct
  );
  const plainBytes = new Uint8Array(plainBuf);
  if (
    plainBytes.byteLength >= 3 &&
    plainBytes[0] === 0xef &&
    plainBytes[1] === 0xbb &&
    plainBytes[2] === 0xbf
  ) {
    throw new Error("unexpected_bom");
  }
  const jsonText = new TextDecoder("utf-8", { fatal: true }).decode(plainBytes);
  const parsed = JSON.parse(jsonText);
  return validateSchedule(parsed, envelope.updated_at);
}

function openKeyDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexeddb_unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("idb_open_failed"));
  });
}

async function readKeyRecord() {
  const db = await openKeyDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(KEY_RECORD_ID);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function hasRememberedKey() {
  try { return (await readKeyRecord())?.key instanceof CryptoKey; }
  catch { return false; }
}

export async function loadRememberedKey(envelope) {
  try {
    validateEnvelope(envelope);
    const record = await readKeyRecord();
    if (
      !record ||
      record.v !== envelope.v ||
      record.alg !== envelope.alg ||
      record.kdf !== envelope.kdf ||
      record.iter !== envelope.iter ||
      record.salt_b64 !== envelope.salt_b64 ||
      !(record.key instanceof CryptoKey)
    ) {
      return null;
    }
    return record.key;
  } catch {
    return null;
  }
}

export async function saveRememberedKey(envelope, aesKey) {
  try {
    const db = await openKeyDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put({
          id: KEY_RECORD_ID,
          v: envelope.v,
          alg: envelope.alg,
          kdf: envelope.kdf,
          iter: envelope.iter,
          salt_b64: envelope.salt_b64,
          key: aesKey,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export async function clearRememberedKey() {
  try {
    const db = await openKeyDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(KEY_RECORD_ID);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Best-effort cleanup
  }
}

export function createLockSync(onRemoteLock) {
  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(LOCK_CHANNEL_NAME);
      channel.onmessage = (ev) => {
        if (ev.data && ev.data.type === "lock") {
          onRemoteLock();
        }
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (ev) => {
    if (ev.key === LOCK_STORAGE_KEY && ev.newValue) {
      onRemoteLock();
    }
  };
  window.addEventListener("storage", onStorage);

  return {
    broadcastLock() {
      if (channel) {
        try {
          channel.postMessage({ type: "lock" });
        } catch {
          // Ignore channel post errors
        }
      }
      try {
        localStorage.setItem(LOCK_STORAGE_KEY, String(Date.now()));
        localStorage.removeItem(LOCK_STORAGE_KEY);
      } catch {
        // Ignore storage restrictions
      }
    },
    destroy() {
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore
        }
      }
      window.removeEventListener("storage", onStorage);
    },
  };
}

export async function computeCtSha256Prefix(ctB64) {
  if (typeof ctB64 !== "string" || !ctB64 || !crypto?.subtle) return "";
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ctB64));
    return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

export function matchesSnapshot(version, envelope, digest) {
  return Boolean(digest && version && envelope &&
    version.updated_at === envelope.updated_at && version.sha256 === digest);
}
