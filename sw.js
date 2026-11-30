const CACHE_NAME = "certiscan-drive-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./config.js",
  "./manifest.json",
  "./assets/icon.svg",
  "./js/app.js",
  "./js/storage.js",
  "./js/naming.js",
  "./js/auth.js",
  "./js/drive.js",
  "./js/scanner.js",
  "./js/ai-ocr.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    // Bypass Google APIs, Gemini API, and CDN requests so auth & uploads are never intercepted
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined);
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
