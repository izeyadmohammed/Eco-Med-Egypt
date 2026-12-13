// tracking.js — خريطة التتبع المباشر لشحنة نقل المخلفات
const params = new URLSearchParams(location.search);
const REQ_ID = params.get("req") || "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BAD_ID_MESSAGE =
  "رقم الطلب في الرابط غير صحيح. افتح صفحة التتبع من زر «تتبع لايف» جوه الطلب.";

let map = null;
let marker = null;
let line = null;
let fittedOnce = false;
let lastSeenAt = null;

const $ = id => document.getElementById(id);

function truckIcon() {
  // Inline SVG so the marker never depends on an emoji font.
  const svg =
    '<svg width="32" height="32" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">' +
    '<circle cx="12" cy="12" r="11" fill="#16a34a" stroke="#ffffff" stroke-width="1.6"/>' +
    '<path d="M5 8.5h7.5v6H5z" fill="#ffffff"/>' +
    '<path d="M12.5 10.5h3.2l2.3 2.4v1.6h-5.5z" fill="#ffffff"/>' +
    '<circle cx="8" cy="16" r="1.4" fill="#14532d"/>' +
    '<circle cx="16" cy="16" r="1.4" fill="#14532d"/>' +
    "</svg>";
  return L.divIcon({
    className: "truck-marker",
    html: svg,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });
}

function ageLabel(iso) {
  const t = new Date(iso).getTime();
  const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (sec < 60) return `منذ ${sec} ثانية`;
  const min = Math.round(sec / 60);
  if (min < 60) return `منذ ${min} دقيقة`;
  return fmtDate(iso);
}

function render(t) {
  $("trackReqCode").textContent = reqCode(t.request_id || REQ_ID);
  $("tStatus").textContent = STATUS[t.status] || t.status || "—";
  $("tHospital").textContent = t.hospital_name || "—";
  $("tCompany").textContent = t.transport_company_name || "بانتظار شركة النقل";
  $("tDistance").textContent = t.distance_m == null ? "—" : (t.distance_m >= 1000 ? (t.distance_m / 1000).toFixed(1) + " كم" : t.distance_m + " م");
  $("tStarted").textContent = t.started_at ? fmtDate(t.started_at) : "—";

  const badge = $("trackLiveBadge");
  const latest = t.latest;

  if (latest) {
    lastSeenAt = latest.at;
    $("tSpeed").textContent = latest.speed != null ? `${Math.round(latest.speed)} كم/س` : "—";
    $("tAccuracy").textContent = latest.accuracy != null ? `±${Math.round(latest.accuracy)} م` : "—";
    $("tUpdated").textContent = ageLabel(latest.at);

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
      else line = L.polyline(pts, { color: "#22c55e", weight: 4, opacity: 0.8 }).addTo(map);
      if (!fittedOnce && pts.length > 1) {
        map.fitBounds(line.getBounds(), { padding: [40, 40] });
        fittedOnce = true;
      }
    }
  } else {
    $("tSpeed").textContent = "—";
    $("tAccuracy").textContent = "—";
    $("tUpdated").textContent = "لم تصل إشارة بعد";
  }

  const fresh = latest && (Date.now() - new Date(latest.at).getTime() < 45000);
  if (t.active && fresh) {
    badge.className = "status status-transit";
    badge.innerHTML = '<span class="live-dot"></span>تتبع مباشر الآن';
    $("trackNote").textContent = "الموقع يتحدث تلقائياً كل 5 ثوانٍ من تطبيق السائق.";
  } else if (t.status === "arrived") {
    badge.className = "status status-arrived";
    badge.innerHTML = '<span class="live-dot off"></span>وصلت الشحنة للمنشأة';
    $("trackNote").textContent = t.auto_arrived_at ? "تم تسجيل الوصول تلقائياً لأن السيارة وصلت لموقع المستشفى." : latest ? "آخر موقع معروف للسيارة قبل الوصول." : "لم يصل أي موقع مسجل لهذه الرحلة.";
  } else if (t.status === "closed") {
    badge.className = "status status-closed";
    badge.innerHTML = '<span class="live-dot off"></span>اكتمل التسليم';
    $("trackNote").textContent = latest ? "آخر موقع معروف للسيارة في هذه الرحلة." : "لم يصل أي موقع مسجل لهذه الرحلة.";
  } else if (t.status === "pending") {
    badge.className = "status status-pending";
    badge.innerHTML = '<span class="live-dot off"></span>في انتظار بدء النقل';
    $("trackNote").textContent = "يبدأ التتبع فور قبول شركة النقل للشحنة وبدء الرحلة من تطبيق السائق.";
  } else {
    badge.className = "status status-pending";
    badge.innerHTML = '<span class="live-dot off"></span>بانتظار الإشارة';
    $("trackNote").textContent = "الشحنة قيد النقل لكن لم تصل إشارة موقع بعد. تأكد أن السائق ضغط «ابدأ التتبع» في التطبيق.";
  }
}

async function refresh() {
  try {
    const t = await apiFetch("/api/tracking/" + encodeURIComponent(REQ_ID));
    render(t);
  } catch (err) {
    $("trackNote").textContent =
      (err.status === 400 || err.status === 404)
        ? BAD_ID_MESSAGE
        : (err.message || "تعذر تحميل بيانات التتبع.");
    if (err.status === 401 || err.status === 403) throw err;
  }
}

(async () => {
  if (!REQ_ID) {
    location.replace("index.html");
    return;
  }
  const u = await initPageSession(null);
  if (!u) return;
  document.querySelector(".brand").href = homeForRole(u.role);
  $("backBtn").onclick = () => { location.href = homeForRole(u.role); };

  // A link that does not carry a real order id must say so in Arabic instead
  // of asking the server for a shipment that cannot exist.
  if (!UUID_RE.test(REQ_ID)) {
    $("trackReqCode").textContent = REQ_ID;
    $("trackNote").textContent = BAD_ID_MESSAGE;
    const badge = $("trackLiveBadge");
    if (badge) {
      badge.className = "status status-pending";
      badge.textContent = "رابط غير صحيح";
    }
    const mapEl = document.getElementById("map");
    if (mapEl) {
      mapEl.style.display = "none";
      // the empty map card would otherwise stay on screen as a stray strip
      if (mapEl.parentElement) mapEl.parentElement.style.display = "none";
    }
    return;
  }

  map = L.map("map").setView([30.0444, 31.2357], 9);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);

  await refresh();
  setInterval(() => { refresh().catch(() => {}); }, 5000);
  setInterval(() => { if (lastSeenAt) $("tUpdated").textContent = ageLabel(lastSeenAt); }, 1000);
})();
