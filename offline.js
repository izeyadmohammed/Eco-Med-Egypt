// offline.js — طلبات المستشفى بدون إنترنت: الطلب يتخزن على الجهاز ويتبعت أول ما النت يرجع.
// بيلف window.apiFetch من common.js، فمفيش تغيير في باقي منطق الصفحة.
(function () {
  if (typeof window.apiFetch !== "function") return;
  const realFetch = window.apiFetch;
  const LS = localStorage;
  const CACHE_PREFIX = "ecoCache:";
  const OUTBOX_PREFIX = "ecoOutbox:";
  const READ_PATHS = ["/api/auth/me", "/api/requests", "/api/wallet", "/api/leaderboard"];

  window.STATUS = window.STATUS || {};
  STATUS.queued = "⏳ في انتظار الإرسال";
  STATUS.queued_failed = "⚠️ تعذّر الإرسال";

  const st = document.createElement("style");
  st.textContent = ".status-queued{background:rgba(245,158,11,.18);color:#b45309}.status-queued_failed{background:rgba(239,68,68,.16);color:#b91c1c}.offline-banner{position:sticky;top:0;z-index:50;background:#b45309;color:#fff;text-align:center;padding:6px 10px;font-size:14px}";
  document.head.appendChild(st);

  const jget = (k, d) => { try { return JSON.parse(LS.getItem(k)) ?? d; } catch { return d; } };
  const jset = (k, v) => { try { LS.setItem(k, JSON.stringify(v)); } catch {} };
  const isNetErr = err => !err || err.status === undefined;
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12));

  const lastUserId = () => LS.getItem(CACHE_PREFIX + "uid");
  const outboxKey = () => OUTBOX_PREFIX + (lastUserId() || "anon");
  const getOutbox = () => jget(outboxKey(), []);
  const setOutbox = list => jset(outboxKey(), list);

  function banner() {
    let b = document.getElementById("offlineBanner");
    const pending = getOutbox().filter(i => !i.failed).length;
    const off = navigator.onLine === false;
    if (!off && !pending) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement("div");
      b.id = "offlineBanner";
      b.className = "offline-banner";
      document.body.prepend(b);
    }
    b.textContent = (off ? "📴 لا يوجد اتصال بالإنترنت. " : "") +
      (pending ? `${pending} طلب في انتظار الإرسال، وسيُرسل تلقائياً عند عودة الاتصال.` : "يمكنك تسجيل طلبات وستُرسل عند عودة الاتصال.");
  }

  function estimate(item) {
    const me = jget(CACHE_PREFIX + "/api/auth/me", null);
    const w = jget(CACHE_PREFIX + "/api/wallet", {});
    const calc = window.previewInvoiceCalc({
      wasteType: item.waste_type, quantity: item.quantity, priority: item.priority,
      vehicleType: item.vehicle_type,
      hospitalType: (me && me.user && me.user.hospital_type) || "private",
      discountPercent: (w.discountInfo && w.discountInfo.discountPercent) || 0
    });
    return calc ? calc.totalAmount : 0;
  }

  function fakeRequest(item) {
    const me = jget(CACHE_PREFIX + "/api/auth/me", null);
    return {
      id: "queued-" + item.client_id,
      hospital_name: me && me.user ? me.user.name : "",
      waste_type: item.waste_type, vehicle_type: item.vehicle_type,
      quantity: item.quantity, priority: item.priority,
      notes: (item.failed ? "⚠️ " + item.failed + (item.notes ? " — " : "") : "") + (item.notes || ""),
      status: item.failed ? "queued_failed" : "queued",
      created_at: item.created_at,
      invoice_total: item.estimate, discount_amount: 0,
      transport_company_name: null, queued: true
    };
  }

  function queuedTotal() {
    return getOutbox().filter(i => !i.failed).reduce((s, i) => s + (i.estimate || 0), 0);
  }

  function withQueued(path, data) {
    if (path === "/api/requests" && data) {
      const q = getOutbox().map(fakeRequest);
      return { ...data, requests: [...q, ...(data.requests || [])] };
    }
    if (path === "/api/wallet" && data) {
      return { ...data, balance: Math.round(((data.balance || 0) - queuedTotal()) * 100) / 100 };
    }
    return data;
  }

  let flushing = false;
  async function flush() {
    if (flushing || navigator.onLine === false || !lastUserId()) return;
    const items = getOutbox().filter(i => !i.failed);
    if (!items.length) return;
    flushing = true;
    let sent = 0;
    try {
      for (const it of items) {
        try {
          await realFetch("/api/requests", {
            method: "POST",
            body: JSON.stringify({
              client_id: it.client_id, waste_type: it.waste_type, vehicle_type: it.vehicle_type,
              quantity: it.quantity, priority: it.priority, notes: it.notes
            })
          });
          setOutbox(getOutbox().filter(x => x.client_id !== it.client_id));
          sent++;
        } catch (err) {
          if (isNetErr(err) || err.status === 401 || err.status === 403 || err.status >= 500 || err.status === 429) break;
          // رفض نهائي من الخادم (مثلاً الرصيد غير كافٍ): نعلّمه ونوقف إعادة المحاولة
          setOutbox(getOutbox().map(x => x.client_id === it.client_id ? { ...x, failed: err.message || "رفض الخادم الطلب" } : x));
          if (window.toast) toast("تعذّر إرسال طلب مسجّل بدون إنترنت: " + (err.message || ""), "error", 6000);
        }
      }
    } finally {
      flushing = false;
      banner();
    }
    if (sent && window.toast) toast(`تم إرسال ${sent} طلب كانت في الانتظار`, "success", 5000);
  }

  // علامة يقرأها sw.js: مستشفى مسجّل دخول، فيفتح التطبيق على صفحتها بدون نت
  function markSession(on) {
    try {
      if (!window.caches) return Promise.resolve();
      if (on) return caches.open("ecomed-session").then(c => c.put("/__hospital-session", new Response("1"))).catch(() => {});
      return caches.delete("ecomed-session").catch(() => {});
    } catch { return Promise.resolve(); }
  }

  window.apiFetch = async function (url, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const path = String(url).split("?")[0];

    if (method === "GET" && READ_PATHS.includes(path)) {
      try {
        const data = await realFetch(url, options);
        jset(CACHE_PREFIX + path, data);
        if (path === "/api/auth/me" && data && data.user) {
          LS.setItem(CACHE_PREFIX + "uid", String(data.user.id));
          markSession(data.user.role === "hospital");
        }
        if (path === "/api/requests" || path === "/api/wallet") flush();
        banner();
        return withQueued(path, data);
      } catch (err) {
        if (!isNetErr(err)) {
          if (path === "/api/auth/me" && (err.status === 401 || err.status === 403)) await markSession(false); // الجلسة انتهت
          throw err;
        }
        const cached = jget(CACHE_PREFIX + path, null);
        if (!cached) throw err;
        banner();
        return withQueued(path, cached);
      }
    }

    if (method === "POST" && path === "/api/requests") {
      let payload = {};
      try { payload = JSON.parse(options.body || "{}"); } catch {}
      const client_id = newId();
      const body = JSON.stringify({ ...payload, client_id });
      const queue = async () => {
        const w = jget(CACHE_PREFIX + "/api/wallet", null);
        const item = {
          client_id, waste_type: payload.waste_type, vehicle_type: payload.vehicle_type,
          quantity: payload.quantity, priority: payload.priority, notes: payload.notes || "",
          created_at: new Date().toISOString()
        };
        item.estimate = estimate(item);
        if (w && typeof w.balance === "number" && w.balance - queuedTotal() < item.estimate) {
          const e = new Error("رصيد المحفظة المعروض غير كافٍ لهذا الطلب. الشحن يحتاج اتصالاً بالإنترنت.");
          e.status = 400; e.data = { code: "INSUFFICIENT_BALANCE" };
          throw e;
        }
        setOutbox([...getOutbox(), item]);
        banner();
        return {
          queued: true,
          balance: w ? Math.round((w.balance - queuedTotal()) * 100) / 100 : 0,
          invoice: { totalAmount: item.estimate }
        };
      };
      if (navigator.onLine === false) return queue();
      try {
        return await realFetch(url, { ...options, body });
      } catch (err) {
        if (!isNetErr(err)) throw err;
        // احتمال إن الطلب وصل والرد ضاع: نفس client_id يمنع التكرار عند إعادة الإرسال
        return queue();
      }
    }

    if (method === "POST" && path === "/api/auth/logout") {
      await markSession(false);
      Object.keys(LS).filter(k => k.startsWith(CACHE_PREFIX)).forEach(k => LS.removeItem(k));
    }
    return realFetch(url, options);
  };

  // حذف طلب فشل إرساله أو مسجّل محلياً من الجدول
  const tbody = document.getElementById("requestsBody");
  if (tbody) {
    const addButtons = () => {
      tbody.querySelectorAll('button[data-view^="queued-"]').forEach(b => {
        if (b.parentElement.querySelector(".q-del")) return;
        const d = document.createElement("button");
        d.type = "button";
        d.className = "button button-secondary button-sm q-del";
        d.textContent = "🗑️ حذف";
        d.onclick = () => {
          const cid = b.dataset.view.replace("queued-", "");
          setOutbox(getOutbox().filter(x => x.client_id !== cid));
          b.closest("tr").remove();
          banner();
        };
        b.parentElement.appendChild(d);
        b.remove();
      });
    };
    new MutationObserver(addButtons).observe(tbody, { childList: true });
  }

  window.addEventListener("online", () => { banner(); flush(); });
  window.addEventListener("offline", banner);
  setInterval(flush, 15000);
  document.addEventListener("DOMContentLoaded", () => { banner(); flush(); });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
})();
