// driver.js — بوابة السائق على الويب: الشحنات المسندة + الإجراءات + التتبع المباشر
const $ = id => document.getElementById(id);

let me = null;
let shipments = [];
let map = null;
let marker = null;
let line = null;
let fittedOnce = false;
let focusId = null;

const ACTIONS = {
  pending: { to: "transit", label: "قبول الشحنة وبدء النقل", primary: true },
  transit: { to: "arrived", label: "تأكيد الوصول للمنشأة", primary: true },
  arrived: { to: "closed", label: "إتمام التسليم", primary: false },
};

function truckIcon() {
  const svg =
    '<svg width="32" height="32" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<circle cx="12" cy="12" r="11" fill="#16a34a" stroke="#ffffff" stroke-width="1.6"/>' +
    '<path d="M5 8.5h7.5v6H5z" fill="#ffffff"/>' +
    '<path d="M12.5 10.5h3.2l2.3 2.4v1.6h-5.5z" fill="#ffffff"/>' +
    '<circle cx="8" cy="16" r="1.4" fill="#14532d"/>' +
    '<circle cx="16" cy="16" r="1.4" fill="#14532d"/>' +
    "</svg>";
  return L.divIcon({ className: "truck-marker", html: svg, iconSize: [32, 32], iconAnchor: [16, 16] });
}

function actionBtn(r) {
  const a = ACTIONS[r.status];
  if (!a) return '<span class="cell-date">تم التسليم</span>';
  return `<button type="button" class="button ${a.primary ? "button-primary" : "button-secondary"} button-sm" data-act="${a.to}" data-id="${esc(r.id)}">${a.label}</button>`;
}

function draw() {
  const inTransit = shipments.filter(r => r.status === "transit");
  const delivered = shipments.filter(r => r.status === "closed");

  $("drvAssigned").textContent = shipments.length;
  $("drvActive").textContent = inTransit.length;
  $("drvDone").textContent = delivered.length;

  $("drvEmpty").hidden = shipments.length > 0;
  $("drvList").innerHTML = shipments.map(r => {
    const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
    const icon = WASTE_ICONS[r.waste_type] || "♻️";
    return `<article class="driver-ship">
      <div class="driver-ship-head">
        <h3>${esc(r.hospital_name)}</h3>
        <span class="status status-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span>
      </div>
      <div class="driver-ship-meta">
        <span>رقم الطلب: <strong>${esc(reqCode(r.id))}</strong></span>
        <span>${icon} ${esc(WASTE[r.waste_type] || r.waste_type)} — <strong>${esc(r.quantity)} كجم</strong></span>
        <span>${v.icon} ${esc(v.label)}</span>
        <span>الشركة: <strong>${esc(r.transport_company_name || me.company_name || "—")}</strong></span>
        ${r.priority === "high" ? '<span class="tag-high">عاجل</span>' : ""}
      </div>
      <div class="driver-actions">
        ${actionBtn(r)}
        <a class="button button-secondary button-sm" href="tracking.html?req=${encodeURIComponent(r.id)}">فتح صفحة التتبع</a>
      </div>
    </article>`;
  }).join("");

  // الخريطة بتتابع الشحنة اللي في الطريق (أو آخر شحنة وصلت).
  const focus = inTransit[0] || shipments.find(r => r.status === "arrived") || null;
  const nextId = focus ? focus.id : null;
  if (nextId !== focusId) {
    focusId = nextId;
    fittedOnce = false;
    if (marker) { marker.remove(); marker = null; }
    if (line) { line.remove(); line = null; }
    $("drvMapNote").textContent = focus
      ? "بيانات الموقع بتتحدث كل 5 ثوانٍ."
      : "لا توجد شحنة قيد النقل الآن — الخريطة بتشتغل مع أول شحنة تبدأ النقل.";
  }
  return focusId;
}

async function loadShipments(silent = false) {
  try {
    const res = await apiFetch("/api/driver/shipments");
    shipments = res.shipments || [];
    draw();
  } catch (err) {
    if (!silent) {
      $("drvEmpty").hidden = false;
      $("drvEmpty").classList.add("error");
      $("drvEmpty").textContent = err.message;
    }
  }
}

async function refreshTracking() {
  if (!focusId) return;
  try {
    const t = await apiFetch("/api/driver/tracking/" + encodeURIComponent(focusId));
    const latest = t.latest;
    if (!latest) {
      $("drvMapNote").textContent = "الشحنة قيد النقل لكن لم تصل إشارة موقع بعد.";
      return;
    }
    const pos = [latest.lat, latest.lon];
    if (!marker) {
      marker = L.marker(pos, { icon: truckIcon() }).addTo(map);
      map.setView(pos, 14);
    } else {
      marker.setLatLng(pos);
    }
    const pts = (t.trail || []).map(p => [p.lat, p.lon]);
    if (pts.length) {
      if (line) line.setLatLngs(pts);
      else line = L.polyline(pts, { color: "#22c55e", weight: 4, opacity: 0.85 }).addTo(map);
      if (!fittedOnce && pts.length > 1) {
        map.fitBounds(line.getBounds(), { padding: [40, 40] });
        fittedOnce = true;
      }
    }
    const distance = t.distance_m == null
      ? "—"
      : t.distance_m >= 1000
        ? (t.distance_m / 1000).toFixed(1) + " كم"
        : t.distance_m + " م";
    $("drvMapNote").textContent =
      `الحالة: ${STATUS[t.status] || t.status} — المسافة للمنشأة: ${distance} — آخر تحديث: ${fmtDate(latest.at)}`;
  } catch (err) {
    $("drvMapNote").textContent = err.message || "تعذّر قراءة الموقع.";
  }
}

$("drvList").addEventListener("click", async e => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const next = btn.dataset.act;
  btn.disabled = true;
  try {
    await apiFetch(`/api/driver/shipments/${encodeURIComponent(btn.dataset.id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    toast("تم تحديث حالة الشحنة إلى: " + (STATUS[next] || next), "success");
    await loadShipments(true);
    await refreshTracking();
  } catch (err) {
    toast(err.message, "error");
    btn.disabled = false;
  }
});

(async () => {
  me = await initPageSession("driver");
  if (!me) return;
  $("drvWelcomeTitle").textContent = "أهلاً، " + me.name;
  $("drvCompanyBadge").textContent = me.company_name || "شركة نقل معتمدة";

  map = L.map("driverMap").setView([30.0444, 31.2357], 9);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  await loadShipments();
  await refreshTracking();
  setInterval(() => { loadShipments(true).catch(() => {}); }, 12000);
  setInterval(() => { refreshTracking().catch(() => {}); }, 5000);
})();
