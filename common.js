// common.js — الثيم + التحقق من الجلسة + الإشعارات + دوال مساعدة
(function () {
  const root = document.documentElement;
  const sys = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  root.dataset.theme = localStorage.getItem("ecoTheme") || sys;
})();

window.esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

window.safeUrl = u => (/^https?:\/\//i.test(u || "") ? u : "#");
// لينك الخريطة: لو المستشفى مسجّلة رابط صحيح نستخدمه، وإلا ندور على عنوانها في خرائط جوجل.
window.mapLink = (location, address) => (/^https?:\/\//i.test(location || "")
  ? location
  : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address || ""));

window.WASTE = {
  glass: "زجاج طبي",
  pharmaceutical: "أدوية منتهية الصلاحية",
  chemical: "مخلفات كيميائية",
  supplies: "مستلزمات طبية",
  infectious: "مخلفات معدية",
  sharps: "أدوات حادة ملوثة",
  general: "مخلفات عامة"
};

window.WASTE_ICONS = {
  glass: "🧪",
  pharmaceutical: "💊",
  chemical: "⚗️",
  supplies: "🩺",
  infectious: "☣️",
  sharps: "💉",
  general: "🗑️"
};

window.WASTE_RATES = {
  infectious: 18,
  sharps: 22,
  pharmaceutical: 24,
  chemical: 28,
  glass: 12,
  supplies: 14,
  general: 10
};

window.VEHICLES = {
  small_van: { label: "سيارة ربع نقل", icon: "🚐", baseFee: 150, capacity: "حتى 150 كجم" },
  refrigerated: { label: "سيارة ثلاجة للمخلفات البيولوجية", icon: "❄️", baseFee: 300, capacity: "حتى 500 كجم" },
  sealed_truck: { label: "سيارة نقل مغلقة (جامبو) عالية الأمان", icon: "🚛", baseFee: 450, capacity: "حتى 1500 كجم" },
  hazmat_heavy: { label: "تريلا نقل ثقيل للمواد الخطرة", icon: "☣️", baseFee: 650, capacity: "حتى 5000 كجم" }
};

window.HOSPITAL_TYPES = {
  government: "حكومي",
  private: "خاص"
};

window.STATUS = {
  pending: "في انتظار النقل",
  transit: "قيد النقل",
  arrived: "وصلت للمنشأة",
  closed: "تم الانتهاء"
};

window.STATUS_STEP = { pending: 1, transit: 2, arrived: 3, closed: 4 };

window.fmtDate = iso => {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("ar-EG", { day: "numeric", month: "short", year: "numeric" }) +
      " • " + d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  } catch { return "—"; }
};

window.fmtMoney = n => {
  const num = Number(n || 0);
  return num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ج.م";
};

window.reqCode = id => {
  const s = String(id ?? "");
  return "EM-" + s.replace(/^req-/, "").slice(0, 6).toUpperCase();
};

window.homeForRole = role => {
  if (role === "owner") return "dashboard.html";
  if (role === "transport") return "transport.html";
  if (role === "driver") return "driver.html";
  return "hospital.html";
};

window.apiFetch = async (url, options = {}) => {
  const headers = {
    "X-Requested-With": "EcoMed",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {})
  };
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || "حدث خطأ في الاتصال بالخادم");
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
};

// حساب الفاتورة على الواجهة للمعاينة الفورية (مطابق لحساب الخادم)
window.previewInvoiceCalc = ({ wasteType, quantity, priority, vehicleType, hospitalType, discountPercent }) => {
  const qty = Number(quantity) || 0;
  if (qty <= 0) return null;
  const rate = WASTE_RATES[wasteType] || 10;
  const v = VEHICLES[vehicleType] || VEHICLES.small_van;
  const wasteCost = Math.round(qty * rate * 100) / 100;
  const vehicleFee = v.baseFee;
  const urgencyFee = priority === "high" ? 200 : 0;
  const subtotal = Math.round((wasteCost + vehicleFee + urgencyFee) * 100) / 100;
  const actPct = Math.min(50, Math.max(0, Number(discountPercent) || 0));
  const actDisc = Math.round(((subtotal * actPct) / 100) * 100) / 100;
  const afterAct = Math.round((subtotal - actDisc) * 100) / 100;
  const govPct = hospitalType === "government" ? 10 : 0;
  const govDisc = Math.round(((afterAct * govPct) / 100) * 100) / 100;
  const totalDiscount = Math.round((actDisc + govDisc) * 100) / 100;
  const totalAmount = Math.max(50, Math.round((subtotal - totalDiscount) * 100) / 100);
  return {
    wasteCost, vehicleFee, urgencyFee, subtotal,
    activityDiscountPercent: actPct, activityDiscountAmount: actDisc,
    govSubsidyPercent: govPct, govSubsidyAmount: govDisc,
    totalDiscount, totalAmount
  };
};

// نظام إشعارات Toast احترافي
window.toast = (msg, type = "info", duration = 3600) => {
  let box = document.getElementById("toastContainer");
  if (!box) {
    box = document.createElement("div");
    box.id = "toastContainer";
    box.className = "toast-container";
    document.body.appendChild(box);
  }
  const icons = { success: "✅", error: "⚠️", info: "♻️", warn: "🔔" };
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span class="toast-icon">${icons[type] || "♻️"}</span><span class="toast-text">${esc(msg)}</span>`;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, duration);
};

// تصدير البيانات إلى ملف CSV يدعم العربية (UTF-8 BOM)
window.exportCSV = (filename, headers, rows) => {
  const escapeCell = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const csv = "\uFEFF" + [headers.map(escapeCell).join(","), ...rows.map(r => r.map(escapeCell).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("تم تحميل ملف التقرير بنجاح", "success");
};

window.currentUser = null;

window.initPageSession = async function (requiredRole) {
  try {
    const res = await apiFetch("/api/auth/me");
    const u = res.user;
    if (!u || (requiredRole && u.role !== requiredRole)) {
      location.replace(u ? homeForRole(u.role) : "index.html");
      return null;
    }
    window.currentUser = u;
    if (u.demo && actions && !actions.querySelector(".demo-pill")) {
      const pill = document.createElement("span");
      pill.className = "demo-pill";
      pill.textContent = "عرض تجريبي";
      pill.title = "حساب عرض ببيانات تجريبية — غير مرتبط ببيانات حقيقية";
      actions.prepend(pill);
    }
    const actions = document.querySelector(".topbar-actions");
    if (actions && !actions.querySelector(".topbar-user")) {
      const tag = document.createElement("span");
      tag.className = "topbar-user";
      const typeTag = u.role === "hospital"
        ? ` (${HOSPITAL_TYPES[u.hospital_type] || "خاص"})`
        : u.role === "transport"
          ? " (شركة نقل)"
          : u.role === "driver"
            ? " (سائق)"
            : "";
      tag.innerHTML = `<span class="user-dot"></span><span>${esc(u.name)}${esc(typeTag)}</span>`;
      actions.prepend(tag);
    }
    return u;
  } catch {
    if (requiredRole) {
      location.replace("index.html");
    }
    return null;
  }
};

document.addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement;
  const actions = document.querySelector(".topbar-actions");

  if (!document.querySelector(".theme-toggle")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-toggle" + (actions ? "" : " floating");
    const paint = () => {
      const light = root.dataset.theme === "light";
      btn.textContent = light ? "🌙" : "☀️";
      btn.title = btn.ariaLabel = light ? "تفعيل الوضع الليلي" : "تفعيل الوضع النهاري";
    };
    btn.onclick = () => {
      root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
      localStorage.setItem("ecoTheme", root.dataset.theme);
      paint();
    };
    paint();
    actions ? actions.prepend(btn) : document.body.appendChild(btn);
  }

  const out = document.querySelector("#logoutBtn");
  if (out) {
    out.onclick = async () => {
      try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch {}
      location.href = "index.html";
    };
  }
});
