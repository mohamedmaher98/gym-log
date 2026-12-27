/* Service worker: cache-first for everything. Bump VERSION on every release
   so the old cache is dropped and phones pick up the new files. */
const VERSION = "1.2.1";
const CACHE = "gym-log-" + VERSION;
const ASSETS = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "manifest.json",
  "data/plan.json",
  "icons/logo.svg",
  "icons/hero.svg",
  "fonts/Tajawal-Regular.ttf",
  "fonts/Tajawal-Medium.ttf",
  "fonts/Tajawal-Bold.ttf",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "gifs/t/0194.png",
  "gifs/t/0201.png",
  "gifs/t/0203.png",
  "gifs/t/0238.png",
  "gifs/t/0276.png",
  "gifs/t/0313.png",
  "gifs/t/0314.png",
  "gifs/t/0318.png",
  "gifs/t/0334.png",
  "gifs/t/0577.png",
  "gifs/t/0585.png",
  "gifs/t/0594.png",
  "gifs/t/0596.png",
  "gifs/t/0597.png",
  "gifs/t/0599.png",
  "gifs/t/0602.png",
  "gifs/t/0739.png",
  "gifs/t/0861.png",
  "gifs/t/1349.png",
  "gifs/t/1627.png",
  "gifs/0194.gif",
  "gifs/0201.gif",
  "gifs/0203.gif",
  "gifs/0238.gif",
  "gifs/0257.gif",
  "gifs/0276.gif",
  "gifs/0313.gif",
  "gifs/0314.gif",
  "gifs/0318.gif",
  "gifs/0334.gif",
  "gifs/0577.gif",
  "gifs/0585.gif",
  "gifs/0594.gif",
  "gifs/0596.gif",
  "gifs/0597.gif",
  "gifs/0599.gif",
  "gifs/0602.gif",
  "gifs/0669.gif",
  "gifs/0739.gif",
  "gifs/0861.gif",
  "gifs/1167.gif",
  "gifs/1346.gif",
  "gifs/1349.gif",
  "gifs/1365.gif",
  "gifs/1377.gif",
  "gifs/1424.gif",
  "gifs/1428.gif",
  "gifs/1409.gif",
  "gifs/1511.gif",
  "gifs/1512.gif",
  "gifs/1627.gif",
  "gifs/2368.gif",
  "gifs/3013.gif",
  "gifs/3021.gif",
  "gifs/3119.gif",
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.indexOf("gym-log-") === 0 && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // the app never calls other origins
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => req.mode === "navigate" ? caches.match("index.html") : Response.error());
    })
  );
});

// Rest-timer notification (shown by the page when the timer ends while it is hidden): tap = back to the app
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) if ("focus" in c) return c.focus();
      return self.clients.openWindow ? self.clients.openWindow("./#session") : null;
    })
  );
});
