/* suyue-shell-v5.6.0 */
const LITE_PREFIX = globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "";
const DB_NAME = LITE_PREFIX + "suyue-direct-device-v1";
export const PENDING_CLAIM_KEY = LITE_PREFIX + "suyue-pending-claim-v1";
const DB_VERSION = 1;
const STORE_NAME = "device";
const IDENTITY_KEY = "identity";
const SNAPSHOT_KEY = "snapshot";
export const DIRECT_LOCK_KEY = "suyue-12f-direct-locked";

const utf8 = (text) => new TextEncoder().encode(text);
const fromUtf8 = (bytes) => new TextDecoder().decode(bytes);

export function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function b64urlDecode(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]+$/.test(text)) {
    throw new Error("invalid_base64url");
  }
  const pad = "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function normalizeGatewayOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return "";
  }
  if (parsed.username || parsed.password) return "";
  if (parsed.pathname && parsed.pathname !== "/") return "";
  if (parsed.search || parsed.hash) return "";
  if (parsed.protocol === "https:") return parsed.origin;
  if (parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
    return parsed.origin;
  }
  return "";
}

export function parseClaimPayload(encoded) {
  const raw = fromUtf8(b64urlDecode(encoded));
  const obj = JSON.parse(raw);
  if (!obj || typeof obj !== "object") throw new Error("invalid_claim_payload");
  const gatewayOrigin = normalizeGatewayOrigin(obj.g);
  const token = typeof obj.t === "string" ? obj.t.trim() : "";
  if (!gatewayOrigin || !/^[A-Za-z0-9_-]{16,256}$/.test(token)) {
    throw new Error("invalid_claim_payload");
  }
  return { gatewayOrigin, token };
}

// Accept only the complete link issued for this shell. Never navigate to it
// or turn a paste into a URL, storage entry, clipboard read or log message.
export function parseClaimLink(value, currentUrl = location.href) {
  const invalid = { error: "请粘贴 Mac 为本站生成的完整一次性认领链接" };
  const text = String(value || "").trim();
  if (text.length > 2048 || /[\s\\]/.test(text)) return invalid;
  const root = new URL("./", currentUrl);
  const [page, encoded] = text.split("#claim=");
  if (!encoded || (page !== root.href && page !== root.href + "index.html") ||
      text !== page + "#claim=" + encoded) return invalid;
  try {
    const claim = parseClaimPayload(encoded);
    if (root.protocol === "https:" && !claim.gatewayOrigin.startsWith("https:")) return invalid;
    return claim;
  } catch {
    return invalid;
  }
}

export function parseAndStripClaimHash() {
  const liveHash = String(globalThis.location?.hash || "");
  const fromPending = !liveHash.startsWith("#claim=");
  // Drain a pending fragment left by an older controller change exactly once.
  let raw = liveHash;
  try {
    if (fromPending) raw = globalThis.sessionStorage?.getItem?.(PENDING_CLAIM_KEY) || "";
    globalThis.sessionStorage?.removeItem?.(PENDING_CLAIM_KEY);
  } catch {}
  if (!fromPending) {
    try {
      globalThis.history?.replaceState?.(null, "", location.pathname + location.search);
    } catch {}
  }
  if (!raw.startsWith("#claim=")) return null;
  const encoded = raw.slice("#claim=".length);
  try {
    return { ...parseClaimPayload(encoded), fromPending };
  } catch {
    return { error: "认领链接格式无效或已损坏" };
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("idb_unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("idb_open_failed"));
  });
}

async function idbOp(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      let req;
      try {
        req = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onabort = () => reject(tx.error || new Error("idb_aborted"));
      tx.onerror = () => reject(tx.error || new Error("idb_error"));
    });
  } finally {
    db.close();
  }
}

async function readIdentity() {
  try {
    const rec = await idbOp("readonly", (s) => s.get(IDENTITY_KEY));
    if (!rec || !rec.deviceId || !rec.gatewayOrigin || !rec.privateKey || !rec.cacheKey) return null;
    if (rec.privateKey.extractable || rec.cacheKey.extractable) return null;
    return rec;
  } catch {
    return null;
  }
}

async function writeEncryptedSnapshot(device, schedule) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = utf8(JSON.stringify(schedule));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, device.cacheKey, plaintext);
  await idbOp("readwrite", (store) => {
    const current = store.get(IDENTITY_KEY);
    current.onsuccess = () => {
      if (current.result?.deviceId === device.deviceId && current.result.gatewayOrigin === device.gatewayOrigin) {
        store.put({ iv, ct, savedAt: Date.now() }, SNAPSHOT_KEY);
      }
    };
  });
}

async function readEncryptedSnapshot(cacheKey) {
  const rec = await idbOp("readonly", (s) => s.get(SNAPSHOT_KEY));
  if (!rec || !rec.iv || !rec.ct) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, cacheKey, rec.ct);
  return { schedule: JSON.parse(fromUtf8(new Uint8Array(plain))), savedAt: rec.savedAt || 0 };
}

async function clearDb() {
  try {
    await idbOp("readwrite", (s) => s.clear());
  } catch {}
}

const ERROR_MESSAGES = {
  claim_invalid: "认领链接无效或已过期，请重新生成",
  claim_used: "该认领链接已被使用，请重新生成",
  claim_expired: "认领链接已过期，请重新生成",
  storage_unavailable: "无法保存本机密钥，请检查存储空间和网站数据权限。链接尚未使用。",
  storage_failed: "本机绑定保存失败，请重开应用。若仍未配对，请用新链接重试。",
  device_revoked: "本机设备绑定已解除，请重新认领",
  device_unknown: "设备未登记或已清除，请重新认领",
  rate_limited: "请求过于频繁，请稍后再试",
  origin_forbidden: "当前网址未被网关授权",
  empty: "暂无待办",
  stale_selection: "待办已变化，请重新扫描",
  invalid_reply: "请补充具体章节或范围",
  invalid_text: "请使用 300 字以内的单行备注",
  invalid_request: "未找到对应记录",
  unavailable: "Mac 暂时无法读取 VA",
};

export function createDirectGateway({ onRevoked, fastStartup = false } = {}) {
  let identity = null;
  let identityLoad = null;
  let sessionToken = "";
  let sessionExpiresAt = 0;
  let online = false;
  let siteMode = "private";
  let authInFlight = null;
  let sessionGeneration = 0;
  const objectUrls = new Set();

  function revokeObjectUrls() {
    for (const url of objectUrls) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    objectUrls.clear();
  }

  async function ensureIdentity() {
    if (identity) return identity;
    const generation = sessionGeneration;
    if (!identityLoad) {
      identityLoad = readIdentity().finally(() => { identityLoad = null; });
    }
    const loaded = await identityLoad;
    if (generation !== sessionGeneration) return null;
    if (!identity && loaded) identity = loaded;
    return identity;
  }

  async function wipeLocal() {
    sessionGeneration += 1;
    identity = null;
    identityLoad = null;
    sessionToken = "";
    sessionExpiresAt = 0;
    online = false;
    authInFlight = null;
    revokeObjectUrls();
    await clearDb();
  }

  function makeError(code, fallbackMessage, status = 0) {
    const err = new Error(ERROR_MESSAGES[code] || fallbackMessage || "本机工作台暂时不可用");
    err.code = code || "gateway_error";
    err.status = status;
    err.definite = status === 400 || status === 403;
    err.authRejected =
      err.code === "device_revoked" ||
      err.code === "device_unknown" ||
      (status === 401 && err.code === "unauthorized");
    return err;
  }

  async function rawFetch(origin, path, { method = "GET", body, headers = {}, timeoutMs = 20000,
                                      contentType = "application/json" } = {}) {
    const reqHeaders = { ...headers };
    if (body !== undefined) reqHeaders["Content-Type"] = contentType;
    return fetch(origin + path, {
      method,
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function authPost(device, path, body, timeoutMs) {
    const options = { method: "POST", body, timeoutMs };
    if (fastStartup && path === "/pages/v1/auth/challenge") {
      const response = await rawFetch(device.gatewayOrigin, path, {
        ...options, contentType: "text/plain;charset=UTF-8",
      });
      if (response.status !== 400) return response;
      const error = await response.clone().json().catch(() => null);
      if (error?.error !== "invalid_content_type") return response;
    }
    return rawFetch(device.gatewayOrigin, path, options);
  }

  async function authenticate(startupCache = null) {
    if (!identity) await ensureIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    if (authInFlight) return authInFlight;
    const device = identity;
    const generation = sessionGeneration;
    const checkIdentity = () => {
      if (identity !== device || sessionGeneration !== generation) {
        throw makeError("device_unknown", "设备未绑定", 401);
      }
    };
    const attempt = (async () => {
      const chRes = await authPost(device, "/pages/v1/auth/challenge", { deviceId: device.deviceId }, 12000);
      const chJson = await chRes.json().catch(() => ({}));
      checkIdentity();
      if (!chRes.ok) {
        const code = chJson.error || "unauthorized";
        if (code === "device_revoked" || code === "device_unknown" || (chRes.status === 401 && code === "unauthorized")) {
          await wipeLocal();
          onRevoked?.(ERROR_MESSAGES[code] || "本机设备绑定已解除");
        }
        throw makeError(code, "设备验证失败，请重试", chRes.status);
      }
      const { challengeId, challenge } = chJson;
      const payload = utf8(`suyue-v5-auth\n${location.origin}\n${device.deviceId}\n${challengeId}\n${challenge}`);
      const sigBuf = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        device.privateKey,
        payload,
      );
      const signature = b64urlEncode(new Uint8Array(sigBuf));
      const body = { deviceId: device.deviceId, challengeId, signature };
      if (startupCache) {
        const version = (await startupCache)?.schedule?.workbench?.syncVersion;
        body.startupVersion = /^\d{1,20}$/.test(version || "") ? String(version) : "";
      }
      checkIdentity();
      const vRes = await rawFetch(device.gatewayOrigin, "/pages/v1/auth/verify", {
        method: "POST",
        body,
        contentType: fastStartup && chJson.simpleAuth === true ? "text/plain;charset=UTF-8" : "application/json",
        timeoutMs: startupCache ? 18000 : 12000,
      });
      const vJson = await vRes.json().catch(() => ({}));
      checkIdentity();
      if (!vRes.ok || !vJson.token) {
        const code = vJson.error || "unauthorized";
        if (code === "device_revoked" || code === "device_unknown" || (vRes.status === 401 && code === "unauthorized")) {
          await wipeLocal();
          onRevoked?.(ERROR_MESSAGES[code] || "本机设备绑定已解除");
        }
        throw makeError(code, "设备验证失败，请重试", vRes.status);
      }
      sessionToken = vJson.token;
      sessionExpiresAt = Date.now() + Math.max(0, (Number(vJson.expiresIn) || 1800) - 30) * 1000;
      if (vJson.label) identity.label = vJson.label;
      online = true;
      return vJson;
    })().finally(() => {
      if (authInFlight === attempt) authInFlight = null;
    });
    authInFlight = attempt;
    return authInFlight;
  }

  async function apiFetch(path, { method = "GET", body, timeoutMs = 20000, expectBlob = false } = {}, retried = false) {
    const generation = sessionGeneration;
    const checkSession = () => {
      if (generation !== sessionGeneration) throw makeError("device_unknown", "设备未绑定", 401);
    };
    if (!identity) await ensureIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    checkSession();
    if (!sessionToken || Date.now() >= sessionExpiresAt) {
      await authenticate();
    }
    checkSession();
    let res;
    try {
      res = await rawFetch(identity.gatewayOrigin, path, {
        method,
        body,
        headers: { Authorization: "Bearer " + sessionToken },
        timeoutMs,
      });
    } catch (cause) {
      online = false;
      const err = new Error(cause?.name === "TimeoutError" ? "请求超时，请核对原批次" : "本机工作台离线或网络不可达");
      err.code = cause?.name === "TimeoutError" ? "timeout" : "offline";
      throw err;
    }
    checkSession();
    if (res.status === 401 && !retried) {
      sessionToken = "";
      sessionExpiresAt = 0;
      await authenticate();
      return apiFetch(path, { method, body, timeoutMs, expectBlob }, true);
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      checkSession();
      const code = errJson.error || "gateway_error";
      if (res.status === 403 && code === "device_revoked") {
        await wipeLocal();
        onRevoked?.(ERROR_MESSAGES.device_revoked);
      }
      throw makeError(code, errJson.error, res.status);
    }
    const payload = await (expectBlob ? res.blob() : res.json());
    checkSession();
    online = true;
    return payload;
  }

  async function hasDevice() {
    if (!identity) await ensureIdentity();
    return Boolean(identity);
  }

  function isActive() {
    return Boolean(identity);
  }

  function getInfo() {
    if (!identity) return null;
    return {
      gatewayOrigin: identity.gatewayOrigin,
      deviceId: identity.deviceId,
      label: identity.label || "本机设备",
      online,
      siteMode,
    };
  }

  async function claim({ gatewayOrigin, token }) {
    if (await hasDevice()) return bootstrap();
    const cleanOrigin = normalizeGatewayOrigin(gatewayOrigin);
    if (!cleanOrigin) throw makeError("origin_forbidden", "网关地址无效", 400);

    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const cacheKey = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const fullJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const publicKeyJwk = { kty: fullJwk.kty, crv: fullJwk.crv, x: fullJwk.x, y: fullJwk.y };

    // Test structured cloning in one transaction before consuming the link.
    // add() also protects an identity created concurrently by another window.
    try {
      const check = await idbOp("readwrite", (s) => {
        s.add({ privateKey: keyPair.privateKey, cacheKey }, "probe");
        const read = s.get("probe");
        s.delete("probe");
        return read;
      });
      if (check?.privateKey?.extractable !== false || check?.cacheKey?.extractable !== false) {
        throw new Error("invalid_keys");
      }
    } catch {
      throw makeError("storage_unavailable");
    }

    let res;
    try {
      res = await rawFetch(cleanOrigin, "/pages/v1/device/claim", {
        method: "POST",
        body: { token, publicKeyJwk },
        timeoutMs: 15000,
      });
    } catch (cause) {
      if (cause?.name === "TimeoutError") {
        throw makeError("claim_timeout", "连接本机工作台超时，请确认 Mac 在线或检查当前网络/代理后点击重试", 0);
      }
      throw makeError("offline", "无法连接本机工作台，请确认 Mac 在线后点击重试", 0);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.deviceId) {
      const code = json.error || "claim_invalid";
      throw makeError(code, "设备认领失败，请检查链接后重试", res.status);
    }
    const device = {
      gatewayOrigin: cleanOrigin,
      deviceId: json.deviceId,
      label: json.label || "本机设备",
      privateKey: keyPair.privateKey,
      publicKey: keyPair.publicKey,
      cacheKey,
    };
    try {
      await idbOp("readwrite", (s) => s.add(device, IDENTITY_KEY));
    } catch {
      throw makeError("storage_failed");
    }
    identity = device;
    sessionToken = "";
    sessionExpiresAt = 0;
    return bootstrap();
  }

  async function readCachedSchedule() {
    if (!identity) await ensureIdentity();
    if (!identity) return null;
    const device = identity;
    const generation = sessionGeneration;
    const cached = await readEncryptedSnapshot(device.cacheKey).catch(() => null);
    if (identity !== device || generation !== sessionGeneration || !cached?.schedule) return null;
    return {
      ok: true,
      cached: true,
      schedule: cached.schedule,
      enableRun: false,
      deviceLabel: identity.label,
      siteMode,
      savedAt: cached.savedAt,
    };
  }

  async function bootstrap({ allowOffline = true } = {}) {
    if (!identity) await ensureIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    const device = identity;
    const generation = sessionGeneration;
    const readCache = () => readEncryptedSnapshot(device.cacheKey).catch(() => null);
    const startupCache = fastStartup ? readCache() : null;
    try {
      let data;
      if (startupCache && navigator.onLine === false) throw makeError("offline");
      if (startupCache && (!sessionToken || Date.now() >= sessionExpiresAt)) {
        data = (await authenticate(startupCache)).bootstrap;
      }
      data ??= await apiFetch("/pages/v1/bootstrap", { method: "GET", timeoutMs: 18000 });
      if (identity !== device || generation !== sessionGeneration ||
          (data.deviceId && data.deviceId !== device.deviceId)) {
        throw makeError("device_unknown", "设备未绑定", 401);
      }
      let schedule = data.schedule;
      if (data.unchanged && startupCache) {
        const cached = (await startupCache)?.schedule;
        if (data.unchanged === cached?.workbench?.syncVersion) schedule = cached;
      }
      if (identity !== device || generation !== sessionGeneration) throw makeError("device_unknown", "设备未绑定", 401);
      if (!schedule) throw makeError("invalid_bootstrap", "课表数据无效", 500);
      online = true;
      siteMode = data.siteMode || "private";
      if (data.deviceLabel) identity.label = data.deviceLabel;
      if (data.schedule) {
        const saved = cacheSnapshot(data.schedule);
        if (!fastStartup) await saved;
      }
      return {
        ok: true,
        offline: false,
        schedule,
        enableRun: Boolean(data.enableRun),
        deviceLabel: identity.label,
        siteMode,
      };
    } catch (err) {
      if (!allowOffline || identity !== device || err?.authRejected ||
          err?.code === "device_revoked" || err?.code === "device_unknown" ||
          (err?.status === 401 && err?.code === "unauthorized") ||
          (err?.status === 403 && err?.code === "origin_forbidden")) {
        throw err;
      }
      online = false;
      const cached = await (startupCache || readCache());
      if (identity === device && generation === sessionGeneration && cached?.schedule) {
        return {
          ok: true,
          offline: true,
          delayed: navigator.onLine !== false,
          schedule: cached.schedule,
          enableRun: false,
          deviceLabel: identity.label,
          siteMode,
          savedAt: cached.savedAt,
        };
      }
      throw err;
    }
  }

  // Background reads must never fall back to an old offline snapshot or
  // overwrite the cache until the caller has accepted the version.
  let cacheWrites = Promise.resolve();
  function cacheSnapshot(schedule) {
    const device = identity;
    cacheWrites = cacheWrites.then(() => {
      if (device && device === identity) return writeEncryptedSnapshot(device, schedule);
    }).catch(() => {});
    return cacheWrites;
  }

  async function request(route, body = {}) {
    if (route === "foreground") {
      if (fastStartup && identity && sessionToken && Date.now() < sessionExpiresAt) {
        const generation = sessionGeneration;
        const response = await rawFetch(identity.gatewayOrigin, "/pages/v1/auth/foreground", {
          method: "POST",
          contentType: "text/plain;charset=UTF-8",
          body: { token: sessionToken, knownVersion: body.knownVersion },
          timeoutMs: 10000,
        });
        const result = await response.json().catch(() => null);
        if (generation !== sessionGeneration) throw makeError("device_unknown", "设备未绑定", 401);
        if (response.ok && result) {
          online = true;
          return result;
        }
        if ((response.status === 403 && result?.error === "device_revoked") ||
            (response.status === 401 && result?.error === "device_unknown")) {
          await wipeLocal();
          onRevoked?.(ERROR_MESSAGES[result.error] || ERROR_MESSAGES.device_revoked);
          throw makeError(result.error, "", response.status);
        }
        if (response.status !== 401 && response.status !== 404) {
          online = false;
          throw makeError(result?.error || "gateway_error", "连接延迟", response.status);
        }
        // 401 (expired session token) or 404 (older gateway): fall through to authenticated changes route.
      }
      return apiFetch("/pages/v1/changes", { timeoutMs: 10000 });
    }
    if (route === "changes") return apiFetch("/pages/v1/changes", { timeoutMs: 10000 });
    if (route === "snapshot") return apiFetch("/pages/v1/bootstrap", { timeoutMs: 18000 });
    if (route === "start") {
      const res = await apiFetch("/pages/v1/run/start", { method: "POST", body, timeoutMs: 25000 });
      return res.data;
    }
    if (route === "receipt") {
      const qs = body?.id ? "?id=" + encodeURIComponent(body.id) : "";
      const res = await apiFetch("/pages/v1/run/receipt" + qs, { method: "GET", timeoutMs: 15000 });
      return res.data;
    }
    if (route === "reply") {
      const res = await apiFetch("/pages/v1/run/reply", { method: "POST", body, timeoutMs: 25000 });
      return res.data;
    }
    if (route === "refresh") {
      const res = await apiFetch("/pages/v1/refresh", { method: "POST", body: {}, timeoutMs: 190000 });
      return res;
    }
    if (route === "answer-map") {
      const res = await apiFetch("/pages/v1/answer-map", { method: "POST", body, timeoutMs: 85000 });
      return res.data;
    }
    if (route === "paper") {
      const params = new URLSearchParams({
        kind: String(body.kind || ""),
        student: String(body.student || ""),
        paper: String(body.paper || ""),
      });
      const res = await apiFetch("/pages/v1/paper?" + params.toString(), { method: "GET", timeoutMs: 45000 });
      return res.data;
    }
    if (route === "class-paper") {
      const params = new URLSearchParams({
        kind: String(body.kind || ""),
        paper: String(body.paper || ""),
      });
      const res = await apiFetch("/pages/v1/class-paper?" + params.toString(), { method: "GET", timeoutMs: 60000 });
      return res.data;
    }
    if (route === "detail") {
      const params = new URLSearchParams({
        kind: String(body.kind || ""),
        params: JSON.stringify(body.params || {}),
      });
      const res = await apiFetch("/pages/v1/detail?" + params.toString(), { method: "GET", timeoutMs: 45000 });
      return res.data;
    }
    if (route === "logout") {
      if (fastStartup) {
        const device = identity;
        const token = sessionToken;
        sessionGeneration += 1;
        authInFlight = null;
        sessionToken = "";
        sessionExpiresAt = 0;
        online = false;
        if (device && token) {
          await rawFetch(device.gatewayOrigin, "/pages/v1/device/logout", {
            method: "POST", body: {}, headers: { Authorization: "Bearer " + token }, timeoutMs: 5000,
          }).catch(() => {});
        }
        return true;
      }
      try {
        await apiFetch("/pages/v1/device/logout", { method: "POST", body: {}, timeoutMs: 5000 });
      } catch {}
      sessionToken = "";
      sessionExpiresAt = 0;
      return true;
    }
    throw makeError("invalid_request", "不支持的接口", 400);
  }

  async function fetchAssetObjectUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return "";
    if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) return rawUrl;
    const path = rawUrl.startsWith("gw-asset://")
      ? "/pages/v1/paper-asset?id=" + encodeURIComponent(rawUrl.slice("gw-asset://".length))
      : "/pages/v1/paper-asset?url=" + encodeURIComponent(rawUrl);
    const blob = await apiFetch(path, { method: "GET", timeoutMs: 30000, expectBlob: true });
    const objUrl = URL.createObjectURL(blob);
    objectUrls.add(objUrl);
    return objUrl;
  }

  async function revokeSelf() {
    if (identity) {
      try {
        await apiFetch("/pages/v1/device/revoke-self", { method: "POST", body: {}, timeoutMs: 8000 });
      } catch {}
    }
    await wipeLocal();
  }

  return {
    hasDevice,
    isActive,
    getInfo,
    claim,
    readCachedSchedule,
    bootstrap,
    cacheSnapshot,
    request,
    fetchAssetObjectUrl,
    revokeSelf,
    wipeLocal,
    revokeObjectUrls,
  };
}

let preparedStartup = null;
let preparedCache = null;
let preparedGateway = null;
let preparedRevoked;

// This module can run before the larger app graph. A claim or explicit lock
// belongs to the app, which alone decides whether to display any result.
if (globalThis.location?.pathname?.startsWith("/suyue-12f/") &&
    globalThis.document && !document.querySelector('meta[name="suyue-mode"],meta[name="suyue-gateway"]') &&
    !location.hash.startsWith("#claim=")) {
  try {
    if (!localStorage.getItem(DIRECT_LOCK_KEY) && !sessionStorage.getItem(PENDING_CLAIM_KEY)) {
      preparedGateway = createDirectGateway({ fastStartup: true, onRevoked: reason => preparedRevoked?.(reason) });
      const foundPromise = preparedGateway.hasDevice();
      preparedCache = foundPromise
        .then(found => found ? preparedGateway.readCachedSchedule() : null)
        .catch(() => null);
      preparedStartup = foundPromise
        .then(found => found ? preparedGateway.bootstrap() : null)
        .then(value => ({ value }), error => ({ error }));
    }
  } catch {}
}

export function takePreparedStartup(onRevoked) {
  if (!preparedGateway) return null;
  preparedRevoked = onRevoked;
  return { gateway: preparedGateway, cache: preparedCache, result: preparedStartup };
}
