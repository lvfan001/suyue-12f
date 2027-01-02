const SHELL_RELEASE = "suyue-12f-shell-v5.6.2";
const SHELL_VERSION = SHELL_RELEASE.split("-v").at(-1);
// Older workers delete any unrecognized cache starting with "suyue-12f-".
const lite = new URL(self.registration.scope).pathname === "/suyue-12f-lite/";
const SHELL_CACHE = lite ? `pwa-lite-${SHELL_RELEASE}` : `pwa-${SHELL_RELEASE}`;
const DATA_CACHE = lite ? "lite:suyue-12f-data-v1" : "suyue-12f-data-v1";

function scopedUrl(path) {
  return new URL(path, self.registration.scope).href;
}

const VERSIONED_PATHS = [
  "./kit/theme.css", "./kit/parts.css", "./kit/dial.js", "./css/schedule.css",
  "./js/install.js",
  "./js/studio.js",
  "./js/receipts.js",
  "./js/direct-gateway.js",
  "./css/mineral.css",

  "./index.html",
  "./manifest.webmanifest",
  "./css/tokens.css",
  "./css/app.css",
  "./js/floorplan-data.js",
  "./js/crypto.js",
  "./js/proxy-client.js",
  "./js/preferences.js",
  "./js/routing.js",
  "./js/pdf.js",
  "./js/milestones.js",
  "./js/timeline.js",
  "./js/analytics.js",
  "./js/workbench.js",
  "./js/app.js",
];
const RELEASE_STAMPED_PATHS = new Set([
  "./kit/parts.css",
  "./css/schedule.css",
  "./js/install.js", "./js/studio.js", "./js/receipts.js", "./js/direct-gateway.js", "./css/mineral.css",
  "./index.html", "./css/tokens.css", "./css/app.css", "./js/routing.js", "./js/app.js",
  "./js/crypto.js", "./js/proxy-client.js", "./js/preferences.js", "./js/pdf.js", "./js/milestones.js", "./js/timeline.js",
  "./js/analytics.js", "./js/workbench.js",
]);
const ICON_PATHS = [
  "./icons/crystal-mark-dark.png",
  "./icons/crystal-mark-light.png",
];
const RUNTIME_ASSET_PATHS = [
  "./kit/art/chem-dark/ambient.webp",
  "./kit/art/chem-dark/header.webp",
  "./kit/art/chem-light/ambient.webp",
  "./kit/art/chem-light/header.webp",
  "./kit/art/econ-dark/ambient.webp",
  "./kit/art/econ-dark/header.webp",
  "./kit/art/econ-light/ambient.webp",
  "./kit/art/econ-light/header.webp",
  "./kit/art/green/ambient.webp",
  "./kit/art/green/header.webp",
  "./kit/motifs/chem-dark/column.svg",
  "./kit/motifs/chem-dark/corner.svg",
  "./kit/motifs/chem-dark/footer.svg",
  "./kit/motifs/chem-dark/glyph.svg",
  "./kit/motifs/chem-dark/lattice.svg",
  "./kit/motifs/chem-dark/rail.svg",
  "./kit/motifs/chem-dark/strip.svg",
  "./kit/motifs/chem-light/column.svg",
  "./kit/motifs/chem-light/corner.svg",
  "./kit/motifs/chem-light/footer.svg",
  "./kit/motifs/chem-light/glyph.svg",
  "./kit/motifs/chem-light/lattice.svg",
  "./kit/motifs/chem-light/rail.svg",
  "./kit/motifs/econ-dark/bars.svg",
  "./kit/motifs/econ-dark/column.svg",
  "./kit/motifs/econ-dark/corner.svg",
  "./kit/motifs/econ-dark/footer.svg",
  "./kit/motifs/econ-dark/glyph.svg",
  "./kit/motifs/econ-dark/grid.svg",
  "./kit/motifs/econ-dark/lorenz.svg",
  "./kit/motifs/econ-light/bars.svg",
  "./kit/motifs/econ-light/column.svg",
  "./kit/motifs/econ-light/corner.svg",
  "./kit/motifs/econ-light/footer.svg",
  "./kit/motifs/econ-light/glyph.svg",
  "./kit/motifs/econ-light/grid.svg",
  "./kit/motifs/econ-light/lorenz.svg",
  "./kit/motifs/green/corner.svg",
  "./kit/motifs/green/footer.svg",
  "./kit/motifs/green/glyph.svg",
  "./kit/motifs/green/rail.svg",
  "./icons/crystal-mark.png",
  "./icons/crystal-favicon.png",
  "./icons/crystal-apple-touch.png",
  "./icons/crystal-192.png",
  "./icons/crystal-512.png",
  "./icons/crystal-maskable-512.png",
];

const versionedUrl = (path) => scopedUrl(`${path}?v=${SHELL_VERSION}`);
const INDEX = versionedUrl("./index.html");
const SHELL_URLS = new Set([...VERSIONED_PATHS.map(versionedUrl), ...ICON_PATHS.map(scopedUrl)]);
const RUNTIME_ASSET_URLS = new Set(RUNTIME_ASSET_PATHS.map(scopedUrl));
const DATA_URL = scopedUrl("./data/schedule.enc.json");

async function installShell() {
  // Validate all responses before exposing the new shell to any client.
  const assets = await Promise.all([
    ...VERSIONED_PATHS.map(path => [versionedUrl(path), RELEASE_STAMPED_PATHS.has(path)]),
    ...ICON_PATHS.map(path => [scopedUrl(path), false]),
  ].map(async ([url, stamped]) => {
    const response = await fetch(url, { cache: "reload" });
    if (!response.ok) throw new Error(`shell_fetch_${response.status}`);
    // Drain each stream before waiting for the rest. Mobile HTTP connection pools are small.
    const bytes = await response.arrayBuffer();
    if (stamped && !new TextDecoder().decode(bytes).includes(`suyue-shell-v${SHELL_VERSION}`)) {
      throw new Error("shell_release_mismatch");
    }
    const headers = new Headers(response.headers);
    headers.delete("Content-Encoding");
    headers.delete("Content-Length");
    return [url, new Response(bytes, {headers})];
  }));
  const cache = await caches.open(SHELL_CACHE);
  try {
    for (const [url, response] of assets) await cache.put(url, response);
  } catch (error) {
    await caches.delete(SHELL_CACHE);
    throw error;
  }
  await self.skipWaiting();
}

self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => {
      if (!lite && key.startsWith("pwa-lite-")) return false;
      const match = /^(?:pwa-(?:lite-)?)?suyue-12f-shell-v(\d+(?:\.\d+\.\d+)?)$/.exec(key);
      if (!match || key === SHELL_CACHE) return false;
      // Single-number releases predate the semver series.
      if (!match[1].includes(".")) return true;
      const installed = match[1].split(".").map(Number);
      const current = SHELL_VERSION.split(".").map(Number);
      const firstDifference = installed.findIndex((part, index) => part !== current[index]);
      return firstDifference !== -1 && installed[firstDifference] < current[firstDifference];
    }).map(async key => {
      // Both v4.1.3 workers used the same cache name. The sibling may still
      // be offline on that version, so retire only entries in our own scope.
      const cache = await caches.open(key);
      const owned = (await cache.keys()).filter(req => req.url.startsWith(self.registration.scope));
      await Promise.all(owned.map(req => cache.delete(req)));
      if (!(await cache.keys()).length) await caches.delete(key);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener("notificationclick", (event) => {
  if (event.notification.tag !== "suyue-route-unavailable") return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const target = windows.find(({ url }) => url.startsWith(self.registration.scope));
    if (target) await target.focus();
    else await self.clients.openWindow(self.registration.scope);
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "GET_SHELL_RELEASE") event.ports[0]?.postMessage(SHELL_VERSION);
});

async function readPublishedData(request) {
  // Only the decrypting client can authenticate and store a usable copy.
  let response;
  try {
    response = await fetch(new Request(request, { cache: "no-store" }));
    if (response.ok) return response;
  } catch {
    // Serve the last authenticated envelope while offline.
  }
  const cache = await caches.open(DATA_CACHE);
  return (await cache.match(DATA_URL)) || response || new Response(
    JSON.stringify({ error: "offline" }),
    { status: 503, headers: { "Content-Type": "application/json" } },
  );
}

async function readInstalledShell(key, request) {
  const cache = await caches.open(SHELL_CACHE);
  return (await cache.match(key)) || fetch(request);
}

async function readRuntimeAsset(key, request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(key);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const clone = response.clone();
      cache.put(key, clone).catch(() => {});
    }
    return response;
  } catch {
    return new Response("", { status: 503 });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin + url.pathname === DATA_URL) {
    // Explicit checks must report a network failure even when offline unlock is possible.
    if (!url.searchParams.has("fresh")) event.respondWith(readPublishedData(request));
  } else if (request.mode === "navigate" && [scopedUrl("./"), scopedUrl("./index.html")].includes(url.origin + url.pathname)) {
    // Keep serving this complete release until the next worker has installed.
    event.respondWith(readInstalledShell(INDEX, request));
  } else if (SHELL_URLS.has(url.href)) {
    event.respondWith(readInstalledShell(url.href, request));
  } else if (RUNTIME_ASSET_URLS.has(url.href)) {
    event.respondWith(readRuntimeAsset(url.href, request));
  }
});
