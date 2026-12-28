const APP_VERSION = 8;
const CACHE_NAME = `karteikarten-v${APP_VERSION}`;
const APP_FILES = ["index.html", "styles.css", "app.js", "manifest.json", "icon.svg"]
  .map((file) => new URL(`${file}?v=${APP_VERSION}`, self.registration.scope).href);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then(async (cache) => {
    await cache.addAll(APP_FILES);
    const rootUrl = new URL(self.registration.scope);
    const latestRootUrl = new URL(`?v=${APP_VERSION}`, rootUrl);
    const response = await fetch(latestRootUrl);
    if (!response.ok) throw new Error(`App-Startseite konnte nicht vorgeladen werden: ${response.status}`);
    await cache.put(rootUrl, response);
  }));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys
      .filter((key) => key.startsWith("karteikarten-") && key !== CACHE_NAME)
      .map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(caches.match(event.request).then((cached) =>
    cached || fetch(event.request).then((response) => {
      if (response.ok && new URL(event.request.url).origin === self.location.origin) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      }
      return response;
    })
  ));
});
