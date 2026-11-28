// admin.js — إدارة المستشفيات وشركات النقل (للمالك)
const $ = id => document.getElementById(id);

const list = $("hospitalsList");
const transList = $("transportsList");
const hospSearch = $("hospSearch");
const hospTypeFilter = $("hospTypeFilter");
const hospFilter = $("hospFilter");
const transSearch = $("transSearch");
const transFilter = $("transFilter");

let hospitals = [];
let transports = [];
let reqStatsByHosp = {};
let reqStatsByTrans = {};
let passTarget = null; // { kind: 'hospital' | 'transport', id }

// تبديل بين المستشفيات وشركات النقل
$("tabManageHospitals").onclick = () => {
  $("tabManageHospitals").classList.add("active");
  $("tabManageTransports").classList.remove("active");
  $("hospitalsPanel").hidden = false;
  $("transportsPanel").hidden = true;
};

$("tabManageTransports").onclick = () => {
  $("tabManageTransports").classList.add("active");
  $("tabManageHospitals").classList.remove("active");
  $("transportsPanel").hidden = false;
  $("hospitalsPanel").hidden = true;
};

async function render() {
  try {
    const res = await apiFetch("/api/admin/overview");
    hospitals = res.hospitals || [];
    transports = res.transports || [];
    reqStatsByHosp = res.reqStatsByHosp || {};
    reqStatsByTrans = res.reqStatsByTrans || {};

    $("hospTotal").textContent = hospitals.length;
    $("hospApproved").textContent = hospitals.filter(h => h.status === "approved").length;
    $("hospPending").textContent = hospitals.filter(h => h.status !== "approved").length;

    $("transTotal").textContent = transports.length;
    $("transApproved").textContent = transports.filter(t => t.status === "approved").length;
    $("transPending").textContent = transports.filter(t => t.status !== "approved").length;

    drawHospitals();
    drawTransports();
  } catch (err) {
    list.innerHTML = `<div class="empty-state error">${esc(err.message)}</div>`;
  }
}

function drawHospitals() {
  const q = hospSearch.value.trim().toLowerCase();
  const tf = hospTypeFilter.value;
  const st = hospFilter.value;

  const filtered = hospitals.filter(u => {
    const ok = u.status === "approved";
    const hType = u.hospital_type || "private";
    const matchSt = st === "all" || (st === "approved" ? ok : !ok);
    const matchType = tf === "all" || hType === tf;
    const matchQ = !q ||
      (u.hospital_name || "").toLowerCase().includes(q) ||
      (u.phone || "").includes(q) ||
      (u.address || "").toLowerCase().includes(q);
    return matchSt && matchType && matchQ;
  });

  if (!filtered.length) {
    list.innerHTML = '<div class="empty-state">لا توجد مستشفيات مطابقة للبحث.</div>';
    return;
  }

  list.innerHTML = filtered.map(u => {
    const ok = u.status === "approved";
    const isGov = u.hospital_type === "government";
    const stInfo = reqStatsByHosp[u.hospital_name] || { count: 0, weight: 0, spent: 0 };
    return `<article class="hospital-card">
      <div class="hospital-info">
        <div class="hospital-head">
          <strong>🏥 ${esc(u.hospital_name)}</strong>
          <span class="badge-soft">${isGov ? "🏛️ حكومي" : "🏥 خاص"}</span>
          <span class="status ${ok ? "status-arrived" : "status-pending"}">${ok ? "حساب مفعّل" : "في انتظار الموافقة"}</span>
        </div>
        <div class="hospital-meta">
          <span>📞 <a href="tel:${esc(u.phone)}" dir="ltr" class="ltr-inline">${esc(u.phone)}</a></span>
          <span class="hosp-address">📍 ${esc(u.address)}</span>
          <a href="${esc(safeUrl(u.location))}" target="_blank" rel="noopener noreferrer">🗺️ الخريطة ↗</a>
        </div>
        <div class="hospital-meta">
          <span>💳 الرصيد: <strong>${fmtMoney(u.wallet_balance || 0)}</strong></span>
          <span>📦 الطلبات: <strong>${stInfo.count}</strong></span>
          <span>⚖️ الأوزان: <strong>${Number(stInfo.weight || 0).toFixed(1)} كجم</strong></span>
        </div>
      </div>

      <div class="row-actions">
        ${u.has_tax_registry ? `<button class="button button-secondary button-sm" data-act="tax" data-id="${esc(u.id)}">📄 السجل الضريبي</button>` : ""}
        <button class="button ${ok ? "button-secondary" : "button-primary"} button-sm" data-act="status" data-id="${esc(u.id)}" data-to="${ok ? "pending" : "approved"}">
          ${ok ? "⏸️ إيقاف مؤقت" : "✅ تفعيل الحساب"}
        </button>
        <button class="button button-secondary button-sm" data-act="pass" data-id="${esc(u.id)}">🔑 كلمة المرور</button>
        <button class="button button-danger" data-act="del" data-id="${esc(u.id)}">🗑️ حذف</button>
      </div>
    </article>`;
  }).join("");
}

function drawTransports() {
  const q = transSearch.value.trim().toLowerCase();
  const st = transFilter.value;

  const filtered = transports.filter(t => {
    const ok = t.status === "approved";
    const matchSt = st === "all" || (st === "approved" ? ok : !ok);
    const matchQ = !q ||
      (t.company_name || "").toLowerCase().includes(q) ||
      (t.phone || "").includes(q) ||
      (t.license_number || "").toLowerCase().includes(q);
    return matchSt && matchQ;
  });

  if (!filtered.length) {
    transList.innerHTML = '<div class="empty-state">لا توجد شركات نقل مطابقة للبحث.</div>';
    return;
  }

  transList.innerHTML = filtered.map(t => {
    const ok = t.status === "approved";
    const stInfo = reqStatsByTrans[t.id] || { count: 0, weight: 0 };
    const fleetStr = (t.fleet_types || []).map(f => (VEHICLES[f] ? `${VEHICLES[f].icon} ${VEHICLES[f].label}` : f)).join(" • ");
    return `<article class="hospital-card">
      <div class="hospital-info">
        <div class="hospital-head">
          <strong>🚚 ${esc(t.company_name)}</strong>
          <span class="badge-soft">ترخيص: ${esc(t.license_number)}</span>
          <span class="status ${ok ? "status-arrived" : "status-pending"}">${ok ? "شركة معتمدة" : "في انتظار الموافقة"}</span>
        </div>
        <div class="hospital-meta">
          <span>📞 <a href="tel:${esc(t.phone)}" dir="ltr" class="ltr-inline">${esc(t.phone)}</a></span>
          <span class="hosp-address">📍 ${esc(t.address)}</span>
        </div>
        <div class="hospital-meta">
          <span>🚐 الأسطول: <strong>${esc(fleetStr || "غير محدد")}</strong></span>
          <span>📦 الشحنات المنفذة: <strong>${stInfo.count}</strong></span>
        </div>
      </div>

      <div class="row-actions">
        ${t.license_doc ? `<button class="button button-secondary button-sm" data-tact="doc" data-id="${esc(t.id)}">📄 وثيقة الترخيص</button>` : ""}
        <button class="button ${ok ? "button-secondary" : "button-primary"} button-sm" data-tact="status" data-id="${esc(t.id)}" data-to="${ok ? "pending" : "approved"}">
          ${ok ? "⏸️ إيقاف مؤقت" : "✅ اعتماد الشركة"}
        </button>
        <button class="button button-secondary button-sm" data-tact="pass" data-id="${esc(t.id)}">🔑 كلمة المرور</button>
        <button class="button button-danger" data-tact="del" data-id="${esc(t.id)}">🗑️ حذف</button>
      </div>
    </article>`;
  }).join("");
}

hospSearch.addEventListener("input", drawHospitals);
hospTypeFilter.addEventListener("change", drawHospitals);
hospFilter.addEventListener("change", drawHospitals);
transSearch.addEventListener("input", drawTransports);
transFilter.addEventListener("change", drawTransports);

function showDocPreview(title, dataUrl) {
  $("docModalTitle").textContent = title;
  const isSafeDataImg = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(dataUrl || "");
  $("docModalBody").innerHTML = isSafeDataImg
    ? `<img src="${dataUrl}" alt="${esc(title)}" style="max-width:100%; border-radius:12px;">`
    : '<p class="empty-state">لا توجد صورة صالحة للعرض.</p>';
  $("docModal").hidden = false;
}

$("closeDocModal").onclick = () => { $("docModal").hidden = true; };
$("docModal").addEventListener("click", e => {
  if (e.target.id === "docModal") $("docModal").hidden = true;
});

list.addEventListener("click", async e => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const h = hospitals.find(x => String(x.id) === b.dataset.id);
  if (!h) return;

  if (b.dataset.act === "tax") {
    try {
      const r = await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id) + "/tax-registry");
      return showDocPreview("السجل الضريبي — " + h.hospital_name, r.tax_registry);
    } catch (err) {
      return alert(err.message);
    }
  }
  if (b.dataset.act === "del") {
    try {
      await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id), { method: "DELETE" });
      toast("تم حذف حساب المستشفى", "info");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.act === "status") {
    try {
      await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id), {
        method: "PATCH",
        body: JSON.stringify({ status: b.dataset.to })
      });
      toast(b.dataset.to === "approved" ? "تم تفعيل حساب المستشفى" : "تم إيقاف الحساب", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.act === "pass") {
    passTarget = { kind: "hospital", id: h.id };
    $("passModalTitle").textContent = "تغيير كلمة المرور — " + h.hospital_name;
    $("newPassInput").value = "";
    $("passModal").hidden = false;
  }
});

transList.addEventListener("click", async e => {
  const b = e.target.closest("button[data-tact]");
  if (!b) return;
  const t = transports.find(x => String(x.id) === b.dataset.id);
  if (!t) return;

  if (b.dataset.tact === "doc") {
    return showDocPreview("ترخيص شركة النقل — " + t.company_name, t.license_doc);
  }
  if (b.dataset.tact === "del") {
    try {
      await apiFetch("/api/admin/transports/" + encodeURIComponent(t.id), { method: "DELETE" });
      toast("تم حذف شركة النقل", "info");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.tact === "status") {
    try {
      await apiFetch("/api/admin/transports/" + encodeURIComponent(t.id), {
        method: "PATCH",
        body: JSON.stringify({ status: b.dataset.to })
      });
      toast(b.dataset.to === "approved" ? "تم اعتماد شركة النقل" : "تم إيقاف شركة النقل", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.tact === "pass") {
    passTarget = { kind: "transport", id: t.id };
    $("passModalTitle").textContent = "تغيير كلمة المرور — " + t.company_name;
    $("newPassInput").value = "";
    $("passModal").hidden = false;
  }
});

$("closePassModal").onclick = () => { $("passModal").hidden = true; };
$("passModal").addEventListener("click", e => {
  if (e.target.id === "passModal") $("passModal").hidden = true;
});

$("passForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!passTarget) return;
  const p = $("newPassInput").value.trim();
  if (p.length < 6) return toast("كلمة المرور يجب أن تكون 6 أحرف على الأقل", "warn");
  const base = passTarget.kind === "hospital" ? "/api/admin/hospitals/" : "/api/admin/transports/";
  try {
    await apiFetch(base + encodeURIComponent(passTarget.id), {
      method: "PATCH",
      body: JSON.stringify({ password: p })
    });
    toast("تم تحديث كلمة المرور بنجاح", "success");
    $("passModal").hidden = true;
  } catch (err) {
    toast(err.message, "error");
  }
});

(async () => {
  const me = await initPageSession("owner");
  if (!me) return;
  await render();
})();
