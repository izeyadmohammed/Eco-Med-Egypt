// script.js — لوحة المالك: التحليلات والخصومات وإدارة جميع الطلبات
const $ = id => document.getElementById(id);

const body = $("requestsBody");
const filter = $("statusFilter");
const priorityFilter = $("priorityFilter");
const searchInput = $("searchInput");
const empty = $("emptyState");

let all = [];
let hospitalMap = {};
let leaderboard = [];

const NEXT_STATUS = {
  pending: { to: "transit", label: "🚚 بدء النقل" },
  transit: { to: "arrived", label: "🏭 تأكيد الوصول" },
  arrived: { to: "closed", label: "✅ إغلاق الطلب" }
};

async function load(silent = false) {
  try {
    const [reqRes, lbRes, adminRes] = await Promise.all([
      apiFetch("/api/requests"),
      apiFetch("/api/leaderboard"),
      apiFetch("/api/admin/overview")
    ]);

    all = reqRes.requests || [];
    hospitalMap = reqRes.hospitalsMeta || {};
    leaderboard = lbRes.leaderboard || [];

    const hospitals = adminRes.hospitals || [];
    const transports = adminRes.transports || [];
    const pendingAccounts =
      hospitals.filter(h => h.status !== "approved").length +
      transports.filter(t => t.status !== "approved").length;

    $("activeHospCount").textContent = hospitals.filter(h => h.status === "approved").length;
    const badge = $("pendingHospBadge");
    if (pendingAccounts > 0) {
      badge.hidden = false;
      badge.textContent = pendingAccounts;
    } else {
      badge.hidden = true;
    }

    drawCharts();
    draw();
  } catch (err) {
    if (!silent) {
      empty.hidden = false;
      empty.classList.add("error");
      empty.textContent = err.message || "تعذّر تحميل الطلبات.";
    }
  }
}

function drawCharts() {
  const totalW = all.reduce((s, r) => s + Number(r.quantity || 0), 0);

  const byWaste = {};
  all.forEach(r => {
    const k = r.waste_type || "general";
    byWaste[k] = (byWaste[k] || 0) + Number(r.quantity || 0);
  });
  const wasteEntries = Object.entries(byWaste).sort((a, b) => b[1] - a[1]);
  $("wasteChart").innerHTML = wasteEntries.length
    ? wasteEntries.map(([k, w]) => {
        const pct = totalW ? Math.round((w / totalW) * 100) : 0;
        const icon = WASTE_ICONS[k] || "♻️";
        return `<div>
          <div class="bar-item-head">
            <span>${icon} ${esc(WASTE[k] || k)}</span>
            <span>${w.toFixed(1)} كجم (${pct}%)</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join("")
    : '<p class="empty-state" style="padding:16px">لا توجد بيانات كافية للتحليل بعد.</p>';

  const maxCount = leaderboard.length ? leaderboard[0].requestCount : 0;
  $("hospitalChart").innerHTML = leaderboard.length
    ? leaderboard.slice(0, 5).map(row => {
        const pct = maxCount ? Math.round((row.requestCount / maxCount) * 100) : 0;
        const discText = row.discountPercent > 0 ? ` — خصم ${row.discountPercent}%` : "";
        return `<div>
          <div class="bar-item-head">
            <span>#${row.rank} 🏥 ${esc(row.hospitalName)}</span>
            <span>${row.requestCount} طلب (${row.totalWeight.toFixed(1)} كجم)${discText}</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join("")
    : '<p class="empty-state" style="padding:16px">لا توجد بيانات مستشفيات بعد.</p>';
}

function draw() {
  $("totalRequests").textContent = all.length;
  $("pendingRequests").textContent = all.filter(r => r.status === "pending").length;
  $("urgentCount").textContent = all.filter(r => r.status === "pending" && r.priority === "high").length;
  $("transitRequests").textContent = all.filter(r => r.status === "transit" || r.status === "arrived").length;
  $("completedCount").textContent = all.filter(r => r.status === "closed").length;
  $("totalWeight").textContent = all.reduce((s, r) => s + Number(r.quantity || 0), 0).toFixed(1);
  const rev = all.reduce((s, r) => s + Number(r.invoice_total || 0), 0);
  $("totalRevenue").textContent = fmtMoney(rev);

  const q = searchInput.value.trim().toLowerCase();
  const st = filter.value;
  const pr = priorityFilter.value;

  const rows = all.filter(r => {
    const matchSt = st === "all" || r.status === st;
    const matchPr = pr === "all" || (r.priority || "normal") === pr;
    const code = reqCode(r.id).toLowerCase();
    const hosp = (r.hospital_name || "").toLowerCase();
    const veh = ((VEHICLES[r.vehicle_type] || {}).label || "").toLowerCase();
    const notes = (r.notes || "").toLowerCase();
    const matchQ = !q || code.includes(q) || hosp.includes(q) || veh.includes(q) || notes.includes(q);
    return matchSt && matchPr && matchQ;
  });

  empty.hidden = rows.length > 0;
  empty.classList.remove("error");
  empty.textContent = all.length ? "لا توجد طلبات مطابقة لخيارات البحث." : "لا توجد طلبات من المستشفيات حتى الآن.";

  body.innerHTML = rows.map(r => {
    const h = hospitalMap[r.hospital_name];
    const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
    const next = NEXT_STATUS[r.status];
    const icon = WASTE_ICONS[r.waste_type] || "♻️";
    const hTypeLabel = HOSPITAL_TYPES[r.hospital_type || (h && h.hospital_type) || "private"];
    return `<tr>
      <td data-label="رقم الطلب">
        <span class="request-id">${esc(reqCode(r.id))}</span>
        <div><small class="cell-date">${esc(fmtDate(r.created_at))}</small></div>
      </td>
      <td data-label="المستشفى والموقع">
        <div class="cell-val">
          <strong>${esc(r.hospital_name)} <small class="badge-soft">${esc(hTypeLabel)}</small></strong>
          ${h ? `<div class="cell-sub">
            <a href="${esc(mapLink(h.location, h.address))}" target="_blank" rel="noopener">📍 الخريطة</a> •
            <a href="tel:${esc(h.phone)}" dir="ltr" class="ltr-inline">📞 ${esc(h.phone)}</a>
          </div>` : ""}
        </div>
      </td>
      <td data-label="التصنيف والسيارة">
        <div class="cell-val">
          <span>${icon} ${esc(WASTE[r.waste_type] || r.waste_type)} — <strong>${esc(r.quantity)} كجم</strong></span>
          <small class="cell-date">${v.icon} ${esc(v.label)}${r.transport_company_name ? " • 🚚 " + esc(r.transport_company_name) : ""}</small>
          ${r.priority === "high" ? '<span class="tag-high">عاجل</span>' : ""}
        </div>
      </td>
      <td data-label="الفاتورة والخصم">
        <div class="cell-val">
          ${r.invoice_total !== null && r.invoice_total !== undefined
            ? `<strong>${fmtMoney(r.invoice_total)}</strong>
               ${Number(r.discount_amount || 0) > 0 ? `<small class="cell-discount">خصم ${fmtMoney(r.discount_amount)}</small>` : `<small class="cell-date">مدفوعة</small>`}`
            : `<span class="cell-date">طلب سابق</span>`}
        </div>
      </td>
      <td data-label="الحالة"><span class="status status-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span></td>
      <td data-label="إجراءات سريعة" class="td-actions">
        <div class="row-tools">
          ${next ? `<button type="button" class="button button-primary button-sm btn-step" data-step="${esc(r.id)}" data-to="${next.to}">${next.label}</button>` : ""}
          <select data-id="${esc(r.id)}" aria-label="تغيير الحالة">
            ${Object.entries(STATUS).map(([k, val]) => `<option value="${k}" ${k === r.status ? "selected" : ""}>${val}</option>`).join("")}
          </select>
          <button type="button" class="button button-secondary button-sm btn-icon" data-info="${esc(r.id)}" title="التفاصيل" aria-label="تفاصيل الطلب">👁️</button>
          <button type="button" class="button button-danger btn-icon" data-del="${esc(r.id)}" title="حذف" aria-label="حذف الطلب">🗑️</button>
        </div>
      </td>
    </tr>`;
  }).join("");
}

async function updateStatus(id, newStatus) {
  try {
    await apiFetch(`/api/requests/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: newStatus })
    });
    toast("تم تحديث الحالة إلى: " + (STATUS[newStatus] || newStatus), "success");
    await load(true);
  } catch (err) {
    toast(err.message, "error");
  }
}

filter.addEventListener("change", draw);
priorityFilter.addEventListener("change", draw);
searchInput.addEventListener("input", draw);

body.addEventListener("change", e => {
  const s = e.target.closest("select[data-id]");
  if (s) updateStatus(s.dataset.id, s.value);
});

body.addEventListener("click", async e => {
  const stepBtn = e.target.closest("button[data-step]");
  if (stepBtn) return updateStatus(stepBtn.dataset.step, stepBtn.dataset.to);

  const infoBtn = e.target.closest("button[data-info]");
  if (infoBtn) {
    const r = all.find(x => String(x.id) === infoBtn.dataset.info);
    if (!r) return;
    const h = hospitalMap[r.hospital_name] || {};
    const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
    $("ownerModalTitle").textContent = "تفاصيل الطلب — " + reqCode(r.id);
    $("ownerModalBody").innerHTML = `
      <div class="detail-grid">
        <div class="detail-box"><span>المستشفى (النوع)</span><strong>${esc(r.hospital_name)} (${HOSPITAL_TYPES[r.hospital_type || h.hospital_type || "private"]})</strong></div>
        <div class="detail-box"><span>رقم الهاتف</span><strong>${esc(h.phone || "—")}</strong></div>
        <div class="detail-box"><span>العنوان</span><strong>${esc(h.address || "—")}</strong></div>
        <div class="detail-box"><span>سيارة النقل المطلوبة</span><strong>${v.icon} ${esc(v.label)}</strong></div>
        <div class="detail-box"><span>نوع المخلفات والوزن</span><strong>${esc(WASTE[r.waste_type] || r.waste_type)} (${esc(r.quantity)} كجم)</strong></div>
        <div class="detail-box"><span>الفاتورة المدفوعة</span><strong>${fmtMoney(r.invoice_total || 0)}</strong></div>
        <div class="detail-box"><span>شركة النقل المنفذة</span><strong>${esc(r.transport_company_name || "بانتظار شركة نقل")}</strong></div>
        <div class="detail-box"><span>الموقع الجغرافي</span><strong>${h.location ? `<a href="${esc(mapLink(h.location, h.address))}" target="_blank" rel="noopener">فتح الخريطة ↗</a>` : "—"}</strong></div>
      </div>
      <div class="detail-box">
        <span>ملاحظات المستشفى</span>
        <strong>${esc(r.notes || "لا توجد ملاحظات")}</strong>
      </div>
    `;
    $("ownerModal").hidden = false;
    return;
  }

  const delBtn = e.target.closest("button[data-del]");
  if (delBtn) {
    const target = all.find(x => String(x.id) === delBtn.dataset.del);
    if (!confirm(`حذف الطلب ${target ? reqCode(target.id) : ""} نهائياً؟ لا يمكن التراجع عن الحذف.`)) return;
    try {
      await apiFetch(`/api/requests/${encodeURIComponent(delBtn.dataset.del)}`, { method: "DELETE" });
      toast("تم حذف الطلب", "info");
      await load(true);
    } catch (err) {
      toast(err.message, "error");
    }
  }
});

$("closeOwnerModal").onclick = () => { $("ownerModal").hidden = true; };
$("ownerModal").addEventListener("click", e => {
  if (e.target.id === "ownerModal") $("ownerModal").hidden = true;
});

$("exportAllBtn").onclick = () => {
  if (!all.length) return toast("لا توجد بيانات لتصديرها", "warn");
  exportCSV(
    `EcoMed-All-Requests-${new Date().toISOString().slice(0, 10)}.csv`,
    ["رقم الطلب", "المستشفى", "نوع المستشفى", "نوع المخلفات", "الكمية (كجم)", "نوع السيارة", "الفاتورة (ج.م)", "الحالة", "التوقيت"],
    all.map(r => [
      reqCode(r.id),
      r.hospital_name,
      HOSPITAL_TYPES[r.hospital_type] || "خاص",
      WASTE[r.waste_type] || r.waste_type,
      r.quantity,
      (VEHICLES[r.vehicle_type] || VEHICLES.small_van).label,
      r.invoice_total || 0,
      STATUS[r.status] || r.status,
      fmtDate(r.created_at)
    ])
  );
};

(async () => {
  const me = await initPageSession("owner");
  if (!me) return;
  await load();
  setInterval(() => load(true), 12000);
})();
