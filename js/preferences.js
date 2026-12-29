/* suyue-shell-v5.1.0 */
const ENDPOINT = "https://suyue-12f-preferences.suyue-12f-lvfan.workers.dev/v1/preferences";
const LEGACY_KEY = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-favorite-rooms";
const LOCAL_KEY = (globalThis.location?.pathname?.startsWith("/suyue-12f-lite/") ? "lite:" : "") + "suyue-12f-preferences-v1";
const decode = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));

async function seal(key, values) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(values));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function open(key, payload) {
  const bytes = decode(payload);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

export function createPreferences(roomIds, flags, onChange, onStatus) {
  const allowed = new Set([...roomIds, ...flags]);
  const valid = obj => obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.entries(obj).every(([k, v]) => allowed.has(k) && typeof v === "boolean");
  let values = {};
  let pending = {};
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_KEY));
    if (valid(saved?.values) && valid(saved?.pending)) {
      ({ values, pending } = saved);
    } else {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
      if (Array.isArray(legacy)) {
        for (const id of legacy) if (roomIds.includes(id)) values[id] = true;
      }
    }
  } catch { /* Local storage is optional. */ }
  onChange(values);

  let session;
  function save() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ values, pending }));
      localStorage.removeItem(LEGACY_KEY);
    } catch { /* Keep the current session usable without local storage. */ }
  }

  async function request(client, payload, revision) {
    const controller = new AbortController();
    client.controller = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    const headers = { Authorization: "Bearer " + client.token };
    if (payload) headers["If-Match"] = '"' + revision + '"';
    try {
      const response = await fetch(ENDPOINT, {
        method: payload ? "PUT" : "GET", body: payload, headers, signal: controller.signal,
        cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
      });
      if (payload && response.status === 412) return false;
      if (!response.ok) throw new Error("preferences_unavailable");
      return payload ? true : await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function reconcile(client) {
    const key = await client.key;
    for (let attempt = 0; attempt < 4 && session === client; attempt++) {
      const { revision, payload } = await request(client);
      const remote = revision === 0 && payload === null ? {} : await open(key, payload);
      if (session !== client) return;
      if (!valid(remote) || !Number.isSafeInteger(revision)) throw new Error("invalid_preferences");
      // Keep legacy stars missing on the server. Explicit false values represent removals.
      const edits = { ...pending };
      const merged = { ...values, ...remote, ...edits };
      if (Object.keys(merged).some(k => merged[k] !== remote[k])) {
        const encrypted = await seal(key, merged);
        if (session !== client) return;
        if (!await request(client, encrypted, revision)) continue;
        if (session !== client) return;
      }
      // A local edit during the PUT must survive until its own acknowledgement.
      for (const k of Object.keys(edits)) if (pending[k] === edits[k]) delete pending[k];
      const next = { ...merged, ...pending };
      const changed = Object.keys(next).some(k => values[k] !== next[k]);
      values = next;
      save();
      if (changed) onChange(values);
      onStatus(Object.keys(pending).length ? "待同步" : "已同步");
      return;
    }
    throw new Error("preferences_conflict");
  }

  async function sync() {
    const client = session;
    if (!client) return;
    if (!navigator.onLine) return onStatus("离线 · 联网后同步");
    if (client.busy) {
      client.again = true;
      return;
    }
    client.busy = true;
    try {
      await reconcile(client);
    } catch {
      if (client === session) onStatus("待同步 · 自动重试");
    } finally {
      client.busy = false;
      if (client.again && client === session) {
        client.again = false;
        void sync();
      }
    }
  }
  function visibleSync() {
    if (document.visibilityState === "visible") void sync();
  }
  function disconnect() {
    if (!session) return;
    clearInterval(session.timer);
    session.controller?.abort();
    session = null;
    window.removeEventListener("online", sync);
    document.removeEventListener("visibilitychange", visibleSync);
  }
  function connect(config) {
    disconnect();
    if (!config) return onStatus("仅本机");
    session = {
      token: config.token,
      key: crypto.subtle.importKey("raw", decode(config.key), "AES-GCM", false, ["encrypt", "decrypt"]),
      timer: setInterval(visibleSync, 15000),
    };
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", visibleSync);
    onStatus("同步中");
    void sync();
  }
  function set(k, v) {
    if (!allowed.has(k) || typeof v !== "boolean") return;
    values[k] = pending[k] = v;
    save();
    if (session) {
      onStatus("待同步");
      void sync();
    }
  }
  return { connect, disconnect, set, sync };
}
