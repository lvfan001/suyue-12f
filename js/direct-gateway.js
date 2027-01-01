/* suyue-shell-v5.4.4 */
const LITE_PREFIX = globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "";
const DB_NAME = LITE_PREFIX + "suyue-direct-device-v1";
export const PENDING_CLAIM_KEY = LITE_PREFIX + "suyue-pending-claim-v1";
const DB_VERSION = 1;
const STORE_NAME = "device";
const IDENTITY_KEY = "identity";
const SNAPSHOT_KEY = "snapshot";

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

async function writeEncryptedSnapshot(cacheKey, schedule) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = utf8(JSON.stringify(schedule));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cacheKey, plaintext);
  await idbOp("readwrite", (s) => s.put({ iv, ct, savedAt: Date.now() }, SNAPSHOT_KEY));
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

export function createDirectGateway({ onRevoked } = {}) {
  let identity = null;
  let sessionToken = "";
  let sessionExpiresAt = 0;
  let online = false;
  let siteMode = "private";
  let authInFlight = null;
  const objectUrls = new Set();

  function revokeObjectUrls() {
    for (const url of objectUrls) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    objectUrls.clear();
  }

  async function wipeLocal() {
    identity = null;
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
    return err;
  }

  async function rawFetch(origin, path, { method = "GET", body, headers = {}, timeoutMs = 20000 } = {}) {
    const reqHeaders = { ...headers };
    if (body !== undefined) reqHeaders["Content-Type"] = "application/json";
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

  async function authenticate() {
    if (!identity) identity = await readIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    if (authInFlight) return authInFlight;
    authInFlight = (async () => {
      const chRes = await rawFetch(identity.gatewayOrigin, "/pages/v1/auth/challenge", {
        method: "POST",
        body: { deviceId: identity.deviceId },
        timeoutMs: 12000,
      });
      const chJson = await chRes.json().catch(() => ({}));
      if (!chRes.ok) {
        const code = chJson.error || "unauthorized";
        if (code === "device_revoked" || code === "device_unknown") {
          await wipeLocal();
          onRevoked?.(ERROR_MESSAGES[code] || "本机设备绑定已解除");
        }
        throw makeError(code, "设备验证失败，请重试", chRes.status);
      }
      const { challengeId, challenge } = chJson;
      const payload = utf8(`suyue-v5-auth\n${location.origin}\n${identity.deviceId}\n${challengeId}\n${challenge}`);
      const sigBuf = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        identity.privateKey,
        payload,
      );
      const signature = b64urlEncode(new Uint8Array(sigBuf));
      const vRes = await rawFetch(identity.gatewayOrigin, "/pages/v1/auth/verify", {
        method: "POST",
        body: { deviceId: identity.deviceId, challengeId, signature },
        timeoutMs: 12000,
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok || !vJson.token) {
        const code = vJson.error || "unauthorized";
        if (code === "device_revoked") {
          await wipeLocal();
          onRevoked?.(ERROR_MESSAGES.device_revoked);
        }
        throw makeError(code, "设备验证失败，请重试", vRes.status);
      }
      sessionToken = vJson.token;
      sessionExpiresAt = Date.now() + Math.max(60, (Number(vJson.expiresIn) || 1800) - 30) * 1000;
      if (vJson.label) identity.label = vJson.label;
      online = true;
      return sessionToken;
    })().finally(() => {
      authInFlight = null;
    });
    return authInFlight;
  }

  async function apiFetch(path, { method = "GET", body, timeoutMs = 20000, expectBlob = false } = {}, retried = false) {
    if (!identity) identity = await readIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    if (!sessionToken || Date.now() >= sessionExpiresAt) {
      await authenticate();
    }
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
    if (res.status === 401 && !retried) {
      sessionToken = "";
      sessionExpiresAt = 0;
      await authenticate();
      return apiFetch(path, { method, body, timeoutMs, expectBlob }, true);
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const code = errJson.error || "gateway_error";
      if (res.status === 403 && code === "device_revoked") {
        await wipeLocal();
        onRevoked?.(ERROR_MESSAGES.device_revoked);
      }
      throw makeError(code, errJson.error, res.status);
    }
    online = true;
    if (expectBlob) return res.blob();
    return res.json();
  }

  async function hasDevice() {
    if (!identity) identity = await readIdentity();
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

  async function bootstrap() {
    if (!identity) identity = await readIdentity();
    if (!identity) throw makeError("device_unknown", "设备未绑定", 401);
    try {
      const data = await apiFetch("/pages/v1/bootstrap", { method: "GET", timeoutMs: 18000 });
      if (!data?.schedule) throw makeError("invalid_bootstrap", "课表数据无效", 500);
      online = true;
      siteMode = data.siteMode || "private";
      if (data.deviceLabel) identity.label = data.deviceLabel;
      try {
        await writeEncryptedSnapshot(identity.cacheKey, data.schedule);
      } catch {}
      return {
        ok: true,
        offline: false,
        schedule: data.schedule,
        enableRun: Boolean(data.enableRun),
        deviceLabel: identity.label,
        siteMode,
      };
    } catch (err) {
      if (err?.code === "device_revoked" || err?.code === "device_unknown") throw err;
      online = false;
      const cached = await readEncryptedSnapshot(identity.cacheKey).catch(() => null);
      if (cached?.schedule) {
        return {
          ok: true,
          offline: true,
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
    const key = identity?.cacheKey;
    cacheWrites = cacheWrites.then(() => {
      if (key && key === identity?.cacheKey) return writeEncryptedSnapshot(key, schedule);
    }).catch(() => {});
    return cacheWrites;
  }

  async function request(route, body = {}) {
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
    bootstrap,
    cacheSnapshot,
    request,
    fetchAssetObjectUrl,
    revokeSelf,
    wipeLocal,
    revokeObjectUrls,
  };
}
