// notify.js — إشعارات المستشفى: العربية اتحركت / الشحنة وصلت (جرس + توست + إشعار المتصفح + صوت)
(function () {
  const MSGS = {
    transit: ["🚚 العربية اتحركت", "شحنتك خرجت من عند شركة النقل وهي في الطريق إليك."],
    arrived: ["✅ الشحنة وصلت", "العربية وصلت للمنشأة."],
  };
  let user = "";
  let list = [];
  let unread = 0;
  const key = k => `ecomed_${k}_${user}`;
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(key(k))) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(key(k), JSON.stringify(v)); } catch {} };
  const $ = id => document.getElementById(id);

  function beep() {
    try {
      const C = window.AudioContext || window.webkitAudioContext;
      const c = new C(), o = c.createOscillator(), g = c.createGain();
      o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = 0.08;
      o.start(); o.stop(c.currentTime + 0.25);
    } catch {}
  }

  function system(title, text, tag) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opts = { body: text, tag, lang: "ar", dir: "rtl" };
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
      navigator.serviceWorker.getRegistration().then(r => {
        if (r) r.showNotification(title, opts); else new Notification(title, opts);
      }).catch(() => { try { new Notification(title, opts); } catch {} });
    } else { try { new Notification(title, opts); } catch {} }
  }

  function render() {
    const badge = $("notifBadge");
    if (badge) { badge.textContent = unread > 9 ? "9+" : String(unread); badge.hidden = !unread; }
    const box = $("notifList");
    if (!box) return;
    if (!list.length) { box.innerHTML = '<div class="notif-empty">لا توجد إشعارات بعد</div>'; return; }
    box.innerHTML = list.map(n => `<div class="notif-item"><strong>${esc(n.title)}</strong><span>${esc(n.text)}</span><small>${esc(new Date(n.at).toLocaleString("ar-EG"))}</small></div>`).join("");
  }

  function mount() {
    const bar = document.querySelector(".topbar-actions");
    if (!bar || $("notifBtn")) return;
    const wrap = document.createElement("div");
    wrap.className = "notif-wrap";
    wrap.innerHTML = `<button id="notifBtn" class="button button-secondary button-sm" type="button" aria-label="الإشعارات">🔔<span id="notifBadge" class="notif-badge" hidden></span></button>
      <div id="notifPanel" class="notif-panel" hidden>
        <div class="notif-head"><strong>الإشعارات</strong><button id="notifAllow" type="button" class="button button-primary button-sm" hidden>تفعيل إشعارات المتصفح</button></div>
        <div id="notifList"></div></div>`;
    bar.prepend(wrap);
    $("notifBtn").addEventListener("click", () => {
      const p = $("notifPanel");
      p.hidden = !p.hidden;
      if (!p.hidden) { unread = 0; write("unread", 0); render(); }
    });
    document.addEventListener("click", e => { if (!wrap.contains(e.target)) $("notifPanel").hidden = true; });
    const allow = $("notifAllow");
    if ("Notification" in window && Notification.permission === "default") {
      allow.hidden = false;
      allow.addEventListener("click", () => Notification.requestPermission().then(() => { allow.hidden = true; }));
    }
    render();
  }

  function push(title, text, tag) {
    list.unshift({ title, text, at: Date.now() });
    list = list.slice(0, 30);
    unread++;
    write("list", list); write("unread", unread);
    render();
    if (window.toast) window.toast(`${title} — ${text}`, "info", 6000);
    system(title, text, tag);
    beep();
  }

  window.EcoNotify = {
    init(name) {
      user = String(name || "");
      list = read("list", []); unread = read("unread", 0);
      mount(); render();
    },
    // requests = قائمة طلبات المستشفى الحالية
    check(requests) {
      if (!user) return;
      const prev = read("seen", null);
      const now = {};
      for (const r of requests || []) now[r.id] = r.status;
      if (prev) {
        for (const r of requests || []) {
          const was = prev[r.id];
          if (was === r.status) continue;
          if (r.status === "transit" || r.status === "arrived") {
            const [t, x] = MSGS[r.status];
            const what = [r.waste_type, r.quantity ? r.quantity + " كجم" : ""].filter(Boolean).join(" · ");
            push(t, what ? `${x} (${what})` : x, `ecomed-${r.id}-${r.status}`);
          }
        }
      }
      write("seen", now);
    },
  };
})();
