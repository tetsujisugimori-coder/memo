/* global importScripts, MEMO_OFFLINE_SHELL */
importScripts("offline-shell-manifest.js");

const root = new URL(self.registration.scope);
const manifest = MEMO_OFFLINE_SHELL;
const prefix = "memo-nexus-offline:" + root.pathname + ":";
const activeName = prefix + manifest.revision;
const files = new Map(Object.entries(manifest.files).map(([url, fingerprint]) => [new URL(url, root).href, fingerprint]));
const main = new URL("index.html", root).href;
const completed = new URL("__offline_release_complete__", root).href;

async function matches(response, fingerprint, url) {
  if (!response?.ok || response.redirected) return false;
  const path = new URL(url).pathname;
  const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  const expected = path.endsWith(".html") ? /^text\/html$/ : path.endsWith(".css") ? /^text\/css$/
    : /^(?:text|application)\/(?:x-)?(?:javascript|ecmascript)$/;
  if (!expected.test(type ?? "")) return false;
  const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") === fingerprint;
}

self.addEventListener("install", (event) => event.waitUntil((async () => {
  const cache = await caches.open(activeName);
  // A reinstall can share this immutable revision with an active worker.
  // In that case the already-verified release must remain available.
  if (await verifyRelease()) return;
  for (const [url, fingerprint] of files) {
    const response = await fetch(url, { cache: "reload", redirect: "error", credentials: "same-origin" });
    if (!await matches(response, fingerprint, url)) throw new Error("Incomplete offline release");
    await cache.put(url, response);
  }
  await cache.put(completed, new Response(manifest.revision));
})()));

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== root.origin) return;
  if (request.mode === "navigate" && (url.pathname === root.pathname || url.pathname === new URL(main).pathname)) {
    event.respondWith(serveMain());
  } else if (files.has(url.href)) {
    event.respondWith(serveAsset(url.href));
  }
});

async function asset(cache, url) {
  const response = await cache.match(url);
  if (await matches(response, files.get(url), url)) return response;
  // Repair only with bytes from the same version. A later release uses a new cache.
  try {
    const remote = await fetch(url, { cache: "reload", redirect: "error", credentials: "same-origin" });
    if (await matches(remote, files.get(url), url)) {
      await cache.put(url, remote.clone());
      return remote;
    }
  } catch { /* Offline or unavailable. */ }
  return null;
}

async function serveAsset(url) {
  return await asset(await caches.open(activeName), url) ?? Response.error();
}

async function verifyRelease() {
  const cache = await caches.open(activeName);
  const marker = await cache.match(completed);
  if (await marker?.text() !== manifest.revision) return false;
  for (const url of files.keys()) if (!await asset(cache, url)) return false;
  return true;
}

async function serveMain() {
  if (await verifyRelease()) return serveAsset(main);
  return new Response("オフライン起動用の資源が不足しています。通信を復帰してからもう一度開いてください。ブラウザの保存データは削除しないでください。", {
    status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

self.addEventListener("message", (event) => {
  if (event.data === "verify-offline-shell" && event.ports[0]) {
    event.waitUntil(verifyRelease().then(
      (ready) => event.ports[0].postMessage({ ready, revision: manifest.revision }),
      () => event.ports[0].postMessage({ ready: false, revision: manifest.revision }),
    ));
  }
});
