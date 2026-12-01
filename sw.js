// sw.js — يخلّي صفحة المستشفى تفتح بدون إنترنت (الملفات فقط، البيانات في offline.js)
const CACHE = "ecomed-shell-v2";
const SHELL = ["hospital.html", "hospital.js", "offline.js", "notify.js", "common.js", "style.css"];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: "reload" })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // الشبكة أولاً (عشان أي نسخة جديدة تظهر فوراً)، والكاش لما النت يقطع
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok && SHELL.some(f => url.pathname.endsWith("/" + f) || (f === "hospital.html" && url.pathname === "/hospital"))) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || Response.error()))
  );
});
