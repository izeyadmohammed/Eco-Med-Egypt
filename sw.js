// sw.js — يخلّي صفحة المستشفى تفتح بدون إنترنت (الملفات فقط، البيانات في offline.js)
const CACHE = "ecomed-shell-v3";
const SHELL = ["hospital.html", "hospital.js", "offline.js", "notify.js", "common.js", "style.css", "index.html", "auth.js"];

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
  const isHome = req.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html");
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok && SHELL.some(f => url.pathname.endsWith("/" + f) || (f === "hospital.html" && url.pathname === "/hospital") || (f === "index.html" && url.pathname === "/"))) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => {
        // فتح التطبيق من الصفر بدون نت: لو المستشفى مسجّل دخول افتح صفحتها مباشرة
        if (isHome) {
          return caches.match("/__hospital-session").then(s =>
            caches.match(s ? "/hospital.html" : "/index.html", { ignoreSearch: true })
          ).then(hit => hit || caches.match("/index.html", { ignoreSearch: true }))
            .then(hit => hit || Response.error());
        }
        return caches.match(req, { ignoreSearch: true }).then(hit => hit || Response.error());
      })
  );
});
